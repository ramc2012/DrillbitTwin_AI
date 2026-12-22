package main

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var serviceTypes = []string{"Drilling", "Workover", "Completion", "Fishing", "Well Control", "Cementing", "Logging", "Testing"}

type wellInput struct {
	Name        string   `json:"name"`
	UWI         *string  `json:"uwi,omit"`
	Field       *string  `json:"field,omit"`
	Operator    *string  `json:"operator,omit"`
	Rig         *string  `json:"rig,omit"`
	Location    *string  `json:"location,omit"`
	Country     *string  `json:"country,omit"`
	ServiceType *string  `json:"serviceType,omit"`
	JobNo       *string  `json:"jobNo,omit"`
	Objective   *string  `json:"objective,omit"`
	CompanyMan  *string  `json:"companyMan,omit"`
	Toolpusher  *string  `json:"toolpusher,omit"`
	PlannedTdM  *float64 `json:"plannedTdM,omit"`
	SpudDate    *string  `json:"spudDate,omit"`
}

type gtoSection struct {
	SectionName     string   `json:"section_name"`
	DepthFrom       float64  `json:"depth_from"`
	DepthTo         float64  `json:"depth_to"`
	HoleSize        float64  `json:"hole_size"`
	BitSize         float64  `json:"bit_size"`
	CasingSize      *float64 `json:"casing_size,omit"`
	CasingShoeDepth *float64 `json:"casing_shoe_depth,omit"`
}

type gtoFormation struct {
	FormationName        string   `json:"formation_name"`
	FormationTopDepth    float64  `json:"formation_top_depth"`
	FormationBottomDepth float64  `json:"formation_bottom_depth"`
	Lithology            *string  `json:"lithology,omit"`
	MudWeight            float64  `json:"mud_weight"`
	PorePressure         *float64 `json:"pore_pressure,omit"`
	FractureGradient     *float64 `json:"fracture_gradient,omit"`
	EcdLimit             *float64 `json:"ecd_limit,omit"`
	SafeMudWindow        *string  `json:"safe_mud_window,omit"`
}

type gtoTarget struct {
	DepthFrom           float64  `json:"depth_from"`
	DepthTo             float64  `json:"depth_to"`
	WobMin              *float64 `json:"target_wob_min,omit"`
	WobMax              *float64 `json:"target_wob_max,omit"`
	RpmMin              *float64 `json:"target_rpm_min,omit"`
	RpmMax              *float64 `json:"target_rpm_max,omit"`
	FlowMin             *float64 `json:"target_flow_min,omit"`
	FlowMax             *float64 `json:"target_flow_max,omit"`
	SppMin              *float64 `json:"target_spp_min,omit"`
	SppMax              *float64 `json:"target_spp_max,omit"`
	Rop                 *float64 `json:"target_rop,omit"`
	TorqueLimit         *float64 `json:"torque_limit,omit"`
	MaxTripSpeed        *float64 `json:"max_trip_speed,omit"`
	ExpectedTroubleZone *string  `json:"expected_trouble_zone,omit"`
}

type gtoInput struct {
	Well wellInput `json:"well"`
	GTO  struct {
		Number   string `json:"gto_number"`
		Version  string `json:"gto_version"`
		IsActive *bool  `json:"is_active,omit"`
	} `json:"gto"`
	Sections   []gtoSection   `json:"sections,omit"`
	Formations []gtoFormation `json:"formations_pressure,omit"`
	Targets    []gtoTarget    `json:"target_parameters,omit"`
}

func trimmed(p *string) string { return strings.TrimSpace(value(p)) }

// The fields without a column of their own live as JSON in wells.description.
func describe(existing any, in wellInput) string {
	var data M
	if json.Unmarshal([]byte(str(existing)), &data) != nil || data == nil {
		data = M{}
	}
	for name, v := range map[string]*string{"field": in.Field, "rig": in.Rig, "location": in.Location, "country": in.Country, "serviceType": in.ServiceType,
		"jobNo": in.JobNo, "objective": in.Objective, "companyMan": in.CompanyMan, "toolpusher": in.Toolpusher, "spudDate": in.SpudDate} {
		data[name] = value(v)
	}
	data["plannedTdM"] = in.PlannedTdM
	return jsonText(data)
}

