package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	_ "time/tzdata" // the rig's time zone on Windows, which has no zone files

	"github.com/jackc/pgx/v5"
)

// Power packs (CAT EMCP 4.4), read only. Each is read by device name, because all four publish the same field names; at
// any instant each is in exactly one state; time nobody observed counts as unknown, never as running or stopped; no
// operating limit is applied that nobody entered; and no fuel figure is given without a verified fuel channel.

const (
	runningLoaded   = "running_loaded"
	runningLowLoad  = "running_low_load"
	runningUnloaded = "running_unloaded"
	stopped         = "stopped"
	unknown         = "unknown"

	pollSeconds       = 5.0
	missedPolls       = 4 // four missed polls mean the controller does not answer
	minFreshSeconds   = 15.0
	maxCreditedGap    = 60.0           // seconds; a longer gap between samples is credited to unknown
	plantSampleEvery  = 5.0            // seconds
	counterSpan       = 4211081216.0   // kWh: top of the range Cat documents (LEBE0010 Appendix A, register 144)
	rigZone           = "Asia/Kolkata" // a day, shift, week and month are counted on the rig's clock
	stateConfigKey    = "power_plant_state_config"
	oldLowLoadKey     = "power_plant_low_load_pct"
	fuelPreferenceKey = "power_plant_fuel_channels"
)

var (
	plantStates = []string{runningLoaded, runningLowLoad, runningUnloaded, stopped, unknown}
	stateLabels = map[string]string{runningLoaded: "Running - on load", runningLowLoad: "Running - low load", runningUnloaded: "Running - no load", stopped: "Stopped", unknown: "No data"}
	slots       = []string{"gs1", "gs2", "gs3", "gs4"}
	rigClock    = func() *time.Location {
		zone, err := time.LoadLocation(rigZone)
		if err != nil {
			panic(err)
		}
		return zone
	}()
	// Controller channel, then the name the generator pages read. Nothing is renamed in the database.
	channels = []pair{{"active_power_kw", "active_power_in_use"}, {"reactive_power_kvar", "react_power_in_use"}, {"apparent_power_kva", "total_apparant_power"},
		{"generator_frequency_hz", "frequency"}, {"generator_voltage_v", "voltage"}, {"voltage_ry_v", "voltage_l1_l2"}, {"voltage_yb_v", "voltage_l2_l3"}, {"voltage_br_v", "voltage_l3_l1"},
		{"current_r_a", "current_l1"}, {"current_y_a", "current_l2"}, {"current_b_a", "current_l3"}, {"generator_current_a", "generator_current"}, {"power_factor", "power_factor"},
		{"generator_load_pct", "load_percent"}, {"engine_rpm", "speed"}, {"engine_coolant_temp_c", "coolant_temp"}, {"engine_oil_temp_c", "oil_temp"},
		{"engine_oil_pressure_kpa", "oil_pressure_kpa"}, {"battery_voltage_v", "battery_voltage"}, {"fuel_level_pct", "fuel_level"}, {"engine_hours", "run_hours"},
		{"energy_exported_kwh", "tot_power_exported"}}
	loadBands = [][2]float64{{0, 5}, {5, 10}, {10, 20}, {20, 30}, {30, 40}, {40, 50}, {50, 60}, {60, 70}, {70, 80}, {80, 90}, {90, 101}}
)

func isRunning(state string) bool { return strings.HasPrefix(state, "running_") }

// plantConfig holds the bands in percent of load as the controller reports it, and the rig's shift.
type plantConfig struct {
	NoLoad     float64 `json:"no_load_below_pct"`
	LowLoad    float64 `json:"low_load_below_pct"`
	Hysteresis float64 `json:"hysteresis_pct"`
	Confirm    float64 `json:"confirm_seconds"`
	ShiftHours float64 `json:"shift_hours"`
	ShiftStart float64 `json:"shift_start_hour"`
	Slots      M       `json:"slots"`
}

func plantDefaults() plantConfig { return plantConfig{5, 30, 2, 15, 12, 6, M{}} }

// loose reads a number that may have been stored as text.
func loose(v any) (float64, bool) {
	if s, ok := v.(string); ok {
		f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
		return f, err == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
	}
	return number(v)
}

func (a *app) plantConfig(ctx context.Context, db querier) (plantConfig, error) {
	cfg := plantDefaults()
	stored, err := preference(ctx, db, stateConfigKey)
	if err != nil {
		return cfg, err
	}
	own, _ := stored.(M)
	for name, target := range map[string]*float64{"no_load_below_pct": &cfg.NoLoad, "low_load_below_pct": &cfg.LowLoad, "hysteresis_pct": &cfg.Hysteresis, "confirm_seconds": &cfg.Confirm,
		"shift_hours": &cfg.ShiftHours, "shift_start_hour": &cfg.ShiftStart} {
		if f, ok := loose(own[name]); ok {
			*target = f
		}
	}
	if s, ok := own["slots"].(M); ok {
		cfg.Slots = s
	}
	if _, set := own["low_load_below_pct"]; !set {
		old, err := preference(ctx, db, oldLowLoadKey)
		if err != nil {
			return cfg, err
		}
		if f, ok := loose(old); ok {
			cfg.LowLoad = f
		}
	}
	cfg.NoLoad = min(cfg.NoLoad, cfg.LowLoad)
	return cfg, nil
}

