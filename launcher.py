"""Portable Windows process supervisor. No installed services or Docker required."""
import ctypes
import hashlib
import http.server
import json
import msvcrt
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
LOGS = ROOT / 'logs'
STATE = DATA / 'launcher.json'
STOP = threading.Event()
PORTS = {'postgres': 15432, 'mqtt': 11883, 'backend': 18000, 'web': 8081, 'control': 18091}
URL = f"http://127.0.0.1:{PORTS['web']}"
CHILDREN = {}
FILES = []
READY = False
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def log(message):
    print(time.strftime('%Y-%m-%d %H:%M:%S'), message, flush=True)


def require_standard_user():
    if os.name == 'nt' and ctypes.windll.shell32.IsUserAnAdmin():
        raise RuntimeError(
            'Do not run Drillbit Twin as Administrator. PostgreSQL refuses elevated '
            'launches. Close this window and double-click "DrillbitTwin start.bat" '
            'normally (do not choose Run as administrator). Existing data in data/ is preserved.'
        )


def command(args, **kwargs):
    return subprocess.run([str(x) for x in args], check=True, creationflags=NO_WINDOW,
                          stdin=subprocess.DEVNULL, **kwargs)


def request(url, data=None, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Token ' + token
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 headers=headers)
    with urllib.request.urlopen(req, timeout=4) as response:
        raw = response.read()
        return json.loads(raw) if raw else {}


def current():
    try:
        state = json.loads(STATE.read_text())
        status = request(f"http://127.0.0.1:{PORTS['control']}/status", token=state['token'])
        if status.get('root') == str(ROOT):
            return state, status
    except (OSError, ValueError, KeyError):
        pass
    return None, None


def wait_http(url, seconds=90):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if STOP.is_set():
            raise RuntimeError('Startup was stopped.')
        check_children()
        try:
            return request(url)
        except (OSError, ValueError):
            time.sleep(1)
    raise RuntimeError(f'Service did not become ready: {url}. See logs folder.')


def spawn(name, args, cwd=ROOT):
    out = (LOGS / (name + '.log')).open('ab')
    FILES.append(out)
    info = subprocess.STARTUPINFO()
    info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    info.wShowWindow = 0
    process = subprocess.Popen([str(x) for x in args], cwd=cwd, stdout=out,
                               stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                               creationflags=subprocess.CREATE_NEW_CONSOLE,
                               startupinfo=info)
    CHILDREN[name] = process
    return process


def signal_child(pid):
    # Attach only to our child's console and send Ctrl+C for graceful database shutdown.
    kernel = ctypes.windll.kernel32
    kernel.FreeConsole()
    if not kernel.AttachConsole(int(pid)):
        return
    kernel.SetConsoleCtrlHandler(None, True)
    kernel.GenerateConsoleCtrlEvent(1, 0)
    time.sleep(0.5)
    kernel.FreeConsole()


def stop_child(name):
    process = CHILDREN.pop(name, None)
    if process is None or process.poll() is not None:
        return
    try:
        command([sys.executable, __file__, 'signal', process.pid], timeout=5)
        process.wait(timeout=20)
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
        process.terminate()
        process.wait(timeout=10)


RESTART_BACKEND_REQUEST = DATA / 'restart_backend.request'


def restart_backend():
    """Reload only the backend (API + analytics) after an update. The collector (Telegraf), the database and the web
    server keep running, so PLC values keep being recorded; pages show 'API not reachable' for a few seconds."""
    log('Backend restart requested (update installed). Collector, database and web server keep running.')
    stop_child('api')
    stop_child('backend')
    backend = ROOT / 'backend'
    api = ROOT / 'native' / 'bin' / ('api.exe' if os.name == 'nt' else 'api')
    for attempt in (1, 2):
        if api.exists():
            os.environ['DRILLBIT_API_PORT'] = '18012'
            spawn('backend', [sys.executable, ROOT / 'backend_bootstrap.py'], backend)
            wait_http('http://127.0.0.1:18012/health')
            os.environ['PYTHON_API_URL'] = 'http://127.0.0.1:18012'
            os.environ['FIELD_REGISTRY_PATH'] = str(ROOT / 'native' / 'api' / 'field_registry.json')
            os.environ['API_PORT'] = str(PORTS['backend'])
            spawn('api', [api])
        else:
            spawn('backend', [sys.executable, ROOT / 'backend_bootstrap.py'], backend)
        try:
            wait_http(f"http://127.0.0.1:{PORTS['backend']}/health")
            log('Backend restarted with the updated files.')
            return
        except Exception as exc:
            log(f'Backend did not answer after the restart (attempt {attempt}): {exc}')
            stop_child('api')
            stop_child('backend')
    raise RuntimeError('Backend did not start after the update. Check logs/backend.log')