func round(v float64, digits int) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return v
	}
	// Through text, so halves fall the way the exact binary value does, as in Python's round().
	var space [40]byte
	out, _ := strconv.ParseFloat(string(strconv.AppendFloat(space[:0], v, 'f', digits, 64)), 64)
	return out
}

func wellSummary(w M) M {
	seconds := 0
	if start, ok := w["start_date"].(naive); ok {
		end := now()
		if done, ok := w["end_date"].(naive); ok {
			end = done.Time
		}
		seconds = max(0, int(end.Sub(start.Time).Seconds()))
	}
	productive := 0
	if w["status"] == "active" {
		productive = seconds
	}
	return M{"durationHrs": round(float64(seconds)/3600, 2), "productiveSec": productive, "nptSec": 0, "joints": 0, "depthProgress": 0.0, "depthStart": 0.0,
		"depthEnd": 0.0, "operations": 0, "maintenance": 0, "consumption": M{"dieselLitres": nil, "source": "unavailable"}}
}

func utcText(v any) any {
	if t, ok := v.(naive); ok {
		return iso(t.UTC())
	}
	return nil
}

func wellView(w M) M {
	var meta M
	_ = json.Unmarshal([]byte(str(w["description"])), &meta)
	out := M{"id": w["id"], "name": w["name"], "uwi": str(w["api_number"]), "operator": str(w["operator"]), "plannedTdM": meta["plannedTdM"], "status": w["status"],
		"startedAt": utcText(w["start_date"]), "completedAt": utcText(w["end_date"]), "startedBy": "", "summary": wellSummary(w)}
	for _, name := range []string{"field", "rig", "location", "country", "serviceType", "jobNo", "objective", "companyMan", "toolpusher", "spudDate"} {
		if v, there := meta[name]; there {
			out[name] = v
		} else {
			out[name] = ""
		}
	}
	return out
}

func findWell(ctx context.Context, db querier, r *request, lock string) (M, error) {
	id, err := r.id("id")
	if err != nil {
		return nil, err
	}
	w, err := one(ctx, db, "SELECT * FROM wells WHERE id=$1"+lock, id)
	if err == nil && w == nil {
		err = fail(404, "Well not found")
	}
	return w, err
}

func wellNumber(ctx context.Context, db querier, in wellInput) (string, error) {
	number := trimmed(in.UWI)
	if number == "" {
		number = or(strings.ReplaceAll(strings.TrimSpace(in.Name), " ", "-"), "WELL") + "-" + now().Format("20060102150405")
	}
	return number, freeNumber(ctx, db, number, 0)
}

func freeNumber(ctx context.Context, db querier, number string, except any) error {
	found, err := one(ctx, db, "SELECT 1 AS x FROM wells WHERE api_number=$1 AND id<>$2", number, except)
	if err == nil && found != nil {
		err = fail(400, "A well with this UWI/API already exists")
	}
	return err
}

func ranges[T any](rows []T, planned float64, label string, span func(T) (float64, float64)) error {
	sorted := append([]T{}, rows...)
	sort.SliceStable(sorted, func(i, j int) bool { a, _ := span(sorted[i]); b, _ := span(sorted[j]); return a < b })
	previous := math.Inf(-1)
	for _, row := range sorted {
		low, high := span(row)
		switch {
		case low >= high:
			return fail(422, "%s: depth from must be less than depth to", label)
		case high > planned:
			return fail(422, "%s: depth cannot exceed planned TD", label)
		case low < previous:
			return fail(422, "%s: depth ranges must not overlap", label)
		}
		previous = high
	}
	return nil
}

