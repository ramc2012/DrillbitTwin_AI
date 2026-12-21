package main

import "testing"

func TestROPConvertsFeetPerHourToMetres(t *testing.T) {
	row := map[string]any{"ROP": 10.0, "time": "2026-01-01T00:00:00Z"}
	convertRow(row)
	if row["ROP"] != 3.05 {
		t.Fatalf("ROP = %v, want 3.05", row["ROP"])
	}
}

func TestEnvelopeKeepsTheHighSample(t *testing.T) {
	rows := []map[string]any{{
		"field": "SPP", "tmin": 100.0, "vmin": 2000.0, "tmax": 110.0, "vmax": 3400.0,
	}}
	marks := envelopeMarks(rows, "SPP")
	if len(marks) != 2 || marks[1][1] != 3400.0 {
		t.Fatalf("marks = %#v", marks)
	}
}