def _import_local_ai():
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    import local_ai
    return local_ai


def check_children():
    for name, process in list(CHILDREN.items()):
        if process.poll() is not None:
            if name == 'cameras':
                # Optional: snapshot cameras and the rest of the application keep running.
                CHILDREN.pop('cameras', None)
                log('Camera converter stopped (see logs/cameras.log). Live RTSP video unavailable; snapshot cameras still work.')
                continue
            if name == 'ai':
                # The local AI is optional: analytics keep running and the assistant falls back to limited mode.
                CHILDREN.pop('ai', None)
                log('Local AI model stopped (see logs/ai.log). Assistant continues in limited mode.')
                try:
                    local_ai = _import_local_ai()
                    local_ai.clear_runtime(ROOT)
                except Exception:
                    pass
                continue
            raise RuntimeError(f'{name} stopped unexpectedly. Check logs/{name}.log')


def collector_args():
    args = [ROOT / 'runtime/telegraf/telegraf.exe', '--config', DATA / 'telegraf.conf']
    if os.environ.get('DRILLBIT_TEST_NO_PLC') == '1':
        args += ['--input-filter', 'internal']
    return args


def environment():
    from dotenv import dotenv_values
    from sqlalchemy.engine import URL as DbURL
    values = dotenv_values(ROOT / 'config.env')
    os.environ.update({k: str(v) for k, v in values.items() if v is not None})
    os.environ.update({
        'DATABASE_URL': DbURL.create('postgresql', username=values['POSTGRES_USER'],
            password=values['POSTGRES_PASSWORD'], host='127.0.0.1', port=PORTS['postgres'],
            database=values.get('POSTGRES_DB', 'rig_manager')).render_as_string(hide_password=False),
        'PGPASSWORD': values['POSTGRES_PASSWORD'],
        'TIMESCALE_REQUIRED': 'true',
        'LEGACY_INFLUX_URL': 'http://127.0.0.1:18086',
        'INFLUXDB_TOKEN': values.get('INFLUXDB_TOKEN', 'my-super-secret-auth-token'),
        'INFLUX_TOKEN': values.get('INFLUXDB_TOKEN', 'my-super-secret-auth-token'),
        'INFLUXDB_ORG': values.get('INFLUXDB_ORG', 'nov_rig'),
        'INFLUXDB_BUCKET': values.get('INFLUXDB_BUCKET', 'rig_data'),
        'TELEGRAF_CONF_PATH': str(DATA / 'telegraf.conf'),
        'TELEGRAF_HOST_CONF_PATH': '', 'LIVE_MODE': 'true', 'ENV': 'production',
        'CORS_ORIGINS': URL + f",http://localhost:{PORTS['web']}",
        'PYTHONIOENCODING': 'utf-8', 'PYTHONUNBUFFERED': '1',
    })
    return values


