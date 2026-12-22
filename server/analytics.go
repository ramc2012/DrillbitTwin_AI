package main

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"log"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ── Drilling analysis of the real rig ────────────────────────────────────────────────────────────────────────────────
//
// This file gathers what a calculation needs: the window, the settings in force, the well's records and programme, the
// readings. The calculation process does the calculating. Demo mode uses a simulator in the Python backend, so while it is
// on, every request here is passed on.

const (
	modeKey       = "analytics_data_mode"
	classifyPad   = 2700.0 // history read before the window, so an event is classified the same way on every page
	longestWindow = 31 * 86400
	pageFresh     = 15 * time.Second
)

var analysisRanges = []struct {
	name    string
	seconds float64
}{{"-15m", 900}, {"-1h", 3600}, {"-2h", 7200}, {"-6h", 21600}, {"-12h", 43200}, {"-24h", 86400}, {"-3d", 259200}}

var entryKinds = []string{"equipment", "mud_check", "survey", "event", "calibration", "ppfg", "fit", "psd", "wellbore", "casing", "rig_equipment", "benchmark"}
var calculationKinds = []string{"mud_check", "equipment", "survey", "casing", "rig_equipment", "benchmark", "wellbore"}

type wellDates struct{ start, end *float64 }

type analysisWell struct {
	ref   string
	view  M
	dates wellDates
}

// analysis is one request: whose data, which period, which settings.
type analysis struct {
	*request
	app         *app
	ctx         context.Context
	source      M
	rig         string
	well        any // the well's reference, or nil
	dates       wellDates
	from, to    float64
	live        bool
	config      M
	revision    any
	records     []M // of the kinds a calculation uses, up to the end of the period, newest first
	programme   M
	programmeAt any
}

// analytics registers a route that is answered here for the real rig and by Python in demo mode.
func (a *app) analytics(pattern string, need access, fn func(*analysis) (any, error)) {
	a.handle(pattern, need, func(r *request) (any, error) {
		mode, err := preference(r.Context(), a.db, modeKey)
		if err != nil {
			return nil, err
		}
		saved, _ := mode.(M)
		if saved["mode"] != "real" || a.engine.path == "" {
			a.python.ServeHTTP(r.w, r.Request)
			return handled{}, nil
		}
		return fn(&analysis{request: r, app: a, ctx: r.Context(),
			source: M{"mode": "real", "simulated": false, "label": "Real data (historian)", "since": saved["since"], "changed_by": saved["by"]}})
	})
}

func recordView(row M) M {
	payload := M{}
	_ = json.Unmarshal([]byte(str(row["payload"])), &payload)
	row["payload"] = payload
	return row
}

const recordColumns = "id, kind, scope, well_ref, revision, status, effective_from, effective_to, event_time, md, source, payload, created_at, created_by, approved_by, approved_at"

func recordsOf(ctx context.Context, db querier, where string, args ...any) ([]M, error) {
	rows, err := all(ctx, db, "SELECT "+recordColumns+" FROM analytics_records WHERE "+where, args...)
	for _, row := range rows {
		recordView(row)
	}
	return rows, err
}

// inForce is the revision that applied at a given time, so a past period is calculated as it was then.
func inForce(ctx context.Context, db querier, kind, ref string, t float64) (M, error) {
	rows, err := recordsOf(ctx, db, "kind=$1 AND scope='real' AND well_ref=$2 AND status IN ('active','superseded') AND effective_from <= $3 AND (effective_to IS NULL OR effective_to > $3) "+
		"ORDER BY effective_from DESC LIMIT 1", kind, ref, t)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return rows[0], nil
}

func entries(ctx context.Context, db querier, well any, kinds []string, from, to float64) ([]M, error) {
	if well == nil {
		return []M{}, nil
	}
	return recordsOf(ctx, db, "scope='real' AND kind = ANY($1) AND well_ref=$2 AND status <> 'void' AND event_time >= $3 AND event_time <= $4 ORDER BY event_time DESC LIMIT 2000", kinds, well, from, to)
}

