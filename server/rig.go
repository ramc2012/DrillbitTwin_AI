package main

import (
	"context"
	"log"

	"regexp"
	"slices"
	"sort"

	"strings"
	"sync"
	"time"

	"encoding/json"
)

// ── Which stored field shows where: the saved register map of the DAQ-10 ─────────────────────────────────────────────

var dashboardRoles = []string{"HookLoad", "WeightOnBit", "SPM1", "SPM2", "PumpStrokes1", "PumpStrokes2", "StandpipePressure", "TotalStrokes", "TotalSPM", "RPM", "Torque", "rap",
	"Pipe Torque", "LELGasSS", "LELGasBN", "H2SGasSS", "H2SGasBN", "PitVolume1", "PitVolume2", "PitVolume3", "TripTank1", "FlowRate", "FlowOutPercent", "GainLoss", "Depth", "BitDepth",
	"ROP", "RigActivity", "SLIPS_STAT", "TotalVolume", "BlockPosition"} // in the order the registers are entered

var roleByName = map[string]string{"WOH": "HookLoad", "WOB": "WeightOnBit", "PUMP1": "SPM1", "MP1_SPM": "SPM1", "PUMP2": "SPM2", "MP2_SPM": "SPM2", "STROKES1": "PumpStrokes1",
	"STROKES2": "PumpStrokes2", "STP_PRS": "StandpipePressure", "TOT_STRK": "TotalStrokes", "TOT_SPM": "TotalSPM", "RPM": "RPM", "TORQUE": "Torque", "RAP": "rap", "AIR_PRESSURE": "rap",
	"AIRPRESSURE": "rap", "RIG_AIR_PRESSURE": "rap", "TONG_TRQ": "Pipe Torque", "LEL_SS": "LELGasSS", "LEL_BN": "LELGasBN", "H2S_SS": "H2SGasSS", "H2S_BN": "H2SGasBN", "TANK_1": "PitVolume1",
	"TANK_2": "PitVolume2", "TANK_3": "PitVolume3", "TRIP_TNK": "TripTank1", "FLOW_IN": "FlowRate", "FLOW_RT": "FlowRate", "FLOW_OUT": "FlowOutPercent", "GAIN_LSS": "GainLoss",
	"TOTAL_VOL": "TotalVolume", "DEPTH": "Depth", "BITDEPTH": "BitDepth", "ROP": "ROP", "SLIPS_STAT": "SLIPS_STAT", "BH": "BlockPosition", "ACTIVITY": "RigActivity", "RIG_ACTIVITY": "RigActivity",
	"CROWNOMATIC": "Crownomatic", "FLOOROMATIC": "Flooromatic", "FLOROMATIC": "Flooromatic", "ALARAMOFFSET": "AlarmOffset", "ALARM_OFFSET": "AlarmOffset"}

var (
	notName = regexp.MustCompile(`[^A-Za-z0-9_]+`)
	notWord = regexp.MustCompile(`[^A-Za-z0-9]+`)
)

// storedName is the telemetry field a register is recorded under. For the DAQ-10 it includes the data type, because its
// map can be edited while running.
func storedName(deviceType, field, dataType string) string {
	if deviceType != "daq10" {
		return field
	}
	name := strings.Trim(notName.ReplaceAllString(strings.TrimSpace(field), "_"), "_")
	return "DAQ10_" + name + "_" + or(notWord.ReplaceAllString(strings.ToUpper(dataType), ""), "VALUE")
}

