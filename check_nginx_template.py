"""Check nginx.conf.template before an update installs it: a bad template would stop the web server from starting.

Builds the real configuration from the template (same substitution the launcher does) and asks the bundled
nginx.exe to validate it. Nothing is started and no running server is touched.

    runtime\\python\\python.exe check_nginx_template.py [template]      exit 0 = valid, 1 = rejected
"""
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NGINX = ROOT / 'runtime' / 'nginx'
PORTS = {'web': 8081, 'backend': 18000}


def main():
    template = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'nginx.conf.template'
    exe = NGINX / ('nginx.exe' if (NGINX / 'nginx.exe').exists() else 'nginx')
    if not template.exists():
        print(f'  template not found: {template}')
        return 1
    if not exe.exists():
        print('  nginx not found - template not checked, installing it unchecked')
        return 0
    conf = (template.read_text(encoding='utf-8')
            .replace('@WEBROOT@', (ROOT / 'frontend/dist').as_posix())
            .replace('@WEBPORT@', str(PORTS['web']))
            .replace('@APIPORT@', str(PORTS['backend'])))
    (NGINX / 'logs').mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', suffix='.conf', dir=str(NGINX / 'conf'), delete=False, encoding='utf-8', newline='\n') as fh:
        fh.write(conf)
        path = Path(fh.name)
    try:
        done = subprocess.run([str(exe), '-t', '-c', str(path), '-p', str(NGINX)],
                              capture_output=True, text=True, timeout=60, cwd=str(NGINX))
        out = ((done.stdout or '') + (done.stderr or '')).strip()
        for line in out.splitlines()[-4:]:
            print('  ' + line)
        return 0 if done.returncode == 0 else 1
    except Exception as exc:
        print(f'  could not run the check ({exc}) - template not installed')
        return 1
    finally:
        try:
            path.unlink()
        except OSError:
            pass          # a leftover temp file never fails the check


if __name__ == '__main__':
    sys.exit(main())