func (a *app) realWells(ctx context.Context) ([]analysisWell, error) {
	rows, err := all(ctx, a.db, "SELECT id, name, status, rig_id, description, start_date, end_date FROM wells ORDER BY id DESC")
	if err != nil {
		return nil, err
	}
	out := []analysisWell{}
	for _, w := range rows {
		meta := M{}
		_ = json.Unmarshal([]byte(str(w["description"])), &meta)
		seconds := func(key string) *float64 {
			if t := moment(w[key]); !t.IsZero() {
				s := epoch(t)
				return &s
			}
			return nil
		}
		dates := wellDates{seconds("start_date"), seconds("end_date")}
		ref := "well:" + strconv.Itoa(w["id"].(int))
		view := M{"ref": ref, "id": w["id"], "name": w["name"], "status": w["status"], "rig": or(str(w["rig_id"]), str(meta["rig"])), "start": dates.start, "end": dates.end, "simulated": false}
		if dates.end != nil && dates.start != nil && *dates.end <= *dates.start {
			dates.end = nil
		}
		if dates.end != nil {
			*dates.end += 86400 // the end is a date: that whole day belongs to the well
			view["end"] = *dates.end - 86400
		}
		out = append(out, analysisWell{ref, view, dates})
	}
	return out, nil
}

func (a *app) rigProfiles(ctx context.Context) ([]M, error) {
	rows, err := recordsOf(ctx, a.db, "kind='rig' AND scope='real' AND status='active' ORDER BY revision DESC")
	out := []M{}
	for _, row := range rows {
		profile := copied(row["payload"].(M))
		if _, there := profile["ref"]; !there {
			profile["ref"] = row["well_ref"]
		}
		profile["revision"] = row["revision"]
		if i := slices.IndexFunc(out, func(m M) bool { return m["ref"] == profile["ref"] }); i >= 0 {
			out[i] = profile
		} else {
			out = append(out, profile)
		}
	}
	return out, err
}

func firstActive(wells []analysisWell, also func(analysisWell) bool) *analysisWell {
	for i := range wells {
		if wells[i].view["status"] == "active" && also(wells[i]) {
			return &wells[i]
		}
	}
	return nil
}

func (a *app) defaultRig(ctx context.Context, wells []analysisWell) (string, error) {
	rigs, err := a.rigProfiles(ctx)
	if err != nil {
		return "", err
	}
	if len(rigs) > 0 {
		return str(rigs[0]["ref"]), nil
	}
	if w := firstActive(wells, func(w analysisWell) bool { return w.view["rig"] != "" }); w != nil {
		return "rig:" + str(w.view["rig"]), nil
	}
	return "rig:default", nil
}

func defaultWell(wells []analysisWell) any {
	if w := firstActive(wells, func(analysisWell) bool { return true }); w != nil {
		return w.ref
	}
	if len(wells) > 0 {
		return wells[0].ref
	}
	return nil
}

// choose finds the rig and the well: the ones asked for, else the active ones.
func (n *analysis) choose() error {
	wells, err := n.app.realWells(n.ctx)
	if err != nil {
		return err
	}
	if n.rig = n.text("rig", ""); n.rig == "" {
		if n.rig, err = n.app.defaultRig(n.ctx, wells); err != nil {
			return err
		}
	}
	if n.well = defaultWell(wells); n.text("well", "") != "" {
		n.well = n.text("well", "")
	}
	if strings.HasPrefix(str(n.well), "demo:") {
		return fail(409, "This well belongs to the other data mode. Demo and real data are never mixed.")
	}
	for _, w := range wells {
		if w.ref == n.well {
			n.dates = w.dates
		}
	}
	return nil
}