func (a *app) dashboardMapping(ctx context.Context) ([]pair, M, error) {
	regs, err := all(ctx, a.db, "SELECT r.field_name, r.address, r.device_id, r.unit, r.data_type FROM modbus_registers r WHERE r.device_id = "+
		"(SELECT id FROM modbus_devices WHERE device_type='daq10' ORDER BY id LIMIT 1) ORDER BY r.id")
	if err != nil {
		return nil, nil, err
	}
	mappings, units, used := []pair{}, M{}, map[string]bool{}
	add := func(reg M, role string) {
		source := storedName("daq10", str(reg["field_name"]), str(reg["data_type"]))
		if i := slices.IndexFunc(mappings, func(p pair) bool { return p.source == source }); i >= 0 {
			mappings[i].target = role
		} else {
			mappings = append(mappings, pair{source, role})
		}
		used[role] = true
		units[role+"_LABEL"], units[role+"_ADDR"], units[role+"_DEV"] = reg["field_name"], reg["address"], reg["device_id"]
		if str(reg["unit"]) != "" {
			units[role+"_UNIT"] = reg["unit"]
		}
	}
	unnamed := map[int]bool{}
	for i, reg := range regs {
		name := strings.ReplaceAll(strings.ToUpper(strings.TrimSpace(str(reg["field_name"]))), " ", "_")
		has := func(s string) bool { return strings.Contains(name, s) }
		switch {
		case has("AIR") && (has("PRESS") || has("PRS")):
			if has("SET") || has("POINT") || has("SP") {
				add(reg, "AirPressureSetPoint")
			} else {
				add(reg, "rap")
			}
		case roleByName[name] != "":
			add(reg, roleByName[name])
		default:
			unnamed[i] = true
		}
	}
	for i, reg := range regs {
		if unnamed[i] && i < len(dashboardRoles) && !used[dashboardRoles[i]] {
			add(reg, dashboardRoles[i])
		}
	}
	return mappings, units, nil
}

func fill(row M, mappings []pair) {
	for _, m := range mappings {
		if v := row[m.source]; v != nil {
			row[m.target] = v
		}
	}
}

// ── EDR names ────────────────────────────────────────────────────────────────────────────────────────────────────────

var edrNames = map[string]string{"drilling.wob": "WeightOnBit", "drilling.rop": "ROP", "drilling.rpm": "RPM", "drilling.torque": "Torque", "drilling.tong_torque": "Pipe Torque",
	"drawworks.hook_load": "HookLoad", "drawworks.block_position": "BlockPosition", "htd.rpm": "RPM", "htd.torque": "Torque", "mudpump.pressure": "StandpipePressure", "mudpump.spm": "TotalSPM",
	"mudpump.total_spm": "TotalSPM", "mudpump.pump_1_spm": "SPM1", "mudpump.pump_2_spm": "SPM2", "mudpump.flow_in": "FlowRate", "mudpump.flow_out_percentage": "FlowOutPercent",
	"drilling.hole_depth": "Depth", "drilling.bit_depth": "BitDepth", "WOB": "WeightOnBit", "WOH": "HookLoad", "PUMP1": "SPM1", "MP1_SPM": "SPM1", "PUMP2": "SPM2", "MP2_SPM": "SPM2",
	"STROKES1": "PumpStrokes1", "STROKES2": "PumpStrokes2", "STP_PRS": "StandpipePressure", "TOT_STRK": "TotalStrokes", "TOT_SPM": "TotalSPM", "RPM": "RPM", "TORQUE": "Torque",
	"TONG_TRQ": "Pipe Torque", "ROP": "ROP", "Depth": "Depth", "BitDepth": "BitDepth", "BH": "BlockPosition", "FLOW_IN": "FlowRate", "FLOW_RT": "FlowRate", "FLOW_OUT": "FlowOutPercent",
	"TANK_1": "PitVolume1", "TANK_2": "PitVolume2", "TANK_3": "PitVolume3", "TRIP_TNK": "TripTank1", "TOTAL_VOL": "TotalVolume", "GAIN_LSS": "GainLoss", "RAP": "rap", "AIR_PRESSURE": "rap",
	"activity": "RigActivity", "SLIPS_STAT": "SLIPS_STAT"}

var edrFields = map[string][]string{"drilling.hole_depth": {"Depth"}, "drilling.bit_depth": {"BitDepth"}, "acs.block_position": {"BH", "BlockPosition"}, "drawworks.block_position": {"BH", "BlockPosition"}}

var safeMetric = regexp.MustCompile(`^[A-Za-z0-9_ ./%()#+:\-]+$`)

