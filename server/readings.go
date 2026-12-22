package main

import (
	"context"
	"encoding/json"
	"math"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"time"
)

// ── The recorded readings, by what they mean, for the drilling calculations ──────────────────────────────────────────

type measure struct {
	key   string
	names []string // stored names, best first
	code  bool     // an on/off or activity code: the last value counts, never an average
}

var signals = []measure{
	{"depth", []string{"Depth", "DEPTH"}, false}, {"bit_depth", []string{"BitDepth", "BITDEPTH", "BIT DEPTH"}, false}, {"rop", []string{"ROP"}, false},
	{"wob", []string{"WOB", "WeightOnBit"}, false}, {"rpm", []string{"RPM", "TopDriveRPM", "RotaryRPM"}, false}, {"torque", []string{"Torque", "TORQUE", "ROTARY TORQUE"}, false},
	{"hookload", []string{"HookLoad", "WOH", "WOHLoad"}, false}, {"block", []string{"BlockPosition", "BH", "BLOCK_HEIGHT", "BlockHeight"}, false},
	{"spp", []string{"StandpipePressure", "STP_PRS", "PUMPPRESSURE", "PUMP_PRESSURE"}, false}, {"flow_in", []string{"FlowRate", "FLOW_IN", "FLOW_RT"}, false},
	{"flow_out_pct", []string{"FlowOutPercent", "FLOW_OUT"}, false}, {"spm1", []string{"SPM1", "PUMP1", "MP1_SPM"}, false}, {"spm2", []string{"SPM2", "PUMP2", "MP2_SPM"}, false},
	{"spm", []string{"TotalSPM", "TOT_SPM", "SPM"}, false}, {"total_vol", []string{"TotalVolume", "TOTAL_VOL"}, false}, {"gain_loss", []string{"GainLoss", "GAIN_LSS"}, false},
	{"tank1", []string{"PitVolume1", "TANK_1"}, false}, {"tank2", []string{"PitVolume2", "TANK_2"}, false}, {"tank3", []string{"PitVolume3", "TANK_3"}, false},
	{"trip_tank", []string{"TripTank1", "TRIP_TNK", "TRIP_TANK"}, false}, {"activity", []string{"RigActivity", "activity", "RIG_ACTIVITY", "OperationMode", "OP_MODE"}, true},
	{"slips", []string{"SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus"}, true},
}

// The flow transmitter reports L/min (confirmed by the rig, 7 Dec 2026); the calculations use gpm.
const gpmPerLpm = 1.0 / 3.785411784

const readingsGrid = 15.0 // seconds; windows are read on this grid, as the backend does

// readingTable is the readings as columns, the form the calculation process takes.
type readingTable struct {
	Rows, Counts M
	SampleS      any // seconds between samples, or nil
	Configured   []string
	Sources      M
	size         int
}

func noReadings() *readingTable {
	return &readingTable{Rows: M{"t": []float64{}}, Configured: []string{}, Sources: M{}}
}

// signalFields lists the stored names behind every signal, with those of the saved register map.
func signalFields(mappings []pair) map[string][]string {
	out := map[string][]string{}
	for _, s := range signals {
		fields := map[string]bool{}
		for _, n := range s.names {
			fields[n] = true
		}
		for _, m := range mappings {
			if slices.Contains(s.names, m.target) || slices.Contains(s.names, m.source) {
				fields[m.source], fields[m.target] = true, true
			}
		}
		out[s.key] = sortedNames(fields)
	}
	return out
}

func sortedNames(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for n := range set {
		out = append(out, n)
	}
	sort.Strings(out)
	return out
}

func analysisBucket(seconds float64) int {
	switch {
	case seconds <= 2*3600:
		return 0
	case seconds <= 26*3600:
		return 5
	case seconds <= 8*86400:
		return 30
	}
	return 120
}

type sampleRow struct {
	raw    M
	n      int
	counts map[string]int
}

var numericText = regexp.MustCompile(`^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$`)

func recordedNumber(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, true
	case string:
		if numericText.MatchString(x) {
			f, err := strconv.ParseFloat(x, 64)
			return f, err == nil
		}
	}
	return 0, false
}

func (a *app) recorded(ctx context.Context, from, to float64, fields []string, bucket int) (map[float64]*sampleRow, error) {
	w := window{measurement: "modbus", start: at(from), stop: at(to), fields: fields, having: fields}
	found := map[float64]*sampleRow{}
	row := func(t float64) *sampleRow {
		r := found[t]
		if r == nil {
			r = &sampleRow{raw: M{}, counts: map[string]int{}}
			found[t] = r
		}
		return r
	}
	if bucket > 0 {
		return found, a.engine.history(ctx, a.db, w, bucket, "counted", func(epoch int64, name string, n []float64) {
			r := row(float64(epoch))
			if name == "" {
				r.n = int(n[1])
				return
			}
			r.raw[name], r.counts[name] = n[0], int(n[1])
		})
	}
	rows, err := a.db.Query(ctx, "SELECT time, fields::text FROM telemetry.modbus WHERE time >= $1 AND time <= $2 AND fields ?| $3 ORDER BY time", w.start, w.stop, fields)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	wanted := map[string]bool{}
	for _, f := range fields {
		wanted[f] = true
	}
	for rows.Next() {
		var when time.Time
		var text []byte
		if err := rows.Scan(&when, &text); err != nil {
			return nil, err
		}
		all := M{}
		if json.Unmarshal(text, &all) != nil {
			continue
		}
		r := row(float64(when.UnixMicro()) / 1e6)
		r.n++
		for name, v := range all {
			if f, ok := recordedNumber(v); ok && wanted[name] {
				r.raw[name] = f
				r.counts[name]++
			}
		}
	}
	return found, rows.Err()
}