type generator struct {
	row       M
	name      string
	slot      string
	registers []M
}

func (a *app) generators(ctx context.Context, db querier) (map[string]*generator, error) {
	rows, err := all(ctx, db, "SELECT * FROM modbus_devices WHERE device_type='catpowerpack' AND generator_slot = ANY($1) ORDER BY id", slots)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	out := map[string]*generator{}
	for _, row := range rows {
		g := &generator{row: row, name: str(row["name"]), slot: str(row["generator_slot"])}
		if g.registers, err = all(ctx, db, "SELECT * FROM modbus_registers WHERE device_id=$1 ORDER BY id", row["id"]); err != nil {
			return nil, err
		}
		out[g.slot] = g
	}
	return out, nil
}

// freshFor is how long a reading stays usable. It is about the data link, not about the machine.
func (g *generator) freshFor() float64 {
	text, every := strings.ToLower(strings.TrimSpace(str(g.row["poll_interval"]))), pollSeconds
	if n, ok := loose(strings.TrimSuffix(text, "ms")); ok && strings.HasSuffix(text, "ms") && n != 0 {
		every = n / 1000
	} else if n, ok := loose(strings.TrimSuffix(text, "s")); ok && strings.HasSuffix(text, "s") && n != 0 {
		every = n
	}
	return max(minFreshSeconds, every*missedPolls)
}

// read returns the pack's readings under the page names. A reading that has aged out is absent, not its last number.
func (a *app) readGenerator(ctx context.Context, g *generator) (M, error) {
	per, err := a.store.newestReadings(ctx, "modbus", g.name)
	if err != nil {
		return nil, err
	}
	fresh, at, latest, values := g.freshFor(), now(), time.Time{}, M{}
	for _, c := range channels {
		r, there := per[c.source]
		if !there {
			continue
		}
		if r.at.After(latest) {
			latest = r.at
		}
		if v, ok := number(r.value); ok && at.Sub(r.at).Seconds() <= fresh {
			values[c.target] = v
		}
	}
	connected := len(values) > 0
	if r, ok1 := float(values["current_l1"]); ok1 {
		y, ok2 := float(values["current_l2"])
		b, ok3 := float(values["current_l3"])
		if ok2 && ok3 {
			values["average_current"] = (r + y + b) / 3
		}
	}
	for _, name := range []string{"speed", "active_power_in_use"} { // "online" only where something shows it
		if v, ok := float(values[name]); ok {
			values["online"] = 0
			if v > 0 {
				values["online"] = 1
			}
			break
		}
	}
	values["_device_name"], values["_slot"], values["_connected"], values["_stale_window_s"], values["_sampled_at"] = g.name, g.slot, connected, fresh, nil
	if !latest.IsZero() {
		values["_sampled_at"] = iso(latest)
	}
	// Scales for bars and dials, only from limits an engineer entered.
	scales := M{}
	for _, reg := range g.registers {
		for _, c := range channels {
			if high, ok := float(reg["max_value"]); ok && c.source == reg["field_name"] {
				low, _ := float(reg["min_value"])
				scales[c.target] = M{"min": low, "max": high}
			}
		}
	}
	if len(scales) > 0 {
		values["display_ranges"] = scales
	}
	return values, nil
}

func (g *generator) fuel(verified any) M {
	find := func(names ...string) string {
		for _, n := range names {
			for _, reg := range g.registers {
				if reg["field_name"] == n {
					return n
				}
			}
		}
		return ""
	}
	rate, total := find("fuel_rate_lph", "fuel_rate", "InstFuelCons"), find("fuel_used_l", "total_fuel_consumption", "TotalFuelCons")
	if rate == "" && total == "" {
		return M{"available": false, "reason": "No fuel rate or fuel totaliser channel is configured on this controller. The CAT EMCP 4.4 register set in use reports fuel level only, which cannot give consumption or efficiency."}
	}
	ok := false
	if v, _ := verified.(M); v != nil {
		ok = truthy(v[g.slot])
	}
	if !ok {
		return M{"available": false, "reason": fmt.Sprintf("A fuel channel is configured (%s) but has not been verified against a measured fill or flow meter.", or(rate, total))}
	}
	none := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	return M{"available": true, "rate_channel": none(rate), "total_channel": none(total)}
}

func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case []any:
		return len(x) > 0
	case M:
		return len(x) > 0
	}
	f, _ := float(v)
	return f != 0
}

type verdict struct {
	state, why string
	load       any
}