func metricList(text string) ([]string, error) {
	if len(text) > 4000 {
		return nil, invalid("string_too_long", "String should have at most 4000 characters", "query", "metrics")
	}
	out := []string{}
	for _, m := range strings.Split(text, ",") {
		if m = strings.TrimSpace(m); m != "" && safeMetric.MatchString(m) && !slices.Contains(out, m) {
			out = append(out, m)
		}
	}
	return out, nil
}

// storedFields adds every stored name that can supply the requested metrics.
func storedFields(metrics []string, mappings []pair) []string {
	if len(metrics) == 0 {
		return nil
	}
	set := map[string]bool{}
	for _, m := range metrics {
		set[m] = true
		for _, f := range edrFields[m] {
			set[f] = true
		}
		if role := edrNames[m]; role != "" {
			set[role] = true
		}
	}
	for _, m := range mappings {
		if set[m.target] {
			set[m.source] = true
		}
	}
	out := make([]string, 0, len(set))
	for f := range set {
		out = append(out, f)
	}
	sort.Strings(out)
	return out
}

func finishRows(rows []M, mappings []pair) {
	for _, row := range rows {
		fill(row, mappings)
		for name, role := range edrNames {
			if row[name] == nil && row[role] != nil {
				row[name] = row[role]
			}
		}
		convert(row)
	}
}

// history answers both history endpoints.
func (a *app) history(r *request, start, stop time.Time) (any, error) {
	metrics, err := metricList(r.text("metrics", ""))
	if err != nil {
		return nil, err
	}
	mappings, _, err := a.dashboardMapping(r.Context())
	if err != nil {
		return nil, err
	}
	points, err := r.number("points", 0)
	if err != nil {
		return nil, err
	}
	w := window{measurement: "modbus", start: start, stop: stop, fields: storedFields(metrics, mappings), points: max(0, min(int(points), maxHistoryPoints))}
	var rows []M
	if r.text("envelope", "0") != "0" && w.points > 0 {
		if bucket := bucketForCount(w.seconds(), max(1, w.points/2)); bucket > 0 {
			env, err := a.store.envelope(r.Context(), w, bucket)
			if err != nil {
				return nil, err
			}
			rows = envelopeRows(env, bucket)
		}
	}
	if rows == nil {
		if rows, err = a.store.rows(r.Context(), w); err != nil {
			return nil, err
		}
		rows = sameMoment(rows)
	}
	finishRows(rows, mappings)
	if len(w.fields) > 0 {
		keep := map[string]bool{"time": true, "timestamp": true, "_time": true, "_quality": true, "_normalized_contract": true, "_interval_ms": true}
		for _, f := range w.fields { // includes every requested metric
			keep[f] = true
		}
		for _, row := range rows {
			for name := range row {
				if !keep[name] {
					delete(row, name)
				}
			}
		}
	}
	return rows, nil
}

// sameMoment joins samples that several devices recorded at the same instant. The rows are in time order.
func sameMoment(rows []M) []M {
	out := rows[:0]
	for _, row := range rows {
		if n := len(out); n > 0 && out[n-1]["time"] == row["time"] {
			for k, v := range row {
				out[n-1][k] = v
			}
			continue
		}
		out = append(out, row)
	}
	return out
}

