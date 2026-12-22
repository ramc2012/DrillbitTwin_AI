package main

import (
	"math"
	"testing"
	"time"
)

var t0 = time.Date(2026, 1, 5, 12, 0, 0, 0, time.UTC)

func near(t *testing.T, what string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-6 {
		t.Errorf("%s: %v, want %v", what, got, want)
	}
}

func TestLedgerCreditsOnlyObservedTime(t *testing.T) {
	cfg := plantDefaults()
	r := &runTotals{seconds: map[string]float64{}}
	var open *runSpan
	step := func(after float64, state string, power float64) {
		t0 := t0.Add(time.Duration(after * float64(time.Second)))
		spans := r.advance(open, state, power, nil, t0, cfg)
		open = spans[len(spans)-1]
	}
	step(0, runningLoaded, 360)
	step(10, runningLoaded, 360)
	near(t, "energy", r.energy, 1)
	step(20, stopped, 0) // not yet confirmed: 15 s are required
	if r.lastState != runningLoaded || r.pending != stopped {
		t.Errorf("changed state without confirmation: %s", r.lastState)
	}
	step(40, stopped, 0)
	if r.lastState != stopped || open.state != stopped {
		t.Errorf("not stopped after confirmation: %s", r.lastState)
	}
	step(400, runningLoaded, 360) // nobody watched for six minutes
	near(t, "unknown", r.seconds[unknown], 360)
	near(t, "running", r.seconds[runningLoaded], 40)
	near(t, "stopped", r.seconds[stopped], 0)
	step(405, unknown, 0) // a controller that stops answering is not shown as running
	if r.lastState != unknown {
		t.Errorf("unknown must take effect at once, got %s", r.lastState)
	}
}

func TestEnergyCounterResetAndRollover(t *testing.T) {
	r := &runTotals{}
	for _, v := range []float64{100, 150, 20, 25, counterSpan - 5, 10} {
		r.count(&v)
	}
	if r.resets != 1 || r.rollovers != 1 {
		t.Errorf("resets %d, rollovers %d", r.resets, r.rollovers)
	}
	near(t, "energy", r.counterEnergy, 50+5+(counterSpan-5-25)+15)
}

func TestStateIsUnknownWithoutEvidence(t *testing.T) {
	cfg := plantDefaults()
	for name, c := range map[string]struct {
		values  M
		current string
		want    string
	}{
		"no link":            {M{"_connected": false, "speed": 1500.0}, "", unknown},
		"no speed, no power": {M{"_connected": true, "load_percent": 40.0}, "", unknown},
		"power zero only":    {M{"_connected": true, "active_power_in_use": 0.0}, "", unknown},
		"speed zero":         {M{"_connected": true, "speed": 0.0}, "", stopped},
		"no load figure":     {M{"_connected": true, "speed": 1500.0, "active_power_in_use": 50.0}, "", unknown},
		"on load":            {M{"_connected": true, "speed": 1500.0, "load_percent": 31.0}, "", runningLoaded},
		"held by hysteresis": {M{"_connected": true, "speed": 1500.0, "load_percent": 31.0}, runningLowLoad, runningLowLoad},
	} {
		if got := cfg.classify(c.values, c.current, "gs1").state; got != c.want {
			t.Errorf("%s: %s, want %s", name, got, c.want)
		}
	}
}

func TestPeriodsFollowTheRigsClock(t *testing.T) {
	cfg := plantDefaults()
	at := time.Date(2026, 1, 4, 20, 0, 0, 0, time.UTC) // 01:30 on Monday the 5th at the rig
	for name, want := range map[string][2]string{
		"day": {"2026-01-05T00:00:00+05:30", "2026-01-06T00:00:00+05:30"}, "shift": {"2026-01-04T18:00:00+05:30", "2026-01-05T06:00:00+05:30"},
		"week": {"2026-01-05T00:00:00+05:30", "2026-01-12T00:00:00+05:30"}, "month": {"2026-01-01T00:00:00+05:30", "2026-02-01T00:00:00+05:30"},
	} {
		if p := cfg.periodOf(name, at); p.from.Format(time.RFC3339) != want[0] || p.to.Format(time.RFC3339) != want[1] {
			t.Errorf("%s: %s to %s", name, p.from, p.to)
		}
	}
}

func TestSpansAreClippedToThePeriod(t *testing.T) {
	spans := []runSpan{{state: runningLoaded, from: t0.Add(-time.Hour), to: t0.Add(time.Hour), energy: 200}, {state: stopped, from: t0.Add(time.Hour), to: t0.Add(2 * time.Hour)},
		{state: runningLowLoad, from: t0.Add(2 * time.Hour)}}
	got := totalsIn(spans, t0, t0.Add(4*time.Hour), t0.Add(3*time.Hour))
	near(t, "running", got["running_s"].(float64), 7200)
	near(t, "energy", got["energy_kwh"].(float64), 100)
	if got["starts"] != 1 {
		t.Errorf("starts: %v", got["starts"])
	}
}

func TestGasVolumeLeavesOutGapsButNotAverages(t *testing.T) {
	row := func(after int, step int, flow, count float64) M {
		return M{"time": iso(t0.Add(time.Duration(after) * time.Second)), "_interval_ms": float64(step * 1000), "skid_outlet_mass_flow_m3h": flow, "cumulative_gas_flow_m3": count}
	}
	got := flowVolume([]M{row(0, 0, 3600, 0), row(10, 0, 3600, 0), row(600, 0, 3600, 0)})
	near(t, "volume", got["volume_m3"].(float64), 10)
	near(t, "gap", got["uncounted_gap_s"].(float64), 590)
	near(t, "averages", flowVolume([]M{row(0, 600, 60, 0), row(600, 600, 60, 0)})["volume_m3"].(float64), 10)
	counter := counterVolume([]M{row(0, 0, 0, 5), row(1, 0, 0, 9), row(2, 0, 0, 1), row(3, 0, 0, 2)})
	if counter["volume_m3"] != 5.0 || counter["counter_resets"] != 1 {
		t.Errorf("counter: %v", counter)
	}
	if flowVolume(nil)["volume_m3"] != nil {
		t.Error("no samples must give no volume, not zero")
	}
}