def start_services():
    config = environment()
    pg = ROOT / 'runtime/pgsql/bin'
    pgdata = DATA / 'postgres'
    timescale_control = ROOT / 'runtime/pgsql/share/extension/timescaledb.control'
    if not timescale_control.exists():
        raise RuntimeError('TimescaleDB extension is missing from runtime/pgsql.')
    if not (pgdata / 'PG_VERSION').exists():
        if pgdata.exists() and any(pgdata.iterdir()):
            raise RuntimeError('Incomplete PostgreSQL initialization. Preserve data and inspect logs.')
        password_file = DATA / 'init-password.tmp'
        password_file.write_text(config['POSTGRES_PASSWORD'], encoding='utf-8')
        try:
            command([pg / 'initdb.exe', '-D', pgdata, '-U', config['POSTGRES_USER'],
                     '--pwfile', password_file, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C'])
        finally:
            password_file.unlink(missing_ok=True)
    postgres_conf = pgdata / 'postgresql.conf'
    conf_text = postgres_conf.read_text(encoding='utf-8')
    preload = "shared_preload_libraries = 'timescaledb'"
    if re.search(r'^\s*#?\s*shared_preload_libraries\s*=.*$', conf_text, flags=re.MULTILINE):
        conf_text = re.sub(r'^\s*#?\s*shared_preload_libraries\s*=.*$', preload,
                           conf_text, count=1, flags=re.MULTILINE)
    else:
        conf_text += '\n' + preload + '\n'
    postgres_conf.write_text(conf_text, encoding='utf-8')
    spawn('postgres', [pg / 'postgres.exe', '-D', pgdata, '-h', '127.0.0.1', '-p', PORTS['postgres']])
    import psycopg2
    from psycopg2 import sql
    until = time.monotonic() + 60
    while True:
        try:
            connection = psycopg2.connect(host='127.0.0.1', port=PORTS['postgres'],
                user=config['POSTGRES_USER'], password=config['POSTGRES_PASSWORD'], dbname='postgres')
            break
        except psycopg2.OperationalError:
            check_children()
            if time.monotonic() > until:
                raise
            time.sleep(1)
    try:
        connection.autocommit = True
        dbname = config.get('POSTGRES_DB', 'rig_manager')
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1 FROM pg_database WHERE datname=%s', (dbname,))
            if not cursor.fetchone():
                cursor.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(dbname)))
    finally:
        connection.close()
    if not (DATA / 'postgres-restored.ok').exists():
        log('Restoring the packaged well, user and Modbus configuration (first start only).')
        command([pg / 'pg_restore.exe', '--exit-on-error', '--single-transaction', '--no-owner',
                 '--no-privileges', '-h', '127.0.0.1', '-p', PORTS['postgres'], '-U', config['POSTGRES_USER'],
                 '-d', dbname, ROOT / 'backups/rig_manager.dump'])
        (DATA / 'postgres-restored.ok').write_text('Restored once. Never overwrite active data.\n')
    migration_marker = DATA / 'timescale-migrated.ok'
    legacy_data = DATA / 'influx'
    legacy_backup = ROOT / 'backups/influx'
    if not migration_marker.exists() and (legacy_data.exists() or legacy_backup.exists()):
        legacy_data.mkdir(exist_ok=True)
        spawn('legacy-influx', [ROOT / 'runtime/influx/influxd.exe', '--http-bind-address',
              '127.0.0.1:18086', '--bolt-path', legacy_data / 'influxd.bolt',
              '--sqlite-path', legacy_data / 'influxd.sqlite', '--engine-path', legacy_data / 'engine',
              '--reporting-disabled'])
        legacy_url = os.environ['LEGACY_INFLUX_URL']
        wait_http(legacy_url + '/health')
        if not (DATA / 'influx-restored.ok').exists() and legacy_backup.exists():
            if request(legacy_url + '/api/v2/setup').get('allowed'):
                request(legacy_url + '/api/v2/setup', {
                    'username': 'drillbit-local', 'password': config['POSTGRES_PASSWORD'],
                    'org': config.get('INFLUXDB_ORG', 'nov_rig'),
                    'bucket': config.get('INFLUXDB_BUCKET', 'rig_data'),
                    'token': config.get('INFLUXDB_TOKEN', 'my-super-secret-auth-token')})
            command([ROOT / 'runtime/influx/influx.exe', 'restore', '--full', '--host', legacy_url,
                     legacy_backup])
            (DATA / 'influx-restored.ok').write_text('Legacy backup restored for migration.\n')
        log('Migrating legacy telemetry history into TimescaleDB (one time only).')
        command([sys.executable, ROOT / 'backend/scripts/migrate_influx_to_timescale.py'],
                cwd=ROOT / 'backend', timeout=1800)
        stop_child('legacy-influx')
        migration_marker.write_text('InfluxDB history imported into TimescaleDB.\n')
    backend = ROOT / 'backend'
    mqttdata = DATA / 'mqtt'
    mqttdata.mkdir(exist_ok=True)
    if not (DATA / 'mqtt-restored.ok').exists():
        snapshot = ROOT / 'backups/mqtt/mosquitto.db'
        if snapshot.exists() and not (mqttdata / 'mosquitto.db').exists():
            shutil.copy2(snapshot, mqttdata / 'mosquitto.db')
        (DATA / 'mqtt-restored.ok').write_text('Restored once.\n')
    mqttconf = DATA / 'mosquitto.conf'
    mqttconf.write_text(f'listener {PORTS["mqtt"]} 127.0.0.1\nallow_anonymous true\npersistence true\npersistence_location {mqttdata.as_posix()}/\nlog_dest stdout\n', encoding='utf-8')
    spawn('mqtt', [ROOT / 'runtime/mosquitto/mosquitto.exe', '-c', mqttconf])
    command([sys.executable, '-c', 'from services.telegraf_sync import sync_telegraf_config; sync_telegraf_config()'], cwd=backend)
    native_bin = ROOT / 'native' / 'bin'
    historian = native_bin / ('historian.exe' if os.name == 'nt' else 'historian')
    analyticsd = native_bin / ('analyticsd.exe' if os.name == 'nt' else 'analyticsd')
    if historian.exists() and analyticsd.exists():
        spawn('historian', [historian])
        wait_http('http://127.0.0.1:18011/health')
        spawn('analyticsd', [analyticsd])
        wait_http('http://127.0.0.1:18010/health')
        os.environ['ANALYTICS_GO_URL'] = 'http://127.0.0.1:18010'
    api = native_bin / ('api.exe' if os.name == 'nt' else 'api')
    if api.exists():
        os.environ['DRILLBIT_API_PORT'] = '18012'
        spawn('backend', [sys.executable, ROOT / 'backend_bootstrap.py'], backend)
        wait_http('http://127.0.0.1:18012/health')
        os.environ['PYTHON_API_URL'] = 'http://127.0.0.1:18012'
        os.environ['FIELD_REGISTRY_PATH'] = str(ROOT / 'native' / 'api' / 'field_registry.json')
        os.environ['API_PORT'] = str(PORTS['backend'])
        spawn('api', [api])
    else:
        spawn('backend', [sys.executable, ROOT / 'backend_bootstrap.py'], backend)
    wait_http(f"http://127.0.0.1:{PORTS['backend']}/health")
    spawn('telegraf', collector_args())
    nginx = ROOT / 'runtime/nginx'
    (nginx / 'logs').mkdir(parents=True, exist_ok=True)
    for temp_name in ('client_body_temp', 'proxy_temp', 'fastcgi_temp', 'uwsgi_temp', 'scgi_temp'):
        (nginx / 'temp' / temp_name).mkdir(parents=True, exist_ok=True)
    webroot = (ROOT / 'frontend/dist').as_posix()
    template = (ROOT / 'nginx.conf.template').read_text()
    conf = template.replace('@WEBROOT@', webroot).replace('@WEBPORT@', str(PORTS['web'])).replace('@APIPORT@', str(PORTS['backend']))
    (nginx / 'conf/nginx.conf').write_text(conf)
    command([nginx / 'nginx.exe', '-t'], cwd=nginx)
    spawn('web', [nginx / 'nginx.exe'], nginx)
    # Health is proxied through the same server the browser will use.
    wait_http(URL + '/api/health')
    start_local_ai()
    start_cameras()