func (a *app) series(r *request) (any, error) {
	metrics, err := metricList(r.text("metrics", ""))
	if err != nil {
		return nil, err
	}
	if len(metrics) == 0 {
		return M{"error": "metrics is required"}, nil
	}
	mappings, units, err := a.dashboardMapping(r.Context())
	if err != nil {
		return nil, err
	}
	points, err := r.number("points", 600)
	if err != nil {
		return nil, err
	}
	w := window{measurement: "modbus", stop: now(), fields: storedFields(metrics, mappings)}
	w.start = rangeStart(r.text("range", "-1h"), w.stop)
	if from, to := r.text("start", ""), r.text("stop", ""); from != "" && to != "" {
		if w.start, w.stop, err = r.period(from, to); err != nil {
			return nil, err
		}
	}
	if !w.stop.After(w.start) {
		return M{"error": "start must be before stop"}, nil
	}
	want := or(max(0, min(int(points), maxHistoryPoints)), 600)
	bucket := bucketForCount(w.seconds(), max(1, want/2))
	series := M{}
	t0, t1 := float64(w.start.UnixMicro())/1e6, float64(w.stop.UnixMicro())/1e6
	var env map[string][]extremes
	var rows []M
	if bucket == 0 {
		if rows, err = a.store.rows(r.Context(), w); err != nil {
			return nil, err
		}
		finishRows(rows, mappings)
	} else if env, err = a.store.envelope(r.Context(), w, bucket); err != nil {
		return nil, err
	}
	for _, metric := range metrics {
		pts := [][2]any{}
		if bucket == 0 {
			for _, row := range rows {
				if v, ok := float(row[metric]); ok {
					if t, err := parseTime(str(row["time"])); err == nil {
						pts = append(pts, [2]any{t.UnixMilli(), v})
					}
				}
			}
		} else {
			for _, m := range marks(env[metric]) {
				row := []M{{"time": iso(at(m.t)), metric: m.v}}
				finishRows(row, mappings)
				if v, ok := float(row[0][metric]); ok {
					pts = append(pts, [2]any{int64(m.t * 1000), v})
				}
			}
		}
		series[metric] = M{"points": pts, "samples": len(pts), "reduced": bucket > 0, "gaps": gaps(env[metric], t0, t1, bucket), "unit": units[metric+"_UNIT"]}
	}
	return M{"start": t0, "stop": t1, "bucket_s": bucket, "max_points": want, "server_time": float64(time.Now().UnixMicro()) / 1e6, "series": series}, nil
}

func (r *request) period(from, to string) (time.Time, time.Time, error) {
	start, err := parseTime(from)
	stop, err2 := parseTime(to)
	if err != nil || err2 != nil {
		return start, stop, fail(422, "Give the start and stop as times with a time zone")
	}
	return start, stop, nil
}

// ── The newest readings, and the live feed ───────────────────────────────────────────────────────────────────────────

func (a *app) current(ctx context.Context) (M, error) {
	row, err := a.store.latestRow(ctx, "modbus", "")
	if err != nil {
		return nil, err
	}
	mappings, units, err := a.dashboardMapping(ctx)
	if err != nil {
		return nil, err
	}
	fill(row, mappings)
	for k, v := range units {
		row[k] = v
	}
	applyMapping(row, mappings)
	return row, nil
}

type latestCache struct {
	mu   sync.Mutex
	at   time.Time
	body json.RawMessage
}

func (a *app) latestReadings(r *request) (any, error) {
	c := &a.latest
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.body != nil && time.Since(c.at) < 800*time.Millisecond { // all screens asking within the same second share one read
		return c.body, nil
	}
	row, err := a.current(r.Context())
	if err != nil {
		return nil, err
	}
	convert(row)
	if plant, err := a.plantLatest(r.Context()); err != nil {
		row["_power_plant_error"] = "The generators could not be read"
		log.Printf("generators: %v", err)
	} else {
		for slot, v := range plant {
			row[slot] = v
		}
	}
	body, err := toJSON(clean(row))
	if err != nil {
		return nil, err
	}
	c.at, c.body = time.Now(), body
	return c.body, nil
}

// broadcast sends every screen the readings once a second. A failure is logged once and the next second tries again.
func (a *app) broadcast(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	last := ""
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		upload := a.uplink != nil && a.uplink.wanted()
		if a.live.hub.screens() == 0 && !upload {
			continue
		}
		work, done := context.WithTimeout(ctx, 5*time.Second)
		row, err := a.current(work)
		var well M
		if err == nil && upload {
			well, err = a.activeWell(work)
		}
		done()
		if err != nil {
			if err.Error() != last && ctx.Err() == nil {
				log.Printf("live readings: %v", err)
				last = err.Error()
			}
			continue
		}
		last = ""
		if v := row["PUMPPRESSURE"]; v != nil {
			row["StandpipePressure"] = v
		}
		convert(row)
		row["_type"] = "realtime_data"
		if upload && len(qualities(row)) > 0 {
			a.uplink.add(row, well, time.Now())
		}
		row["_broadcast_time"] = localStamp()
		if text, err := toJSON(clean(row)); err == nil {
			a.live.hub.publish(text)
		}
	}
}