// readings reads [from, to] with `pad` seconds before it, at the resolution of the window itself.
func (a *app) readings(ctx context.Context, from, to, pad float64, bucket int, well wellDates) (*readingTable, error) {
	lo, hi := from-pad, to
	if well.start != nil { // recorded data has no well name, so what was recorded outside the well's dates is not its data
		lo = max(lo, *well.start)
	}
	if well.end != nil {
		hi = min(hi, *well.end)
	}
	if hi <= max(from, or(value(well.start), from)) {
		return noReadings(), nil
	}
	mappings, _, err := a.dashboardMapping(ctx)
	if err != nil {
		return noReadings(), err
	}
	return a.readingsOf(ctx, lo, hi, bucket, mappings, signalFields(mappings))
}

func (a *app) readingsOf(ctx context.Context, lo, hi float64, bucket int, mappings []pair, fieldsBy map[string][]string) (*readingTable, error) {
	every := map[string]bool{}
	for _, names := range fieldsBy {
		for _, n := range names {
			every[n] = true
		}
	}
	found, err := a.recorded(ctx, math.Floor(lo/readingsGrid)*readingsGrid, min(math.Ceil(hi/readingsGrid)*readingsGrid, epoch(time.Now())), sortedNames(every), bucket)
	if err != nil {
		return noReadings(), err
	}
	times := make([]float64, 0, len(found))
	for t := range found {
		times = append(times, t)
	}
	sort.Float64s(times)
	out := noReadings()
	if bucket > 0 {
		out.SampleS = float64(bucket)
	} else if step := medianStep(times); step > 0 {
		out.SampleS = step
	}
	times = slices.DeleteFunc(times, func(t float64) bool { return t < lo || t > hi })
	out.size = len(times)
	values, counts := map[string][]*float64{}, map[string][]int{"_n": make([]int, len(times)), "_dup": make([]int, len(times))}
	for _, s := range signals {
		values[s.key], counts[s.key] = make([]*float64, len(times)), make([]int, len(times))
	}
	for i, t := range times {
		r := found[t]
		fill(r.raw, mappings)
		convert(r.raw)
		counts["_n"][i] = r.n
		if bucket == 0 && r.n > 1 {
			counts["_dup"][i] = r.n - 1
		}
		for _, s := range signals {
			for _, list := range [][]string{s.names, fieldsBy[s.key]} {
				for _, n := range list {
					if f, ok := float(r.raw[n]); ok && values[s.key][i] == nil {
						values[s.key][i] = &f
					}
				}
			}
			for _, n := range fieldsBy[s.key] {
				counts[s.key][i] = max(counts[s.key][i], r.counts[n])
			}
		}
		if one, two := values["spm1"][i], values["spm2"][i]; values["spm"][i] == nil && one != nil && two != nil {
			both := *one + *two
			values["spm"][i] = &both
		}
		if flow := values["flow_in"][i]; flow != nil {
			*flow *= gpmPerLpm
		}
	}
	out.Rows["t"], out.Counts = times, M{}
	for key, v := range values {
		out.Rows[key] = v
	}
	for key, v := range counts {
		out.Counts[key] = v
	}
	known := map[string]bool{}
	for _, m := range mappings {
		known[m.source], known[m.target] = true, true
	}
	for _, s := range signals {
		used := []string{}
		for _, n := range fieldsBy[s.key] {
			if known[n] {
				used = append(used, n)
			}
		}
		out.Sources[s.key] = used
		if len(used) > 0 {
			out.Configured = append(out.Configured, s.key)
		}
	}
	return out, nil
}

func medianStep(times []float64) float64 {
	steps := []float64{}
	for i := 1; i < len(times); i++ {
		steps = append(steps, times[i]-times[i-1])
	}
	if len(steps) == 0 {
		return 0
	}
	sort.Float64s(steps)
	mid := len(steps) / 2
	if len(steps)%2 == 1 {
		return steps[mid]
	}
	return (steps[mid-1] + steps[mid]) / 2
}

func epoch(t time.Time) float64 { return float64(t.UnixMicro()) / 1e6 }

// lastReading is when any drilling signal was last recorded in the 30 days before `before`; nil when there is none.
func (a *app) lastReading(ctx context.Context, before float64) any {
	mappings, _, err := a.dashboardMapping(ctx)
	if err != nil {
		return nil
	}
	every := map[string]bool{}
	for _, names := range signalFields(mappings) {
		for _, n := range names {
			every[n] = true
		}
	}
	row, err := one(ctx, a.db, "SELECT time FROM telemetry.modbus WHERE time < $1 AND time >= $2 AND fields ?| $3 ORDER BY time DESC LIMIT 1", at(before), at(before-30*86400), sortedNames(every))
	if err != nil || row == nil {
		return nil
	}
	return epoch(row["time"].(time.Time))
}