// classify says which state the pack is in, before confirmation. Missing data is decided first, so a controller that has
// stopped answering is never reported as stopped. Hysteresis widens the band the pack is already in.
func (cfg plantConfig) classify(values M, current, slot string) verdict {
	if values["_connected"] != true {
		return verdict{unknown, "no fresh data from the controller", nil}
	}
	speed, hasSpeed := float(values["speed"])
	power, hasPower := float(values["active_power_in_use"])
	switch {
	case !hasSpeed && !hasPower:
		return verdict{unknown, "neither engine speed nor active power is being reported", nil}
	case !(hasSpeed && speed > 0 || hasPower && power > 0):
		if !hasSpeed {
			return verdict{unknown, "engine speed is not reported and active power is zero", nil}
		}
		return verdict{stopped, "engine speed is zero", 0.0}
	}
	load, known := float(values["load_percent"])
	if own, _ := cfg.Slots[slot].(M); !known && own != nil {
		if rated, ok := loose(own["rated_power_kw"]); ok && rated > 0 && hasPower {
			load, known = power/rated*100, true
		}
	}
	if !known {
		if hasPower && power <= 0 {
			return verdict{runningUnloaded, "engine running, active power zero", nil}
		}
		return verdict{unknown, "engine running but load percentage is not reported and no rating is configured", nil}
	}
	margin := max(0, cfg.Hysteresis)
	none, low := cfg.NoLoad, cfg.LowLoad
	switch current {
	case runningUnloaded:
		none += margin
	case runningLowLoad:
		none, low = none-margin, low+margin
	case runningLoaded:
		low -= margin
	}
	switch {
	case load < none:
		return verdict{runningUnloaded, fmt.Sprintf("engine running, load %.1f%% is below the no-load threshold of %.1f%%", load, cfg.NoLoad), load}
	case load < low:
		return verdict{runningLowLoad, fmt.Sprintf("engine running, load %.1f%% is between %.1f%% and %.1f%%", load, cfg.NoLoad, cfg.LowLoad), load}
	}
	why := fmt.Sprintf("engine running, load %.1f%% at or above %.1f%%", load, cfg.LowLoad)
	if hasPower {
		why += fmt.Sprintf(", active power %.1f kW", power)
	}
	return verdict{runningLoaded, why, load}
}

// ── The ledger of state time and energy ─────────────────────────────────────────────────────────────────────────────

type runTotals struct {
	slot                            string
	seconds                         map[string]float64
	energy, counterEnergy           float64
	lastCounter                     *float64
	resets, rollovers, starts       int
	pending, lastState              string
	pendingSince, lastAt, updatedAt time.Time
	lastPower                       float64
}

type runSpan struct {
	id              int // 0 until stored
	state           string
	from, to        time.Time // to is zero while the span is open
	seconds, energy float64
	samples         int
}

func moment(v any) time.Time {
	if t, ok := v.(naive); ok {
		return t.UTC()
	}
	return time.Time{}
}

func stamp(t time.Time) any {
	if t.IsZero() {
		return nil
	}
	return t.UTC()
}