func (n *analysis) period(fallback string) error {
	start, stop, now := n.text("start", ""), n.text("stop", ""), epoch(time.Now())
	if start == "" || stop == "" {
		names := []string{}
		for _, r := range analysisRanges {
			if r.name == n.text("range", fallback) {
				n.from, n.to, n.live = now-r.seconds, now, true
				return nil
			}
			names = append(names, r.name)
		}
		return fail(400, "%s", "range must be one of "+strings.Join(names, ", "))
	}
	times := [2]float64{}
	unzoned := false
	for i, text := range []string{start, stop} {
		t, err := parseTime(text)
		if err != nil {
			if _, err = parseTime(text + "Z"); err != nil {
				if _, err = parseTime(text + "T00:00Z"); err != nil {
					return fail(400, "Invalid start/stop")
				}
			}
			unzoned = true
		}
		times[i] = epoch(t)
	}
	switch n.from, n.to = times[0], times[1]; {
	case unzoned:
		return fail(400, "start/stop need a time zone")
	case n.to <= n.from:
		return fail(400, "stop must be after start")
	case n.to-n.from > longestWindow:
		return fail(400, "Custom range is limited to 31 days")
	}
	n.to = min(n.to, now)
	return nil
}

func (n *analysis) rangeName(fallback string) any {
	if n.text("start", "") != "" && n.text("stop", "") != "" {
		return nil
	}
	return n.text("range", fallback)
}

// settings are the saved thresholds in force at the end of the period, completed by the rig's equipment record.
func (n *analysis) settings() error {
	saved, err := inForce(n.ctx, n.app.db, "config", n.rig, n.to)
	if err != nil {
		return err
	}
	own := M{}
	if saved != nil {
		own, n.revision = saved["payload"].(M), saved
	}
	if err := n.app.engine.call(n.ctx, "config", own, &n.config); err != nil {
		return err
	}
	verified, _ := n.config["unit_verification"].(M)
	_, wob := verified["wob"]
	_, rpm := verified["rpm"]
	longest, _ := float(n.config["connection_max_s"])
	n.config["_mse_units_ok"], n.config["classify_lookback_s"] = wob && rpm, max(classifyPad, longest)
	if n.records, err = entries(n.ctx, n.app.db, n.well, calculationKinds, 0, n.to); err != nil {
		return err
	}
	if i := slices.IndexFunc(n.records, func(r M) bool { return r["kind"] == "rig_equipment" }); i >= 0 {
		rig, sources, ratings := n.records[i]["payload"].(M), M{}, M{}
		if old, ok := n.config["_cfg_sources"].(M); ok {
			sources = old
		}
		if weight, ok := float(rig["block_weight_t"]); ok && n.config["block_weight_t"] == nil {
			n.config["block_weight_t"], sources["block_weight_t"] = weight, "rig equipment record"
		}
		for key, name := range map[string]string{"spp_psi": "pump_rating_psi", "torque_knm": "top_drive_torque_knm", "hookload_t": "hook_rating_t"} {
			if v, ok := float(rig[name]); ok && v > 0 {
				ratings[key] = v
			}
		}
		n.config["_ratings"], n.config["_cfg_sources"] = ratings, sources
	}
	return nil
}

func (n *analysis) bitSizes() {
	sizes := [][2]float64{}
	for _, r := range slices.Backward(n.records) {
		if size, ok := float(r["payload"].(M)["bit_size_in"]); ok && r["kind"] == "equipment" {
			t, _ := float(r["event_time"])
			sizes = append(sizes, [2]float64{t, size})
		}
	}
	slices.SortStableFunc(sizes, func(a, b [2]float64) int { return slices.Compare(a[:], b[:]) })
	n.config["bit_sizes"] = sizes
}

func (n *analysis) targets() error {
	if n.well == nil {
		return nil
	}
	config := M{}
	err := n.app.engine.call(n.ctx, "targets", M{"config": n.config, "records": n.records, "t": n.to}, &config)
	n.config = config
	return err
}

func (n *analysis) plan(t float64) error {
	if n.well == nil {
		return nil
	}
	rev, err := inForce(n.ctx, n.app.db, "programme", str(n.well), t)
	if rev != nil {
		n.programme, n.programmeAt = rev["payload"].(M), rev
	}
	return err
}

func (n *analysis) read(bucket int) (*readingTable, bool, any) {
	pad, _ := float(n.config["classify_lookback_s"])
	table, err := n.app.readings(n.ctx, n.from, n.to, pad, bucket, n.dates)
	if err != nil {
		log.Printf("%s: readings: %v", n.URL.Path, err)
		text, _, _ := strings.Cut(err.Error(), "\n")
		return table, false, text[:min(len(text), 200)]
	}
	return table, true, nil
}