func (in gtoInput) validate() error {
	planned := value(in.Well.PlannedTdM)
	if len(in.Sections) == 0 {
		return fail(422, "At least one section plan row is required")
	}
	if err := ranges(in.Sections, planned, "Section plan", func(s gtoSection) (float64, float64) { return s.DepthFrom, s.DepthTo }); err != nil {
		return err
	}
	if err := ranges(in.Formations, planned, "Formation plan", func(s gtoFormation) (float64, float64) { return s.FormationTopDepth, s.FormationBottomDepth }); err != nil {
		return err
	}
	if err := ranges(in.Targets, planned, "Target parameters", func(s gtoTarget) (float64, float64) { return s.DepthFrom, s.DepthTo }); err != nil {
		return err
	}
	for _, s := range in.Sections {
		if s.CasingShoeDepth != nil && (*s.CasingShoeDepth < s.DepthFrom || *s.CasingShoeDepth > s.DepthTo) {
			return fail(422, "Section plan: casing shoe depth must be inside its section")
		}
	}
	return nil
}

func saveGTO(ctx context.Context, tx pgx.Tx, well any, in gtoInput) (any, error) {
	if err := in.validate(); err != nil {
		return nil, err
	}
	at := now()
	gto, err := insert(ctx, tx, "well_gto", M{"well_id": well, "rig_id": trimmed(in.Well.Rig), "gto_number": strings.TrimSpace(in.GTO.Number),
		"gto_version": strings.TrimSpace(in.GTO.Version), "is_active": false, "status": "draft", "created_at": at, "updated_at": at})
	if err != nil {
		return nil, err
	}
	add := func(table string, row M) error {
		row["gto_id"], row["created_at"], row["updated_at"] = gto["id"], at, at
		_, err := insert(ctx, tx, table, row)
		return err
	}
	for _, s := range in.Sections {
		if err := add("well_gto_sections", columns(s)); err != nil {
			return nil, err
		}
	}
	for _, s := range in.Formations {
		if err := add("well_gto_formations_pressure", columns(s)); err != nil {
			return nil, err
		}
	}
	for _, s := range in.Targets {
		if err := add("well_gto_target_parameters", columns(s)); err != nil {
			return nil, err
		}
	}
	if in.GTO.IsActive == nil || *in.GTO.IsActive {
		if err := activateGTO(ctx, tx, well, gto["id"]); err != nil {
			return nil, err
		}
	}
	return gtoView(ctx, tx, "g.id=$1", gto["id"])
}

func activateGTO(ctx context.Context, tx pgx.Tx, well, gto any) error {
	found, err := one(ctx, tx, "SELECT 1 AS x FROM well_gto WHERE id=$1 AND well_id=$2", gto, well)
	if err != nil {
		return err
	}
	if found == nil {
		return fail(404, "GTO not found")
	}
	if _, err = tx.Exec(ctx, "UPDATE well_gto SET is_active=(id=$1), status=CASE WHEN id=$1 THEN 'active' ELSE status END, updated_at=$3 WHERE well_id=$2 AND (is_active OR id=$1)", gto, well, now()); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "UPDATE wells SET active_gto_id=$1 WHERE id=$2", gto, well)
	return err
}

// gtoView is the plan with its rows, or nil when there is none.
func gtoView(ctx context.Context, db querier, where string, arg any) (M, error) {
	gto, err := one(ctx, db, "SELECT id, well_id, rig_id, gto_number, gto_version, is_active, status FROM well_gto g WHERE "+where+" LIMIT 1", arg)
	if gto == nil || err != nil {
		return nil, err
	}
	for name, table := range map[string]string{"sections": "well_gto_sections", "formations_pressure": "well_gto_formations_pressure", "target_parameters": "well_gto_target_parameters"} {
		rows, err := all(ctx, db, "SELECT * FROM "+table+" WHERE gto_id=$1 ORDER BY id", gto["id"])
		if err != nil {
			return nil, err
		}
		gto[name] = rows
	}
	return gto, nil
}

func activeGTO(ctx context.Context, db querier, well any) (M, error) {
	return gtoView(ctx, db, "g.is_active AND g.well_id=$1", well)
}

