package main

import (
	"testing"
	"time"
)

func TestAStaleReadingIsMissingAndKeepsItsLastValue(t *testing.T) {
	row := M{"WOB": 12.5, "_quality": M{"WOB": M{"quality": "STALE", "timestamp": "2026-01-01T00:00:00+00:00"}}}
	convert(row)
	if row["WOB"] != nil || row["WeightOnBit"] != nil {
		t.Errorf("shown as live: %v", row)
	}
	if q := row["_quality"].(M)["WeightOnBit"].(M); q["last_value"] != 12.5 || q["last_value_unit"] != "ton" {
		t.Errorf("last value: %v", q)
	}
}

func TestConversionHappensOnce(t *testing.T) {
	row := M{"ROP": 100.0, "TONG_TRQ": 1.5, "BH": 20.123}
	for range 2 {
		convert(row)
	}
	if row["ROP"] != 30.48 || row["Pipe Torque"] != 3000.0 || row["BlockPosition"] != 20.12 {
		t.Errorf("%v", row)
	}
}

func TestQuality(t *testing.T) {
	for _, c := range []struct {
		value any
		age   time.Duration
		want  string
	}{{1.0, 0, "LIVE"}, {1.0, 11 * time.Second, "STALE"}, {1.0, -6 * time.Second, "STALE"}, {"x", 0, "INVALID"}, {true, 0, "INVALID"}, {nil, 0, "INVALID"}} {
		if got := qualityOf(c.value, t0.Add(-c.age), t0)["quality"]; got != c.want {
			t.Errorf("%v aged %s: %v, want %s", c.value, c.age, got, c.want)
		}
	}
}

func TestSteps(t *testing.T) {
	for seconds, want := range map[float64]int{300: 0, 301: 3, 86400: 120, 1e9: 43200} {
		if got := bucketFor(seconds); got != want {
			t.Errorf("%v s: %d, want %d", seconds, got, want)
		}
	}
	if got := bucketForCount(86400, 150); got != 576 {
		t.Errorf("150 parts of a day: %d", got)
	}
	if got := t0.Sub(rangeStart("-24.0000h", t0)); got != 5*time.Minute {
		t.Errorf("unreadable range: %s", got) // like Python; callers with hours pass times instead
	}
}