func (n *analysis) input(t *readingTable) M {
	return M{"rows": t.Rows, "counts": t.Counts, "start": n.from, "stop": n.to, "config": n.config, "configured": t.Configured, "sample_s": t.SampleS,
		"programme": n.programme, "records": n.records}
}

// ── Answers kept for a moment: many screens show the same page ───────────────────────────────────────────────────────

type page struct {
	mu       sync.Mutex
	computed time.Time
	body     []byte // the JSON object without its opening brace
	current  M
}

type pageCache struct {
	mu    sync.Mutex
	pages map[[32]byte]*page
}

type prepared []byte

// kept returns the answer for this key, calculating it when the last one is too old. Screens that ask at the same time wait
// for one calculation. The key holds the settings and records themselves, so a change to them is seen at once.
func (n *analysis) kept(fallback string, key any, compute func() (M, error)) (any, error) {
	span := any([2]float64{math.Round(n.from / 10), math.Round(n.to / 10)})
	if n.live {
		span = n.text("range", fallback)
	}
	id := sha256.Sum256([]byte(jsonText([]any{n.URL.Path, n.rig, n.well, span, n.source, n.config, n.revision, n.records, n.programmeAt, n.dates.start, n.dates.end, key})))
	cache := &n.app.pages
	cache.mu.Lock()
	if cache.pages == nil {
		cache.pages = map[[32]byte]*page{}
	}
	p := cache.pages[id]
	if p == nil {
		for k, old := range cache.pages {
			if old.mu.TryLock() {
				if time.Since(old.computed) > pageFresh {
					delete(cache.pages, k)
				}
				old.mu.Unlock()
			}
		}
		p = &page{}
		cache.pages[id] = p
	}
	cache.mu.Unlock()
	p.mu.Lock()
	defer p.mu.Unlock()
	if time.Since(p.computed) > pageFresh {
		ctx, done := context.WithTimeout(context.WithoutCancel(n.ctx), 2*time.Minute) // others may be waiting for it
		defer done()
		n.ctx = ctx
		out, err := compute()
		if err != nil {
			return nil, err
		}
		p.current, _ = out["current"].(M)
		delete(out, "current")
		if p.current == nil {
			out["current"] = nil
		}
		body, err := toJSON(clean(out))
		if err != nil {
			return nil, err
		}
		p.body, p.computed = body[1:], time.Now()
	}
	now := epoch(time.Now())
	head := M{"computed_at": epoch(p.computed), "served_at": now}
	if p.current != nil {
		current := copied(p.current) // its age is counted from now, so a kept page never looks newer than it is
		if t, ok := float(current["t"]); ok {
			current["age_s"] = round(now-t, 0)
		}
		head["current"] = current
	}
	text, err := toJSON(head)
	return prepared(append(append(text[:len(text)-1], ','), p.body...)), err
}

// ── Routes ───────────────────────────────────────────────────────────────────────────────────────────────────────────

//go:embed empty_panels.json
var emptyPanels []byte // the layout of the Drillstring and Wellbore panels with no values in it

func (n *analysis) current() (any, error) {
	if err := n.period("-15m"); err != nil {
		return nil, err
	}
	if err := n.choose(); err != nil {
		return nil, err
	}
	if err := n.settings(); err != nil {
		return nil, err
	}
	n.records = nil // only the equipment record matters here, and it is in the settings by now
	return n.kept("-15m", nil, func() (M, error) {
		table, ok, problem := n.read(analysisBucket(n.to - n.from))
		out := M{"source": n.source, "rig": n.rig, "well": n.well, "range": n.text("range", "-15m"), "live": n.live, "start": n.from, "stop": n.to, "server_time": epoch(time.Now()),
			"db_ok": ok, "db_error": problem, "latest_t": nil}
		if table.size == 0 {
			return out, nil
		}
		var now M
		if err := n.app.engine.call(n.ctx, "current", n.input(table), &now); err != nil {
			return nil, err
		}
		if now != nil {
			out["current"], out["latest_t"] = now, now["t"]
		}
		return out, nil
	})
}