func text(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func plantTotals(ctx context.Context, db querier, slot string) (*runTotals, error) {
	row, err := one(ctx, db, "SELECT * FROM generator_runtime_totals WHERE slot=$1", slot)
	if err != nil {
		return nil, err
	}
	t := &runTotals{slot: slot, seconds: map[string]float64{}}
	for _, s := range plantStates {
		t.seconds[s], _ = float(row[s+"_s"])
	}
	t.energy, _ = float(row["energy_kwh"])
	t.counterEnergy, _ = float(row["counter_energy_kwh"])
	if c, ok := float(row["last_energy_counter"]); ok {
		t.lastCounter = &c
	}
	t.resets, _ = row["counter_resets"].(int)
	t.rollovers, _ = row["counter_rollovers"].(int)
	t.starts, _ = row["starts"].(int)
	t.pending, t.lastState = str(row["pending_state"]), str(row["last_state"])
	t.pendingSince, t.lastAt = moment(row["pending_since"]), moment(row["last_sample_at"])
	t.lastPower, _ = float(row["last_power_kw"])
	return t, nil
}

func (t *runTotals) save(ctx context.Context, db querier, device string) error {
	_, err := db.Exec(ctx, `INSERT INTO generator_runtime_totals (slot, device_name, running_loaded_s, running_low_load_s, running_unloaded_s, stopped_s, unknown_s, energy_kwh, counter_energy_kwh,
		last_energy_counter, counter_resets, counter_rollovers, starts, pending_state, pending_since, last_power_kw, last_state, last_sample_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (slot) DO UPDATE SET device_name=$2, running_loaded_s=$3, running_low_load_s=$4,
		running_unloaded_s=$5, stopped_s=$6, unknown_s=$7, energy_kwh=$8, counter_energy_kwh=$9, last_energy_counter=$10, counter_resets=$11, counter_rollovers=$12, starts=$13, pending_state=$14,
		pending_since=$15, last_power_kw=$16, last_state=$17, last_sample_at=$18, updated_at=$19`,
		t.slot, device, t.seconds[runningLoaded], t.seconds[runningLowLoad], t.seconds[runningUnloaded], t.seconds[stopped], t.seconds[unknown], t.energy, t.counterEnergy, t.lastCounter,
		t.resets, t.rollovers, t.starts, text(t.pending), stamp(t.pendingSince), t.lastPower, text(t.lastState), stamp(t.lastAt), now())
	return err
}

func (s *runSpan) save(ctx context.Context, db querier, slot, device string) error {
	if s.id == 0 {
		row, err := insert(ctx, db, "generator_state_spans", M{"slot": slot, "device_name": device, "state": s.state, "started_at": s.from, "ended_at": stamp(s.to), "seconds": s.seconds,
			"energy_kwh": s.energy, "samples": s.samples})
		if err == nil {
			s.id, _ = row["id"].(int)
		}
		return err
	}
	_, err := db.Exec(ctx, "UPDATE generator_state_spans SET device_name=$2, ended_at=$3, seconds=$4, energy_kwh=$5, samples=$6 WHERE id=$1", s.id, device, stamp(s.to), s.seconds, s.energy, s.samples)
	return err
}

// advance credits the time since the last sample and returns the spans that changed. The interval between two samples
// belongs to the state that was established over it; running time is never claimed for time nothing confirmed.
func (t *runTotals) advance(open *runSpan, state string, power float64, counter *float64, at time.Time, cfg plantConfig) []*runSpan {
	// A new state has to hold for the confirmation time. Unknown is recorded at once: a controller that stopped answering
	// must not be shown as running for longer.
	if t.lastState == "" || state == t.lastState || state == unknown || cfg.Confirm <= 0 {
		t.pending, t.pendingSince = "", time.Time{}
	} else {
		if t.pending != state {
			t.pending, t.pendingSince = state, at
		}
		if at.Sub(t.pendingSince).Seconds() >= cfg.Confirm {
			t.pending, t.pendingSince = "", time.Time{}
		} else {
			state = t.lastState
		}
	}
	changed := []*runSpan{}
	elapsed := 0.0
	if !t.lastAt.IsZero() {
		elapsed = max(0, at.Sub(t.lastAt).Seconds())
	}
	if elapsed > maxCreditedGap {
		if open != nil {
			open.to = t.lastAt
			changed = append(changed, open)
			open = nil
		}
		changed = append(changed, &runSpan{state: unknown, from: t.lastAt, to: at, seconds: elapsed})
		t.seconds[unknown] += elapsed
	} else if elapsed > 0 && open != nil {
		energy := 0.0
		if isRunning(open.state) {
			energy = max(0, t.lastPower) * elapsed / 3600
		}
		open.seconds += elapsed
		open.energy += energy
		open.samples++
		t.seconds[open.state] += elapsed
		t.energy += energy
	}
	if open == nil || open.state != state {
		if open != nil {
			open.to = at
			changed = append(changed, open)
		}
		open = &runSpan{state: state, from: at}
	}
	changed = append(changed, open)
	t.count(counter)
	if isRunning(state) && !isRunning(t.lastState) {
		t.starts++
	}
	t.lastPower, t.lastState, t.lastAt = power, state, at
	return changed
}

// count follows the controller's own energy counter. A wrap at the top is credited in full; anything else that goes
// backwards is a reset and credited nothing, because the energy in between cannot be known.
func (t *runTotals) count(counter *float64) {
	if counter == nil {
		return
	}
	if t.lastCounter != nil {
		last := *t.lastCounter
		switch delta := *counter - last; {
		case delta >= 0:
			t.counterEnergy += delta
		case last > counterSpan*0.9 && *counter < counterSpan*0.1:
			t.counterEnergy += counterSpan - last + *counter
			t.rollovers++
		default:
			t.resets++
		}
	}
	t.lastCounter = counter
}

type plantJob struct {
	mu      sync.Mutex
	running bool
	lastRun any
	lastErr any
}

func (a *app) samplePlant(ctx context.Context) error {
	packs, err := a.generators(ctx, a.db)
	if err != nil || len(packs) == 0 {
		return err
	}
	cfg, err := a.plantConfig(ctx, a.db)
	if err != nil {
		return err
	}
	at := now()
	err = a.transaction(ctx, func(tx pgx.Tx) error {
		// Only one program may keep the ledger; during an update the old one could still be running.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('power-plant-ledger', 0))"); err != nil {
			return err
		}
		for _, slot := range slots {
			g := packs[slot]
			if g == nil {
				continue
			}
			values, err := a.readGenerator(ctx, g)
			if err != nil {
				return err
			}
			totals, err := plantTotals(ctx, tx, slot)
			if err != nil {
				return err
			}
			spans, err := plantSpans(ctx, tx, "slot=$1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1", slot)
			if err != nil {
				return err
			}
			var open *runSpan
			if len(spans) > 0 {
				open = &spans[0]
			}
			var counter *float64
			if c, ok := float(values["tot_power_exported"]); ok {
				counter = &c
			}
			power, _ := float(values["active_power_in_use"])
			for _, s := range totals.advance(open, cfg.classify(values, totals.lastState, slot).state, power, counter, at, cfg) {
				if err := s.save(ctx, tx, slot, g.name); err != nil {
					return err
				}
			}
			if err := totals.save(ctx, tx, g.name); err != nil {
				return err
			}
		}
		return nil
	})
	a.plant.mu.Lock()
	defer a.plant.mu.Unlock()
	if a.plant.running = true; err == nil {
		a.plant.lastRun = iso(at)
	}
	return err
}

