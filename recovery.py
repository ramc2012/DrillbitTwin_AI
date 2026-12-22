"""Decides when a stopped service is started again. No Windows calls here, so it can be tested anywhere."""
import time

DELAYS = (2, 5, 15, 30, 60)      # seconds before each new attempt; the last one repeats for as long as it takes
SLOW_DELAYS = (30, 120, 600)     # for extras the rig can do without, so they never compete with the rest for the PC
STABLE_AFTER = 300               # running this long means the next stop is a new problem, not the same one


class Recovery:
    """One entry per stopped service. A service is never given up on: a rig has nobody watching a console."""

    def __init__(self, restarts, log, slow=(), clock=time.monotonic):
        self.restarts = restarts          # {name: function that starts it; returns False when it is not installed}
        self.slow = slow
        self.log, self.clock = log, clock
        self.failures, self.started, self.due = {}, {}, {}

    def running(self, name):
        self.due.pop(name, None)          # never start a second one
        self.started[name] = self.clock()

    def stopped(self, name, why):
        """Note a stop and set the time of the next attempt."""
        now = self.clock()
        if now - self.started.get(name, now) >= STABLE_AFTER:
            self.failures[name] = 0
        failed = self.failures.get(name, 0)
        delays = SLOW_DELAYS if name in self.slow else DELAYS
        delay = delays[min(failed, len(delays) - 1)]
        self.failures[name], self.due[name] = failed + 1, now + delay
        self.log(f'{name} {why}. Starting it again in {delay} s (attempt {failed + 1}). Other services keep running.')

    def run_due(self):
        """Start every service whose time has come. One that fails to start is tried again later."""
        for name in [n for n, at in self.due.items() if at <= self.clock()]:
            del self.due[name]
            try:
                if self.restarts[name]() is False:
                    self.log(f'{name} is not available any more. The application continues without it.')
                    continue
                self.running(name)
                self.log(f'{name} started again.')
            except Exception as exc:
                self.stopped(name, f'did not start: {exc}')


class Responsive:
    """Notices a service that is still running but has stopped answering."""

    def __init__(self, probe, every=15, limit=120, clock=time.monotonic):
        self.probe, self.every, self.limit, self.clock = probe, every, limit, clock
        self.reset()

    def reset(self):
        self.answered = self.checked = self.clock()

    def hung(self):
        now = self.clock()
        if now - self.checked < self.every:
            return False
        self.checked = now
        try:
            self.probe()
            self.answered = self.clock()
        except Exception:
            pass
        return self.clock() - self.answered >= self.limit