func (n *analysis) prepare(fallback string) error {
	for _, step := range []func() error{func() error { return n.period(fallback) }, n.choose, n.settings, func() error { n.bitSizes(); return nil }, n.targets, func() error { return n.plan(n.to) }} {
		if err := step(); err != nil {
			return err
		}
	}
	return nil
}

// downtime lists the entered NPT events that overlap the period, each with its seconds inside it.
func (n *analysis) downtime() ([]M, error) {
	events, err := entries(n.ctx, n.app.db, n.well, []string{"event"}, n.from-7*86400, n.to)
	out := []M{}
	for _, e := range events {
		p := e["payload"].(M)
		start, _ := float(e["event_time"])
		long, _ := float(p["duration_s"])
		inside := max(0, min(start+long, n.to)-max(start, n.from))
		if p["category"] == "NPT" && (inside > 0 || start >= n.from) {
			e["overlap_s"] = round(inside, 0)
			out = append(out, e)
		}
	}
	return out, err
}

func (n *analysis) drilling() (any, error) {
	if err := n.prepare("-6h"); err != nil {
		return nil, err
	}
	noted, err := entries(n.ctx, n.app.db, n.well, entryKinds, n.from, n.to)
	if err != nil {
		return nil, err
	}
	npt, err := n.downtime()
	if err != nil {
		return nil, err
	}
	return n.kept("-6h", []any{noted, npt}, func() (M, error) { return n.drillingPage(noted, npt) })
}

func (n *analysis) drillingPage(noted, npt []M) (M, error) {
	started := time.Now()
	table, ok, problem := n.read(analysisBucket(n.to - n.from))
	out := M{}
	if err := n.app.engine.call(n.ctx, "drilling", n.input(table), &out); err != nil {
		return nil, err
	}
	identity, _ := n.programme["identity"].(M)
	latest, _ := out["latest"].(M)
	for key, v := range (M{"source": n.source, "db_ok": ok, "db_error": problem, "rig": n.rig, "well": n.well, "live": n.live, "range": n.rangeName("-6h"), "server_time": epoch(time.Now()),
		"well_period": M{"start": n.dates.start, "end": n.dates.end}, "tag_sources": table.Sources, "config_revision": n.revision, "programme_revision": n.programmeAt,
		"programme_section": sectionAt(n.programme, latest["depth"]), "programme_tz": nil, "records": noted[:min(len(noted), 300)], "npt_events": npt}) {
		out[key] = v
	}
	if zone := str(identity["timezone"]); zone != "" {
		out["programme_tz"] = zone
	}
	if !ok {
		out["quality"].(M)["status"] = "DATABASE_UNAVAILABLE"
	} else if table.size == 0 {
		panels := map[string]M{} // the panels stay on the page, empty, with the reason
		if err := json.Unmarshal(emptyPanels, &panels); err != nil {
			return nil, err
		}
		for name, panel := range panels {
			panel["available"], panel["simulated"] = true, false
			out[name] = panel
		}
		out["no_data"] = M{"reason": "No samples in the selected period.", "last_sample_t": n.app.lastReading(n.ctx, n.to)}
	}
	out["compute_ms"] = time.Since(started).Milliseconds()
	return out, nil
}

// sectionAt is the planned section that holds this measured depth; the deepest one includes its bottom.
func sectionAt(programme M, depth any) any {
	md, ok := float(depth)
	if !ok {
		return nil
	}
	list, _ := programme["sections"].([]any)
	deepest, fits := math.Inf(-1), []M{}
	for _, item := range list {
		s, _ := item.(M)
		_, from := float(s["md_from"])
		to, till := float(s["md_to"])
		if basis, given := s["depth_basis"]; (given && basis != "MD") || !from || !till {
			continue
		}
		deepest, fits = max(deepest, to), append(fits, s)
	}
	for _, s := range fits {
		from, _ := float(s["md_from"])
		if to, _ := float(s["md_to"]); from <= md && md < to || md == to && to == deepest {
			return s
		}
	}
	return nil
}

func (a *app) analyticsRoutes() {
	a.analytics("GET /analytics/current", anyUser, (*analysis).current)
	a.analytics("GET /analytics/drilling", anyUser, (*analysis).drilling)
}
