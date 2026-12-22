"""A service that stops is started again and never takes the others down. Real child processes, no Windows needed."""
import subprocess
import sys
import threading
import time
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from recovery import DELAYS, SLOW_DELAYS, STABLE_AFTER, Recovery, Responsive


class Clock:
    now = 1000.0

    def __call__(self):
        return self.now


def test_attempts_slow_down_but_never_end():
    clock, starts = Clock(), []
    recovery = Recovery({'web': lambda: starts.append(clock.now)}, lambda _: None, clock=clock)
    waited = []
    for _ in range(8):
        recovery.stopped('web', 'stopped')
        waited.append(recovery.due['web'] - clock.now)
        clock.now = recovery.due['web'] - 0.1
        before = len(starts); recovery.run_due(); assert len(starts) == before      # not early
        clock.now += 0.1
        recovery.run_due()
    assert waited == [*DELAYS, 60, 60, 60] and len(starts) == 8


def test_a_long_good_run_starts_the_count_again():
    clock = Clock()
    recovery = Recovery({'web': lambda: None}, lambda _: None, clock=clock)
    for _ in range(4):
        recovery.stopped('web', 'stopped'); clock.now = recovery.due['web']; recovery.run_due()
    clock.now += STABLE_AFTER
    recovery.stopped('web', 'stopped')
    assert recovery.due['web'] - clock.now == DELAYS[0]


def test_failed_start_is_tried_again_and_missing_extra_is_left_alone():
    clock, tries = Clock(), []

    def broken():
        tries.append(1)
        if len(tries) < 3:
            raise RuntimeError('port in use')
    recovery = Recovery({'web': broken, 'ai': lambda: False}, lambda _: None, slow=('ai',), clock=clock)
    recovery.stopped('web', 'stopped'); recovery.stopped('ai', 'stopped')
    assert recovery.due['ai'] - clock.now == SLOW_DELAYS[0]
    for _ in range(60):
        clock.now += 2; recovery.run_due()
    assert len(tries) == 3 and recovery.due == {}


def test_hung_only_after_the_whole_limit_without_an_answer():
    clock, ok = Clock(), [True]

    def probe():
        if not ok[0]:
            raise OSError('timed out')
    watch = Responsive(probe, clock=clock)
    clock.now += 100; assert not watch.hung()
    ok[0] = False
    clock.now += 100; assert not watch.hung()
    ok[0] = True
    clock.now += 100; assert not watch.hung()       # answered in between
    ok[0] = False
    clock.now += 60; assert not watch.hung()
    clock.now += 60; assert watch.hung()


@pytest.fixture
def launcher(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, 'msvcrt', types.ModuleType('msvcrt'))
    monkeypatch.delitem(sys.modules, 'launcher', raising=False)
    import launcher as module
    import recovery
    (tmp_path / 'data').mkdir(); (tmp_path / 'data/telegraf.conf').write_text('one')
    monkeypatch.setattr(module, 'DATA', tmp_path / 'data')
    monkeypatch.setattr(module, 'RESTART_BACKEND_REQUEST', tmp_path / 'data/restart_backend.request')
    monkeypatch.setattr(recovery, 'DELAYS', (0.1, 0.2))
    monkeypatch.setattr(module, 'request', lambda *a, **k: {})
    monkeypatch.setattr(module, 'wait_http', lambda *a, **k: {})
    lines = []
    monkeypatch.setattr(module, 'log', lines.append)
    module.lines = lines

    class Stop(threading.Event):
        def wait(self, _):                  # the real loop, 40 times faster
            return super().wait(0.05)
    monkeypatch.setattr(module, 'STOP', Stop())

    def spawn(name):
        module.CHILDREN[name] = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])
    names = {'postgres': 'start_postgres', 'mqtt': 'start_mqtt', 'backend': 'start_backend',
             'telegraf': 'start_collector', 'web': 'start_web'}
    for name, function in names.items():
        monkeypatch.setattr(module, function, lambda name=name: spawn(name))
        spawn(name)

    def stop_child(name):
        child = module.CHILDREN.pop(name, None)
        if child:
            child.kill(); child.wait()
    monkeypatch.setattr(module, 'stop_child', stop_child)
    worker = threading.Thread(target=module.supervise, daemon=True)
    worker.start(); module.worker = worker
    yield module
    module.STOP.set(); worker.join(5)
    for child in module.CHILDREN.values():
        child.kill(); child.wait()


def until(condition, seconds=8):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.02)
    return False


@pytest.mark.parametrize('name', ['postgres', 'mqtt', 'backend', 'telegraf', 'web'])
def test_a_killed_service_comes_back_and_the_others_are_untouched(launcher, name):
    before = {n: p.pid for n, p in launcher.CHILDREN.items()}
    launcher.CHILDREN[name].kill()
    assert until(lambda: name in launcher.CHILDREN and launcher.CHILDREN[name].pid != before[name]), launcher.lines
    assert launcher.worker.is_alive()
    assert {n: p.pid for n, p in launcher.CHILDREN.items() if n != name} == {n: p for n, p in before.items() if n != name}
    assert any('Other services keep running' in line for line in launcher.lines)


def test_unreadable_collector_file_does_not_end_the_application(launcher):
    conf = launcher.DATA / 'telegraf.conf'
    conf.unlink()
    assert until(lambda: any('reload_collector' in line for line in launcher.lines))
    old = launcher.CHILDREN['telegraf'].pid
    conf.write_text('two')
    assert until(lambda: 'telegraf' in launcher.CHILDREN and launcher.CHILDREN['telegraf'].pid != old)
    assert launcher.worker.is_alive()
    assert sum('reload_collector' in line for line in launcher.lines) == 1


def test_an_update_restarts_the_backend_exactly_once(launcher):
    old = launcher.CHILDREN['backend'].pid
    launcher.RESTART_BACKEND_REQUEST.write_text('')
    assert until(lambda: 'backend' in launcher.CHILDREN and launcher.CHILDREN['backend'].pid != old)
    new = launcher.CHILDREN['backend'].pid
    time.sleep(0.6)
    assert launcher.CHILDREN['backend'].pid == new and 'backend' not in launcher.RECOVERY.due


def test_a_crash_while_starting_up_is_still_reported(monkeypatch):
    monkeypatch.setitem(sys.modules, 'msvcrt', types.ModuleType('msvcrt'))
    monkeypatch.delitem(sys.modules, 'launcher', raising=False)
    import launcher as module
    monkeypatch.setattr(module, 'log', lambda _: None)
    for name in ('mqtt', 'postgres'):
        module.CHILDREN[name] = subprocess.Popen([sys.executable, '-c', 'raise SystemExit(3)'])
        module.CHILDREN[name].wait()
    with pytest.raises(RuntimeError, match='postgres stopped unexpectedly'):
        module.check_children()
    assert module.EARLY_STOPS == ['mqtt']
