package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var wellServiceTypes = []string{"Drilling", "Workover", "Completion", "Fishing", "Well Control", "Cementing", "Logging", "Testing"}

type wellPayload struct {
	Name        string   `json:"name"`
	UWI         string   `json:"uwi"`
	Field       string   `json:"field"`
	Operator    string   `json:"operator"`
	Rig         string   `json:"rig"`
	Location    string   `json:"location"`
	Country     string   `json:"country"`
	ServiceType string   `json:"serviceType"`
	JobNo       string   `json:"jobNo"`
	Objective   string   `json:"objective"`
	CompanyMan  string   `json:"companyMan"`
	Toolpusher  string   `json:"toolpusher"`
	PlannedTdM  *float64 `json:"plannedTdM"`
	SpudDate    string   `json:"spudDate"`
}

func (s *server) wells(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/wells")
	path = strings.Trim(path, "/")
	native := path == "" || path == "active" || path == "service-types" || strings.HasSuffix(path, "/start") || strings.HasSuffix(path, "/summary") || (!strings.Contains(path, "/") && r.Method == http.MethodPut)
	if native {
		if _, _, ok := s.requireUser(w, r); !ok {
			return
		}
	}
	switch {
	case path == "" && (r.Method == http.MethodGet || r.Method == http.MethodPost):
		s.wellCollection(w, r)
	case path == "active" && r.Method == http.MethodGet:
		s.activeWell(w, r, "", "")
	case path == "service-types" && r.Method == http.MethodGet:
		writeJSON(w, http.StatusOK, wellServiceTypes)
	case strings.HasSuffix(path, "/start") && r.Method == http.MethodPost:
		s.startWell(w, r, strings.TrimSuffix(path, "/start"))
	case strings.HasSuffix(path, "/summary") && r.Method == http.MethodGet:
		s.wellSummary(w, r, strings.TrimSuffix(path, "/summary"))
	case !strings.Contains(path, "/") && r.Method == http.MethodPut:
		s.updateWell(w, r, path)
	default:
		s.proxyPython(w, r)
	}
}

func (s *server) wellCollection(w http.ResponseWriter, r *http.Request) {
	_, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		rows, err := s.db.Query(r.Context(), `
			SELECT id, name, COALESCE(api_number, ''), COALESCE(operator, ''), status, description, start_date, end_date
			FROM wells ORDER BY start_date DESC NULLS LAST, id DESC`)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		defer rows.Close()
		out := []map[string]any{}
		for rows.Next() {
			item, err := scanWell(rows)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
				return
			}
			out = append(out, item)
		}
		writeJSON(w, http.StatusOK, out)
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	var payload wellPayload
	if json.NewDecoder(r.Body).Decode(&payload) != nil || strings.TrimSpace(payload.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid well"})
		return
	}
	apiNumber := strings.TrimSpace(payload.UWI)
	if apiNumber == "" {
		base := strings.ReplaceAll(strings.TrimSpace(payload.Name), " ", "-")
		if base == "" {
			base = "WELL"
		}
		apiNumber = base + "-" + time.Now().UTC().Format("20060102150405")
	}
	var exists bool
	_ = s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM wells WHERE api_number = $1)", apiNumber).Scan(&exists)
	if exists {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "A well with this UWI/API already exists"})
		return
	}
	blob, _ := json.Marshal(wellMeta(nil, payload))
	var id int
	err := s.db.QueryRow(r.Context(), `
		INSERT INTO wells (name, api_number, operator, status, start_date, description)
		VALUES ($1, $2, $3, 'planned', now(), $4) RETURNING id`,
		strings.TrimSpace(payload.Name), apiNumber, strings.TrimSpace(payload.Operator), string(blob)).Scan(&id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	item, err := s.loadWell(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *server) updateWell(w http.ResponseWriter, r *http.Request, idRaw string) {
	_, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	id, err := strconv.Atoi(idRaw)
	if err != nil {
		s.proxyPython(w, r)
		return
	}
	var payload wellPayload
	if json.NewDecoder(r.Body).Decode(&payload) != nil || strings.TrimSpace(payload.Name) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid well"})
		return
	}
	var currentAPI string
	var description *string
	if err := s.db.QueryRow(r.Context(), "SELECT COALESCE(api_number, ''), description FROM wells WHERE id = $1", id).Scan(&currentAPI, &description); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Well not found"})
		return
	}
	apiNumber := strings.TrimSpace(payload.UWI)
	if apiNumber != "" && apiNumber != currentAPI {
		var exists bool
		_ = s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM wells WHERE api_number = $1 AND id <> $2)", apiNumber, id).Scan(&exists)
		if exists {
			writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "A well with this UWI/API already exists"})
			return
		}
		currentAPI = apiNumber
	}
	blob, _ := json.Marshal(wellMeta(description, payload))
	_, err = s.db.Exec(r.Context(), `UPDATE wells SET name = $1, operator = $2, api_number = $3, description = $4 WHERE id = $5`,
		strings.TrimSpace(payload.Name), strings.TrimSpace(payload.Operator), currentAPI, string(blob), id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	item, err := s.loadWell(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *server) startWell(w http.ResponseWriter, r *http.Request, idRaw string) {
	_, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	id, err := strconv.Atoi(idRaw)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Well not found"})
		return
	}
	var other int
	err = s.db.QueryRow(r.Context(), "SELECT id FROM wells WHERE status = 'active' AND id <> $1 LIMIT 1", id).Scan(&other)
	if err == nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "An active well already exists. Complete it first."})
		return
	}
	tag, err := s.db.Exec(r.Context(), "UPDATE wells SET status = 'active', start_date = now(), end_date = NULL WHERE id = $1", id)
	if err != nil || tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Well not found"})
		return
	}
	item, err := s.loadWell(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *server) wellSummary(w http.ResponseWriter, r *http.Request, idRaw string) {
	if _, _, ok := s.requireUser(w, r); !ok {
		return
	}
	id, err := strconv.Atoi(idRaw)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Well not found"})
		return
	}
	item, err := s.loadWell(r, id)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Well not found"})
		return
	}
	writeJSON(w, http.StatusOK, item["summary"])
}