def start_cameras():
    """Optional live-video converter for RTSP cameras (runtime/go2rtc/go2rtc.exe). Loopback only; never blocks startup."""
    exe = ROOT / 'runtime/go2rtc/go2rtc.exe'
    if not exe.exists():
        return
    try:
        conf = DATA / 'go2rtc.yaml'
        conf.write_text('api:\n  listen: "127.0.0.1:1984"\nrtsp:\n  listen: "127.0.0.1:8554"\n'
                        'webrtc:\n  listen: "127.0.0.1:8555"\nlog:\n  level: warn\n', encoding='utf-8')
        spawn('cameras', [exe, '-config', conf], exe.parent)
        log('Camera converter (go2rtc) starting on 127.0.0.1:1984.')
    except Exception as exc:
        log(f'Camera converter not started: {exc}. Snapshot cameras still work.')


def start_local_ai():
    """Optional offline AI model (installed by the Local AI bundle). Loopback only; never blocks or fails startup."""
    try:
        local_ai = _import_local_ai()
        plan = local_ai.prepare(ROOT, log)
        if plan:
            spawn('ai', plan['args'], plan['cwd'])
            local_ai.write_runtime(ROOT, plan, CHILDREN['ai'].pid)
            log(f"Local AI model starting on 127.0.0.1:{plan['port']} ({plan['model_file']}).")
    except Exception as exc:
        log(f'Local AI not started: {exc}. Assistant runs in limited mode.')