func gtoAtDepth(gto M, depth float64) M {
	if gto == nil {
		return M{"configurationStatus": "ACTIVE_GTO_NOT_SELECTED", "activeGTO": nil}
	}
	find := func(list, low, high string) any {
		for _, row := range gto[list].([]M) {
			a, _ := float(row[low])
			b, _ := float(row[high])
			if a <= depth && depth <= b {
				return row
			}
		}
		return nil
	}
	section, formation, target := find("sections", "depth_from", "depth_to"), find("formations_pressure", "formation_top_depth", "formation_bottom_depth"), find("target_parameters", "depth_from", "depth_to")
	status := "OK"
	if section == nil || formation == nil || target == nil {
		status = "GTO_CONFIGURATION_REQUIRED"
	}
	return M{"configurationStatus": status, "activeGTO": gto, "activeSection": section, "formationPressure": formation, "targetParameters": target}
}

// closeAssignments ends the well's open historian intervals. The caller holds the well's row lock.
func closeAssignments(ctx context.Context, tx pgx.Tx, well any, end time.Time) error {
	rows, err := all(ctx, tx, "SELECT DISTINCT device_name FROM witsml_well_assignments WHERE well_id=$1 AND ends_at IS NULL ORDER BY device_name", well)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", row["device_name"]); err != nil {
			return err
		}
	}
	early, err := one(ctx, tx, "SELECT 1 AS x FROM witsml_well_assignments WHERE well_id=$1 AND ends_at IS NULL AND starts_at>=$2", well, end)
	if err != nil {
		return err
	}
	if early != nil {
		return fail(400, "Well completion must be later than assignment start")
	}
	_, err = tx.Exec(ctx, "UPDATE witsml_well_assignments SET ends_at=$2 WHERE well_id=$1 AND ends_at IS NULL", well, end)
	return err
}