func (a *app) keepLedger(ctx context.Context) {
	tick := time.NewTicker(time.Duration(plantSampleEvery) * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		work, done := context.WithTimeout(ctx, 10*time.Second)
		err := a.samplePlant(work)
		done()
		a.plant.mu.Lock()
		before := a.plant.lastErr
		if a.plant.lastErr = nil; err != nil {
			a.plant.lastErr = err.Error()
		}
		if err != nil && before != a.plant.lastErr && ctx.Err() == nil {
			log.Printf("generator ledger: %v", err)
		}
		a.plant.mu.Unlock()
	}
}

func plantSpans(ctx context.Context, db querier, where string, args ...any) ([]runSpan, error) {
	rows, err := all(ctx, db, "SELECT * FROM generator_state_spans WHERE "+where, args...)
	out := make([]runSpan, len(rows))
	for i, row := range rows {
		s := runSpan{state: str(row["state"]), from: moment(row["started_at"]), to: moment(row["ended_at"])}
		s.id, _ = row["id"].(int)
		s.seconds, _ = float(row["seconds"])
		s.energy, _ = float(row["energy_kwh"])
		s.samples, _ = row["samples"].(int)
		out[i] = s
	}
	return out, err
}

// ── What the pages read ──────────────────────────────────────────────────────────────────────────────────────────────

type period struct{ from, to time.Time }

// periodOf is the current day, shift, week or month on the rig's own clock.
func (cfg plantConfig) periodOf(name string, at time.Time) period {
	t := at.In(rigClock)
	day := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, rigClock)
	switch name {
	case "shift":
		length := time.Duration(max(1, int(or(cfg.ShiftHours, 12)))) * time.Hour
		start := day.Add(time.Duration(((int(cfg.ShiftStart)%24)+24)%24) * time.Hour)
		if start.After(t) {
			start = start.AddDate(0, 0, -1)
		}
		start = start.Add(t.Sub(start) / length * length)
		return period{start, start.Add(length)}
	case "week":
		start := day.AddDate(0, 0, -(int(t.Weekday())+6)%7)
		return period{start, start.AddDate(0, 0, 7)}
	case "month":
		start := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, rigClock)
		return period{start, start.AddDate(0, 1, 0)}
	}
	return period{day, day.AddDate(0, 0, 1)}
}

var periodNames = []string{"day", "shift", "week", "month"}

// totalsIn adds up one window from the stored spans, each clipped to the window with its energy in proportion. It
// changes nothing, so asking twice gives the same answer twice. The spans are in time order.
func totalsIn(spans []runSpan, from, to, at time.Time) M {
	seconds, energy, starts := map[string]float64{}, 0.0, 0
	for _, s := range plantStates {
		seconds[s] = 0
	}
	first, before := true, false
	for _, s := range spans {
		if !s.from.Before(to) || !s.to.IsZero() && !s.to.After(from) {
			continue
		}
		end := s.to
		if end.IsZero() {
			end = at
		}
		low, high := s.from, end
		if low.Before(from) {
			low = from
		}
		if high.After(to) {
			high = to
		}
		clipped, full := high.Sub(low).Seconds(), end.Sub(s.from).Seconds()
		if clipped > 0 {
			seconds[s.state] += clipped
			if full > 0 {
				energy += s.energy * min(1, clipped/full)
			}
			if isRunning(s.state) && !first && !before && !s.from.Before(from) {
				starts++
			}
		}
		first, before = false, isRunning(s.state)
	}
	observed, running := 0.0, 0.0
	for state, n := range seconds {
		if observed += n; isRunning(state) {
			running += n
		}
	}
	share := func(part, whole float64) any {
		if whole <= 0 {
			return nil
		}
		return part / whole * 100
	}
	return M{"from": iso(from.UTC()), "to": iso(to.UTC()), "durations_s": seconds, "observed_s": observed, "running_s": running, "energy_kwh": energy, "starts": starts,
		"utilization_pct": share(running, observed), "loaded_share_pct": share(seconds[runningLoaded], running)}
}

func (t *runTotals) view() M {
	observed := 0.0
	for _, s := range plantStates {
		observed += t.seconds[s]
	}
	var last any
	if !t.lastAt.IsZero() {
		last = iso(t.lastAt)
	}
	return M{"durations_s": t.seconds, "labels": stateLabels, "observed_s": observed, "energy_kwh": t.energy, "counter_energy_kwh": t.counterEnergy, "counter_resets": t.resets,
		"counter_rollovers": t.rollovers, "starts": t.starts, "last_state": text(t.lastState), "pending_state": text(t.pending), "last_sample_at": last,
		"running_s": t.seconds[runningLoaded] + t.seconds[runningLowLoad] + t.seconds[runningUnloaded]}
}