def shutdown_services():
    global READY
    READY = False
    for name in ('cameras', 'ai', 'web', 'telegraf', 'api', 'backend', 'analyticsd', 'historian', 'mqtt', 'legacy-influx', 'postgres'):
        try:
            if name == 'web' and name in CHILDREN and CHILDREN[name].poll() is None:
                command([ROOT / 'runtime/nginx/nginx.exe', '-s', 'quit'], cwd=ROOT / 'runtime/nginx', timeout=10)
                CHILDREN[name].wait(timeout=15)
            if name == 'postgres' and name in CHILDREN and CHILDREN[name].poll() is None:
                command([ROOT / 'runtime/pgsql/bin/pg_ctl.exe', '-D', DATA / 'postgres', '-m', 'fast', '-w', 'stop'], timeout=45)
            stop_child(name)
        except Exception as exc:
            log(f'Shutdown {name}: {exc}')
    try:
        local_ai = _import_local_ai()
        local_ai.clear_runtime(ROOT)
    except Exception:
        pass
    log('Application stopped. Databases are retained in data/.')


def _port_busy(port):
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1', port))
            return False
        except OSError:
            return True


def port_owner(port):
    """Name and path of the program listening on a local port (for the log), or '' if unknown."""
    script = (f"$c = Get-NetTCPConnection -LocalPort {int(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; "
              "if ($c) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $c.OwningProcess); "
              "'{0} (PID {1}) {2}' -f $p.Name, $c.OwningProcess, $p.ExecutablePath }")
    try:
        return subprocess.run(['powershell', '-NoProfile', '-Command', script], capture_output=True, text=True,
                              timeout=60, creationflags=NO_WINDOW).stdout.strip()
    except Exception:
        return ''


def clear_stale_processes():
    """Close leftover processes of THIS application copy (programs under this folder's runtime\ directory, e.g. after
    Windows signed out or a crash left them running). Other programs are never touched; this launcher and the start
    program that called it are kept."""
    keep = {os.getpid(), os.getppid()}
    runtime = str(ROOT / 'runtime').lower().replace('/', '\\')
    script = ("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | "
              "ForEach-Object { '{0}|{1}' -f $_.ProcessId, $_.ExecutablePath }")
    try:
        out = subprocess.run(['powershell', '-NoProfile', '-Command', script], capture_output=True, text=True,
                             timeout=60, creationflags=NO_WINDOW).stdout
    except Exception as exc:
        log(f'Could not list leftover processes: {exc}')
        return
    for line in out.splitlines():
        pid, _, path = line.strip().partition('|')
        if not pid.isdigit() or int(pid) in keep:
            continue
        if path.lower().replace('/', '\\').startswith(runtime + '\\'):
            log(f'Closing leftover process {pid}: {path}')
            subprocess.run(['taskkill', '/PID', pid, '/T', '/F'], capture_output=True, creationflags=NO_WINDOW)
    time.sleep(3)