func (a *app) wells() {
	list := func(r *request) (any, error) {
		rows, err := all(r.Context(), a.db, "SELECT * FROM wells ORDER BY start_date DESC, id DESC")
		for i := range rows {
			rows[i] = wellView(rows[i])
		}
		return rows, err
	}
	add := func(r *request) (any, error) {
		var in wellInput
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		number, err := wellNumber(r.Context(), a.db, in)
		if err != nil {
			return nil, err
		}
		w, err := insert(r.Context(), a.db, "wells", M{"name": strings.TrimSpace(in.Name), "api_number": number, "operator": trimmed(in.Operator), "status": "planned", "start_date": now(), "description": describe(nil, in)})
		if duplicate(err) {
			return nil, fail(400, "A well with this UWI/API already exists")
		}
		if err != nil {
			return nil, err
		}
		return wellView(w), nil
	}
	for _, path := range []string{"/wells", "/wells/{$}"} {
		a.handle("GET "+path, anyUser, list)
		a.handle("POST "+path, operator, add)
	}
	a.handle("GET /wells/service-types", anyUser, func(*request) (any, error) { return serviceTypes, nil })
	a.handle("GET /wells/active", anyUser, func(r *request) (any, error) {
		w, err := one(r.Context(), a.db, "SELECT * FROM wells WHERE status='active' ORDER BY start_date DESC LIMIT 1")
		if w == nil || err != nil {
			return nil, err
		}
		return wellView(w), nil
	})
	a.handle("POST /wells/create-with-gto", operator, func(r *request) (any, error) {
		var in gtoInput
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		name, rig := strings.TrimSpace(in.Well.Name), trimmed(in.Well.Rig)
		if name == "" || rig == "" || in.Well.PlannedTdM == nil {
			return nil, fail(422, "Well name, rig ID, and planned TD are required")
		}
		var out M
		err := a.transaction(r.Context(), func(tx pgx.Tx) error {
			number, err := wellNumber(r.Context(), tx, in.Well)
			if err != nil {
				return err
			}
			w, err := insert(r.Context(), tx, "wells", M{"name": name, "api_number": number, "operator": trimmed(in.Well.Operator), "rig_id": rig, "planned_td": in.Well.PlannedTdM,
				"status": "planned", "start_date": now(), "description": describe(nil, in.Well)})
			if err != nil {
				return err
			}
			gto, err := saveGTO(r.Context(), tx, w["id"], in)
			out = M{"well": wellView(w), "activeGTO": gto}
			return err
		})
		return out, err
	})
	a.handle("GET /wells/{id}/active-gto", anyUser, func(r *request) (any, error) {
		w, err := findWell(r.Context(), a.db, r, "")
		if err != nil {
			return nil, err
		}
		gto, err := activeGTO(r.Context(), a.db, w["id"])
		if gto == nil || err != nil {
			return M{"configurationStatus": "ACTIVE_GTO_NOT_SELECTED", "activeGTO": nil}, err
		}
		return M{"configurationStatus": "OK", "activeGTO": gto}, nil
	})
	a.handle("POST /wells/{id}/gto", operator, func(r *request) (out any, err error) {
		var in gtoInput
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		err = a.transaction(r.Context(), func(tx pgx.Tx) error {
			w, err := findWell(r.Context(), tx, r, " FOR UPDATE")
			if err == nil {
				out, err = saveGTO(r.Context(), tx, w["id"], in)
			}
			return err
		})
		return out, err
	})
	a.handle("POST /wells/{id}/gto/{gto}/activate", operator, func(r *request) (out any, err error) {
		id, err := r.id("gto")
		if err != nil {
			return nil, err
		}
		err = a.transaction(r.Context(), func(tx pgx.Tx) error {
			w, err := findWell(r.Context(), tx, r, " FOR UPDATE")
			if err != nil {
				return err
			}
			if err = activateGTO(r.Context(), tx, w["id"], id); err == nil {
				out, err = gtoView(r.Context(), tx, "g.id=$1", id)
			}
			return err
		})
		return out, err
	})
	for _, name := range []string{"gto-context", "active-section", "formation-pressure", "target-parameters"} {
		a.handle("GET /wells/{id}/"+name, anyUser, func(r *request) (any, error) {
			depth, err := r.number("depth", math.NaN())
			if err != nil {
				return nil, err
			}
			w, err := findWell(r.Context(), a.db, r, "")
			if err != nil {
				return nil, err
			}
			gto, err := activeGTO(r.Context(), a.db, w["id"])
			return gtoAtDepth(gto, depth), err
		})
	}
	a.handle("PUT /wells/{id}", operator, func(r *request) (any, error) {
		var in wellInput
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		w, err := findWell(r.Context(), a.db, r, "")
		if err != nil {
			return nil, err
		}
		set := M{"name": strings.TrimSpace(in.Name), "operator": trimmed(in.Operator), "description": describe(w["description"], in)}
		if number := trimmed(in.UWI); number != "" && number != str(w["api_number"]) {
			if err := freeNumber(r.Context(), a.db, number, w["id"]); err != nil {
				return nil, err
			}
			set["api_number"] = number
		}
		if w, err = change(r.Context(), a.db, "wells", "id", w["id"], set); err != nil {
			return nil, err
		}
		return wellView(w), nil
	})
	a.handle("POST /wells/{id}/start", operator, func(r *request) (out any, err error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		err = a.transaction(r.Context(), func(tx pgx.Tx) error {
			// One start at a time: two at once could otherwise both find no active well.
			if _, err := tx.Exec(r.Context(), "SELECT pg_advisory_xact_lock(hashtextextended('well-start', 0))"); err != nil {
				return err
			}
			other, err := one(r.Context(), tx, "SELECT 1 AS x FROM wells WHERE status='active' AND id<>$1", id)
			if err != nil {
				return err
			}
			if other != nil {
				return fail(400, "An active well already exists. Complete it first.")
			}
			w, err := change(r.Context(), tx, "wells", "id", id, M{"status": "active", "start_date": now(), "end_date": nil})
			if err == nil && w == nil {
				err = fail(404, "Well not found")
			}
			if err == nil {
				out = wellView(w)
			}
			return err
		})
		return out, err
	})
	a.handle("POST /wells/{id}/complete", operator, func(r *request) (out any, err error) {
		err = a.transaction(r.Context(), func(tx pgx.Tx) error {
			w, err := findWell(r.Context(), tx, r, " FOR UPDATE")
			if err != nil {
				return err
			}
			end := now()
			if err := closeAssignments(r.Context(), tx, w["id"], end); err != nil {
				return err
			}
			if w, err = change(r.Context(), tx, "wells", "id", w["id"], M{"status": "completed", "end_date": end}); err == nil {
				out = wellView(w)
			}
			return err
		})
		return out, err
	})
	a.handle("GET /wells/{id}/summary", anyUser, func(r *request) (any, error) {
		w, err := findWell(r.Context(), a.db, r, "")
		if err != nil {
			return nil, err
		}
		return wellSummary(w), nil
	})
	a.handle("GET /wells/{id}/report", anyUser, func(r *request) (any, error) {
		w, err := findWell(r.Context(), a.db, r, "")
		if err != nil {
			return nil, err
		}
		view, days, to := wellView(w), 0, utcText(w["end_date"])
		if w["start_date"] != nil {
			days = 1
		}
		if to == nil {
			to = iso(now())
		}
		return M{"well": view, "window": M{"from": view["startedAt"], "to": to, "elapsedHrs": view["summary"].(M)["durationHrs"], "days": days, "dayBoundary": "00:00"},
			"summary": view["summary"], "days": []any{}, "equipmentHealth": []any{}, "instruments": M{"overdue": 0}}, nil
	})
	a.handle("GET /wells/{id}/export", anyUser, func(r *request) (any, error) {
		w, err := findWell(r.Context(), a.db, r, "")
		if err != nil {
			return nil, err
		}
		view := wellView(w)
		name := strings.NewReplacer(" ", "_", "/", "-").Replace(or(str(w["name"]), "well"))
		text := func(v any) any { return or(str(v), "") }
		rows := [][]any{{"Well Name", w["name"]}, {"UWI/API", view["uwi"]}, {"Operator", view["operator"]}, {"Status", w["status"]}, {"Started", text(view["startedAt"])},
			{"Completed", text(view["completedAt"])}, {"Export Tier", r.text("tier", "archive")}, {"Duration (h)", view["summary"].(M)["durationHrs"]}}
		switch strings.ToLower(r.text("format", "xlsx")) {
		case "csv":
			return file{"text/csv", name + ".csv", csvBytes(nil, rows)}, nil
		case "json":
			return file{"application/json", name + ".json", []byte(jsonText(M{"well": view, "summary": view["summary"]}))}, nil
		}
		return file{xlsxType, name + ".xlsx", workbook([]any{"Field", "Value"}, rows)}, nil
	})
	// There is no separate archive in this edition: these answer "nothing here", as they always have.
	a.handle("GET /wells/archives", anyUser, func(*request) (any, error) { return []any{}, nil })
	a.handle("GET /wells/archive/describe", anyUser, func(r *request) (any, error) {
		return M{"bucket": r.text("bucket", ""), "from": nil, "to": nil, "signals": []any{}}, nil
	})
	a.handle("GET /wells/archive/data", anyUser, func(r *request) (any, error) {
		metrics := []string{}
		if m := r.text("metrics", ""); m != "" {
			metrics = strings.Split(m, ",")
		}
		var every any
		if e := r.text("every", ""); e != "" {
			every = e
		}
		return M{"rows": []any{}, "truncated": false, "bucket": r.text("bucket", ""), "metrics": metrics, "every": every}, nil
	})
	a.handle("GET /wells/archive/export", anyUser, func(r *request) (any, error) {
		kind, ending, format := "application/json", ".csv", strings.ToLower(r.text("format", "csv"))
		if format == "csv" {
			kind = "text/csv"
		} else if format == "json" {
			ending = ".json"
		}
		return file{kind, or(r.text("bucket", ""), "archive") + ending, []byte("time\n")}, nil
	})
	a.handle("POST /wells/import", operator, func(*request) (any, error) {
		return M{"bucket": "", "rows": 0, "rowsSkipped": 0, "pointsWritten": 0}, nil
	})
}