// nonstop is how long the pack has been running without a break; a change from no load to on load is no break.
func nonstop(ctx context.Context, db querier, slot string, at time.Time) (M, error) {
	spans, err := plantSpans(ctx, db, "slot=$1 ORDER BY started_at DESC LIMIT 500", slot)
	if err != nil || len(spans) == 0 || !isRunning(spans[0].state) {
		return M{"running": false, "seconds": 0.0, "since": nil}, err
	}
	since := spans[0].from
	for _, s := range spans[1:] {
		if !isRunning(s.state) {
			break
		}
		since = s.from
	}
	return M{"running": true, "seconds": at.Sub(since).Seconds(), "since": iso(since)}, nil
}

func slotSpans(ctx context.Context, db querier, slot string, from time.Time) ([]runSpan, error) {
	return plantSpans(ctx, db, "slot=$1 AND (ended_at IS NULL OR ended_at > $2) ORDER BY started_at", slot, from.UTC())
}

func (a *app) plantStatus(r *request) (any, error) {
	ctx, at := r.Context(), now()
	packs, err := a.generators(ctx, a.db)
	if err != nil {
		return nil, err
	}
	cfg, err := a.plantConfig(ctx, a.db)
	if err != nil {
		return nil, err
	}
	verified, err := preference(ctx, a.db, fuelPreferenceKey)
	if err != nil {
		return nil, err
	}
	bounds, periods := M{}, map[string]period{}
	dayAgo := at.Add(-24 * time.Hour)
	earliest := dayAgo
	for _, name := range periodNames {
		p := cfg.periodOf(name, at)
		periods[name] = p
		bounds[name] = M{"from": iso(p.from.UTC()), "to": iso(p.to.UTC()), "local_from": iso(p.from), "local_to": iso(p.to)}
		if p.from.Before(earliest) {
			earliest = p.from
		}
	}
	packViews, running, energy, energyDay := M{}, 0, 0.0, 0.0
	sums := map[string][]float64{}
	for _, slot := range slots {
		totals, err := plantTotals(ctx, a.db, slot)
		if err != nil {
			return nil, err
		}
		spans, err := slotSpans(ctx, a.db, slot, earliest)
		if err != nil {
			return nil, err
		}
		day := totalsIn(spans, dayAgo, at, at)
		day["hours"] = 24.0
		energy += totals.energy
		energyDay += day["energy_kwh"].(float64)
		g := packs[slot]
		if g == nil {
			packViews[slot] = M{"configured": false, "state": unknown, "state_label": stateLabels[unknown], "why": "no generator controller is assigned to this slot",
				"fuel": M{"available": false, "reason": "no controller configured"}, "totals": totals.view(), "window_24h": day, "data": M{}}
			continue
		}
		values, err := a.readGenerator(ctx, g)
		if err != nil {
			return nil, err
		}
		v := cfg.classify(values, totals.lastState, slot)
		if isRunning(v.state) {
			running++
		}
		for _, name := range []string{"active_power_in_use", "react_power_in_use", "total_apparant_power"} {
			if n, ok := float(values[name]); ok {
				sums[name] = append(sums[name], n)
			}
		}
		inPeriods := M{}
		for name, p := range periods {
			inPeriods[name] = totalsIn(spans, p.from, p.to, at)
		}
		run, err := nonstop(ctx, a.db, slot, at)
		if err != nil {
			return nil, err
		}
		packViews[slot] = M{"configured": true, "device_name": g.name, "ip_address": g.row["ip_address"], "enabled": truthy(g.row["is_enabled"]), "connected": values["_connected"],
			"sampled_at": values["_sampled_at"], "state": v.state, "state_label": stateLabels[v.state], "why": v.why, "fuel": g.fuel(verified), "totals": totals.view(), "window_24h": day,
			"periods": inPeriods, "continuous": run, "load_pct": v.load, "data": values}
	}
	sum := func(name string) any {
		if len(sums[name]) == 0 {
			return nil
		}
		total := 0.0
		for _, n := range sums[name] {
			total += n
		}
		return total
	}
	a.plant.mu.Lock()
	job := M{"running": a.plant.running, "last_run_at": a.plant.lastRun, "last_error": a.plant.lastErr}
	a.plant.mu.Unlock()
	return M{"generators": packViews,
		"plant": M{"configured_count": len(packs), "running_count": running, "total_active_power_kw": sum("active_power_in_use"), "reporting_active_power": len(sums["active_power_in_use"]),
			"total_reactive_power_kvar": sum("react_power_in_use"), "total_apparent_power_kva": sum("total_apparant_power"), "energy_kwh": energy, "energy_kwh_24h": energyDay},
		"settings": M{"no_load_below_pct": cfg.NoLoad, "low_load_below_pct": cfg.LowLoad, "hysteresis_pct": cfg.Hysteresis, "confirm_seconds": cfg.Confirm, "shift_hours": cfg.ShiftHours,
			"shift_start_hour": cfg.ShiftStart, "slots": cfg.Slots, "low_load_threshold_pct": cfg.LowLoad, "low_load_configured": true, "max_credited_gap_s": maxCreditedGap,
			"sample_interval_s": plantSampleEvery, "timezone": rigZone, "period_bounds": bounds},
		"analytics": job, "server_time": iso(now())}, nil
}