func (a *app) rig() {
	a.handle("GET /rig/latest", anyUser, a.latestReadings)
	a.handle("GET /rig/field-registry", anyUser, func(*request) (any, error) {
		fields := map[string]*fieldSpec{}
		for _, f := range registry {
			fields[f.Name] = f
		}
		return M{"version": contractVersion, "fields": fields}, nil
	})
	a.handle("GET /rig/history", anyUser, func(r *request) (any, error) {
		stop := now()
		return a.history(r, rangeStart(r.text("range", "-5m"), stop), stop)
	})
	a.handle("GET /rig/history-range", anyUser, func(r *request) (any, error) {
		from, to := r.text("start", ""), r.text("stop", "")
		if from == "" || to == "" {
			return []M{}, nil
		}
		start, stop, err := r.period(from, to)
		if err != nil {
			return nil, err
		}
		return a.history(r, start, stop)
	})
	a.handle("GET /rig/series", anyUser, a.series)
	a.handle("GET /rig/sensors", anyUser, func(r *request) (any, error) { return a.store.latestRow(r.Context(), "modbus", "") })
	a.handle("GET /ws/stats", anyUser, func(*request) (any, error) { return a.live.hub.stats(), nil })
	a.handle("GET /export/csv", anyUser, func(r *request) (any, error) { return a.exportReadings(r, false) })
	a.handle("GET /export/excel", anyUser, func(r *request) (any, error) { return a.exportReadings(r, true) })
}

// exportReadings writes both recorded sources as a table in time order: time first, then the asked fields in the asked
// order, or every field by name.
func (a *app) exportReadings(r *request, excel bool) (any, error) {
	from, to := r.text("start_date", ""), r.text("end_date", "")
	if from == "" || to == "" {
		return nil, invalid("missing", "Field required", "query", "start_date")
	}
	start, stop, err := r.period(from, to)
	if err != nil {
		return nil, err
	}
	lines, names, drilling := []M{}, map[string]bool{}, map[string]M{}
	for _, measurement := range []string{"realtime_drilling", "modbus"} {
		rows, err := a.store.rows(r.Context(), window{measurement: measurement, start: start, stop: stop})
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			convert(row)
			if v := row["BH"]; v != nil {
				row["BLOCK_HEIGHT"], row["BLOCK_POS"], row["BlockPosition"] = v, v, v
			}
			line := M{"Time": row["time"]}
			for name, v := range row {
				if name != "time" && !strings.HasPrefix(name, "_") {
					line[name], names[name] = v, true
				}
			}
			at := str(row["time"])
			if measurement == "realtime_drilling" {
				drilling[at] = line
				lines = append(lines, line)
			} else if first := drilling[at]; first != nil { // the same instant in both sources is one line
				for name, v := range line {
					first[name] = v
				}
				delete(drilling, at)
			} else {
				lines = append(lines, line) // one line per sample: generators use the same names, so nothing is merged
			}
		}
	}
	if len(lines) == 0 {
		return nil, fail(404, "No data found for this period")
	}
	sort.SliceStable(lines, func(i, j int) bool { return str(lines[i]["Time"]) < str(lines[j]["Time"]) })
	columns := []string{}
	if asked := r.text("fields", ""); asked != "" {
		for _, f := range strings.Split(asked, ",") {
			if f = strings.TrimSpace(f); names[f] {
				columns = append(columns, f)
			}
		}
	} else {
		for name := range names {
			columns = append(columns, name)
		}
		sort.Strings(columns)
	}
	head := []any{"Time"}
	for _, c := range columns {
		head = append(head, c)
	}
	table := make([][]any, len(lines))
	for i, line := range lines {
		table[i] = []any{line["Time"]}
		for _, c := range columns {
			table[i] = append(table[i], line[c])
		}
	}
	name := "rig_export_" + time.Now().Format("20060102_150405")
	if excel {
		return file{xlsxType, name + ".xlsx", workbook(head, table)}, nil
	}
	return file{"text/csv", name + ".csv", csvBytes(head, table)}, nil
}