def serve():
    global READY
    require_standard_user()
    DATA.mkdir(exist_ok=True)
    lock = (DATA / 'launcher.lock').open('a+b')
    lock.seek(0)
    try:
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        raise RuntimeError('This copy is already starting or running.')
    token = secrets.token_urlsafe(32)
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            if not secrets.compare_digest(self.headers.get('Authorization', ''), 'Token ' + token):
                self.send_error(403)
                return
            if self.path != '/status':
                self.send_error(404)
                return
            body = json.dumps({'root': str(ROOT), 'ready': READY}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            if self.path != '/stop' or not secrets.compare_digest(self.headers.get('Authorization', ''), 'Token ' + token):
                self.send_error(403)
                return
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{}')
            STOP.set()
    server = http.server.ThreadingHTTPServer(('127.0.0.1', PORTS['control']), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    STATE.write_text(json.dumps({'token': token, 'pid': os.getpid(), 'root': str(ROOT)}))
    try:
        busy = [f'{name} ({port})' for name, port in PORTS.items() if name != 'control' and _port_busy(port)]
        if busy:
            log('Ports still in use by a previous run: ' + ', '.join(busy) + '. Closing leftover processes of this application.')
            clear_stale_processes()
            busy = [f'{name} ({port})' for name, port in PORTS.items() if name != 'control' and _port_busy(port)]
            if busy:
                for name, port in PORTS.items():
                    if name != 'control' and _port_busy(port):
                        log(f'Port {port} ({name}) is held by: ' + (port_owner(port) or 'unknown program'))
                raise RuntimeError('Ports still in use by another program: ' + ', '.join(busy) + '. Restart Windows, then start again.')
        RESTART_BACKEND_REQUEST.unlink(missing_ok=True)   # a request left from before this start is already satisfied
        start_services()
        READY = True
        log('Ready: ' + URL)
        config_hash = hashlib.sha256((DATA / 'telegraf.conf').read_bytes()).digest()
        while not STOP.wait(2):
            check_children()
            if RESTART_BACKEND_REQUEST.exists():
                RESTART_BACKEND_REQUEST.unlink(missing_ok=True)
                restart_backend()
            new_hash = hashlib.sha256((DATA / 'telegraf.conf').read_bytes()).digest()
            if new_hash != config_hash and 'telegraf' in CHILDREN:
                log('Modbus configuration changed. Reloading collector.')
                stop_child('telegraf')
                spawn('telegraf', collector_args())
                config_hash = new_hash
    finally:
        shutdown_services()
        server.shutdown()
        server.server_close()
        STATE.unlink(missing_ok=True)
        lock.close()


def start():
    require_standard_user()
    state, status = current()
    if not state:
        LOGS.mkdir(exist_ok=True)
        log('Starting Windows application. First start also restores the packaged databases.')
        with (LOGS / 'launcher.log').open('ab') as output:
            process = subprocess.Popen([sys.executable, __file__, 'run'], cwd=ROOT,
                stdout=output, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP)
    else:
        process = None
    until = time.monotonic() + 900
    last_report = 0
    while time.monotonic() < until:
        state, status = current()
        if status and status['ready']:
            if os.environ.get('DRILLBIT_NO_BROWSER') != '1':
                webbrowser.open(URL)
            log('Application ready: ' + URL)
            return
        if process and process.poll() is not None:
            raise RuntimeError('Startup failed. Open logs/launcher.log for details.')
        if time.monotonic() - last_report > 15:
            log('Waiting for services and database restore...')
            last_report = time.monotonic()
        time.sleep(1)
    raise RuntimeError('Startup is still in progress. Check logs/launcher.log before retrying.')


def stop():
    state, _ = current()
    if not state:
        log('This application copy is not running.')
        return
    request(f"http://127.0.0.1:{PORTS['control']}/stop", {}, state['token'])
    for _ in range(120):
        if current()[0] is None:
            log('Application stopped. Saved data is preserved.')
            return
        time.sleep(1)
    raise RuntimeError('Shutdown is still in progress. Check logs/launcher.log.')


if __name__ == '__main__':
    try:
        action = sys.argv[1] if len(sys.argv) > 1 else 'start'
        if action == 'signal':
            signal_child(sys.argv[2])
        elif action == 'run':
            serve()
        elif action == 'stop':
            stop()
        elif action == 'start':
            start()
        else:
            raise ValueError('Use start or stop.')
    except Exception as error:
        log(str(error))
        if len(sys.argv) > 1 and sys.argv[1] == 'run':
            import traceback
            traceback.print_exc()
        sys.exit(1)