type wellScanner interface {
	Scan(dest ...any) error
}

func scanWell(row wellScanner) (map[string]any, error) {
	var id int
	var name, api, operator, status string
	var description *string
	var start, end *time.Time
	if err := row.Scan(&id, &name, &api, &operator, &status, &description, &start, &end); err != nil {
		return nil, err
	}
	meta := map[string]any{}
	if description != nil && *description != "" {
		_ = json.Unmarshal([]byte(*description), &meta)
	}
	text := func(key string) string {
		if value, ok := meta[key].(string); ok {
			return value
		}
		return ""
	}
	return map[string]any{
		"id": id, "name": name, "uwi": api, "field": text("field"), "operator": operator,
		"rig": text("rig"), "location": text("location"), "country": text("country"),
		"serviceType": text("serviceType"), "jobNo": text("jobNo"), "objective": text("objective"),
		"companyMan": text("companyMan"), "toolpusher": text("toolpusher"), "plannedTdM": meta["plannedTdM"],
		"spudDate": text("spudDate"), "status": status, "startedAt": isoUTC(start), "completedAt": isoUTC(end),
		"startedBy": "", "summary": wellSummary(status, start, end),
	}, nil
}

func (s *server) loadWell(r *http.Request, id int) (map[string]any, error) {
	row := s.db.QueryRow(r.Context(), `
		SELECT id, name, COALESCE(api_number, ''), COALESCE(operator, ''), status, description, start_date, end_date
		FROM wells WHERE id = $1`, id)
	return scanWell(row)
}

func wellMeta(existing *string, payload wellPayload) map[string]any {
	meta := map[string]any{}
	if existing != nil && *existing != "" {
		_ = json.Unmarshal([]byte(*existing), &meta)
	}
	meta["field"] = payload.Field
	meta["rig"] = payload.Rig
	meta["location"] = payload.Location
	meta["country"] = payload.Country
	meta["serviceType"] = payload.ServiceType
	meta["jobNo"] = payload.JobNo
	meta["objective"] = payload.Objective
	meta["companyMan"] = payload.CompanyMan
	meta["toolpusher"] = payload.Toolpusher
	meta["plannedTdM"] = payload.PlannedTdM
	meta["spudDate"] = payload.SpudDate
	return meta
}

func wellSummary(status string, start, end *time.Time) map[string]any {
	seconds := 0
	if start != nil {
		stop := time.Now().UTC()
		if end != nil {
			stop = end.UTC()
		}
		seconds = int(stop.Sub(start.UTC()).Seconds())
		if seconds < 0 {
			seconds = 0
		}
	}
	productive := 0
	if status == "active" {
		productive = seconds
	}
	return map[string]any{
		"durationHrs": float64(int(float64(seconds)/36.0+0.5)) / 100,
		"productiveSec": productive, "nptSec": 0, "joints": 0,
		"depthProgress": 0.0, "depthStart": 0.0, "depthEnd": 0.0,
		"operations": 0, "maintenance": 0,
		"consumption": map[string]any{"dieselLitres": nil, "source": "unavailable"},
	}
}

func isoUTC(value *time.Time) any {
	if value == nil {
		return nil
	}
	return value.UTC().Format(time.RFC3339Nano)
}