// plantLatest is the gs1..gs4 part of /rig/latest; empty without power packs.
func (a *app) plantLatest(ctx context.Context) (M, error) {
	packs, err := a.generators(ctx, a.db)
	if err != nil || len(packs) == 0 {
		return nil, err
	}
	cfg, err := a.plantConfig(ctx, a.db)
	if err != nil {
		return nil, err
	}
	out := M{}
	for slot, g := range packs {
		values, err := a.readGenerator(ctx, g)
		if err != nil {
			return nil, err
		}
		totals, err := plantTotals(ctx, a.db, slot)
		if err != nil {
			return nil, err
		}
		v := cfg.classify(values, totals.lastState, slot)
		values["_state"], values["_state_label"], values["_why"] = v.state, stateLabels[v.state], v.why
		out[slot] = values
	}
	return out, nil
}

func (r *request) slot() (string, error) {
	slot := strings.ToLower(r.PathValue("slot"))
	if !slices.Contains(slots, slot) {
		return "", fail(404, "Unknown generator slot")
	}
	return slot, nil
}

func (r *request) hours(fallback, low, high float64) (float64, error) {
	h, err := r.number("hours", fallback)
	if math.IsNaN(h) {
		h = fallback
	}
	return max(low, min(h, high)), err
}

func hoursLong(h float64) time.Duration { return time.Duration(h * float64(time.Hour)) }

func (a *app) plantRoutes() {
	a.handle("GET /power-plant/status", anyUser, a.plantStatus)
	a.handle("GET /power-plant/history/{slot}", anyUser, func(r *request) (any, error) {
		slot, err := r.slot()
		if err != nil {
			return nil, err
		}
		hours, err := r.hours(24, 0.1, 24*90)
		if err != nil {
			return nil, err
		}
		rows, err := all(r.Context(), a.db, "SELECT * FROM generator_state_spans WHERE slot=$1 AND (ended_at IS NULL OR ended_at >= $2) ORDER BY started_at DESC LIMIT 5000", slot, now().Add(-hoursLong(hours)))
		if err != nil {
			return nil, err
		}
		sums, spans := map[string]float64{}, make([]M, len(rows))
		for _, s := range plantStates {
			sums[s] = 0
		}
		for i, row := range rows {
			state := str(row["state"])
			seconds, _ := float(row["seconds"])
			energy, _ := float(row["energy_kwh"])
			sums[state] += seconds
			spans[i] = M{"state": state, "label": or(stateLabels[state], state), "device_name": row["device_name"], "started_at": utcText(row["started_at"]), "ended_at": utcText(row["ended_at"]),
				"seconds": seconds, "energy_kwh": energy}
		}
		totals, err := plantTotals(r.Context(), a.db, slot)
		if err != nil {
			return nil, err
		}
		return M{"slot": slot, "hours": hours, "spans": spans, "window_durations_s": sums, "lifetime": totals.view()}, nil
	})
	a.handle("GET /power-plant/series/{slot}", anyUser, func(r *request) (any, error) {
		slot, err := r.slot()
		if err != nil {
			return nil, err
		}
		packs, err := a.generators(r.Context(), a.db)
		if err != nil {
			return nil, err
		}
		g := packs[slot]
		if g == nil {
			return M{"slot": slot, "configured": false, "rows": []M{}}, nil
		}
		asked := r.text("range", "-1h")
		w := window{measurement: "modbus", device: g.name, stop: now()}
		w.start = rangeStart(asked, w.stop)
		if from, to := r.text("start", ""), r.text("stop", ""); from != "" || to != "" {
			w.start, w.stop, err = r.period(from, to)
			if span := w.stop.Sub(w.start); err != nil || span <= 0 || span > 31*24*time.Hour {
				return nil, fail(422, "Give a start and a later stop, at most 31 days apart")
			}
		}
		rows, err := a.store.rows(r.Context(), w)
		if err != nil {
			return nil, err
		}
		for i, row := range rows {
			out := M{"time": row["time"], "_interval_ms": row["_interval_ms"]} // so a chart can tell a gap from a coarse step
			for _, c := range channels {
				if v := row[c.source]; v != nil {
					out[c.target] = v
				}
			}
			rows[i] = out
		}
		return M{"slot": slot, "configured": true, "device_name": g.name, "range": asked, "rows": rows}, nil
	})
	a.handle("GET /power-plant/profile/{slot}", anyUser, a.plantProfile)
	a.handle("GET /power-plant/timeline/{slot}", anyUser, func(r *request) (any, error) {
		slot, err := r.slot()
		if err != nil {
			return nil, err
		}
		hours, err := r.hours(24, 0.25, 24*31)
		if err != nil {
			return nil, err
		}
		at := now()
		from := at.Add(-hoursLong(hours))
		spans, err := slotSpans(r.Context(), a.db, slot, from)
		if err != nil {
			return nil, err
		}
		bands := []M{}
		for _, s := range spans {
			low, high := s.from, s.to
			if low.Before(from) {
				low = from
			}
			if high.IsZero() || high.After(at) {
				high = at
			}
			if seconds := high.Sub(low).Seconds(); seconds > 0 {
				bands = append(bands, M{"state": s.state, "label": or(stateLabels[s.state], s.state), "from": iso(low), "to": iso(high), "seconds": seconds,
					"offset_pct": low.Sub(from).Seconds() / (hours * 3600) * 100, "width_pct": seconds / (hours * 3600) * 100})
			}
		}
		return M{"slot": slot, "hours": hours, "from": iso(from), "to": iso(at), "bands": bands, "totals": totalsIn(spans, from, at, at)}, nil
	})
}

type loadSample struct {
	at          time.Time
	load, power *float64
	step        float64
}

// loadProfile weighs each reading by the time it stood for, so a steady hour is not outvoted by a busy minute.
func loadProfile(rows []loadSample, every float64) M {
	seconds := make([]float64, len(loadBands))
	total, weighted := 0.0, 0.0
	var peak any
	for i, row := range rows {
		if row.load == nil {
			continue
		}
		span := every
		if i+1 < len(rows) {
			span = rows[i+1].at.Sub(row.at).Seconds()
		}
		if span = min(max(span, 0), max(every*3, row.step)); span <= 0 {
			continue
		}
		load := *row.load
		total += span
		weighted += load * span
		if p, ok := peak.(float64); !ok || load > p {
			peak = load
		}
		for j, b := range loadBands {
			if b[0] <= load && load < b[1] {
				seconds[j] += span
				break
			}
		}
	}
	bands := make([]M, len(loadBands))
	var average any
	if total > 0 {
		average = weighted / total
	}
	for i, b := range loadBands {
		bands[i] = M{"from": b[0], "to": b[1], "seconds": seconds[i], "share_pct": nil}
		if total > 0 {
			bands[i]["share_pct"] = seconds[i] / total * 100
		}
	}
	return M{"buckets": bands, "observed_s": total, "average_pct": average, "maximum_pct": peak, "samples": len(rows)}
}

func (a *app) plantProfile(r *request) (any, error) {
	slot, err := r.slot()
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	packs, err := a.generators(ctx, a.db)
	if err != nil {
		return nil, err
	}
	g := packs[slot]
	if g == nil {
		return M{"slot": slot, "configured": false}, nil
	}
	hours, err := r.hours(24, 0.25, 24*62)
	if err != nil {
		return nil, err
	}
	at := now()
	from := at.Add(-hoursLong(hours))
	cfg, err := a.plantConfig(ctx, a.db)
	if err != nil {
		return nil, err
	}
	rows, err := a.store.rows(ctx, window{measurement: "modbus", device: g.name, start: from, stop: at, fields: []string{"generator_load_pct", "active_power_kw"}})
	if err != nil {
		return nil, err
	}
	samples := []loadSample{}
	for _, row := range rows {
		t, err := parseTime(str(row["time"]))
		if err != nil || t.Before(from) || t.After(at) {
			continue
		}
		s := loadSample{at: t}
		if v, ok := number(row["generator_load_pct"]); ok {
			s.load = &v
		}
		if v, ok := number(row["active_power_kw"]); ok {
			s.power = &v
		}
		if ms, ok := float(row["_interval_ms"]); ok {
			s.step = ms / 1000
		}
		samples = append(samples, s)
	}
	sort.SliceStable(samples, func(i, j int) bool { return samples[i].at.Before(samples[j].at) })
	earliest, periods := from, map[string]period{}
	for _, name := range periodNames {
		periods[name] = cfg.periodOf(name, at)
		if periods[name].from.Before(earliest) {
			earliest = periods[name].from
		}
	}
	spans, err := slotSpans(ctx, a.db, slot, earliest)
	if err != nil {
		return nil, err
	}
	views := M{}
	for name, p := range periods {
		views[name] = totalsIn(spans, p.from, p.to, at)
	}
	run, err := nonstop(ctx, a.db, slot, at)
	if err != nil {
		return nil, err
	}
	totals, err := plantTotals(ctx, a.db, slot)
	if err != nil {
		return nil, err
	}
	activity := M{"available": false, "reason": "not requested"}
	if r.text("activity", "1") != "0" {
		activity = a.energyByActivity(r, samples, from, at)
	}
	return M{"slot": slot, "configured": true, "device_name": g.name, "hours": hours, "window": totalsIn(spans, from, at, at), "periods": views, "continuous": run,
		"load": loadProfile(samples, g.freshFor()/missedPolls), "energy_by_activity": activity, "lifetime": totals.view(), "server_time": iso(at)}, nil
}

// energyByActivity splits the energy by what the rig was doing. Until the activity calculation is moved here, the Python
// backend works this part out.
func (a *app) energyByActivity(r *request, _ []loadSample, _, _ time.Time) M {
	var out struct {
		Split M `json:"energy_by_activity"`
	}
	body, err := a.askPython(r, r.URL.RequestURI())
	if err == nil {
		err = json.Unmarshal(body, &out)
	}
	if err != nil || out.Split == nil {
		return M{"available": false, "reason": "Rig activity could not be worked out"}
	}
	return out.Split
}
