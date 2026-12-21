package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

var metricRE = regexp.MustCompile(`^[A-Za-z0-9_ ./%()#+:\-]+$`)

type server struct {
	db         *pgxpool.Pool
	secret     string
	historian  string
	httpClient *http.Client
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func databaseURL() string {
	raw := envOr("DATABASE_URL", "postgresql://lume@127.0.0.1:5432/rig_manager")
	raw = strings.Replace(raw, "postgresql+psycopg2://", "postgresql://", 1)
	return strings.Replace(raw, "postgresql+psycopg://", "postgresql://", 1)
}

func main() {
	secret := os.Getenv("JWT_SECRET")
	if secret == "" {
		log.Fatal("JWT_SECRET is required")
	}
	pool, err := pgxpool.New(context.Background(), databaseURL())
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	srv := &server{
		db:         pool,
		secret:     secret,
		historian:  envOr("HISTORIAN_URL", "http://127.0.0.1:18011"),
		httpClient: &http.Client{Timeout: 60 * time.Second},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "service": "go-analyticsd"})
	})
	mux.HandleFunc("/rig/history", srv.auth(srv.history))
	mux.HandleFunc("/rig/history-range", srv.auth(srv.historyRange))
	mux.HandleFunc("/rig/series", srv.auth(srv.series))
	addr := "127.0.0.1:" + envOr("ANALYTICS_GO_PORT", "18010")
	log.Printf("Go analytics API listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}

func (s *server) auth(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		token := strings.TrimPrefix(header, "Bearer ")
		username, ok := verifyHS256(token, s.secret)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
			return
		}
		var exists bool
		err := s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM users WHERE username = $1)", username).Scan(&exists)
		if err != nil || !exists {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
			return
		}
		next(w, r, username)
	}
}

func verifyHS256(token, secret string) (string, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(parts[0] + "." + parts[1]))
	expected := mac.Sum(nil)
	got, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(expected, got) {
		return "", false
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", false
	}
	var claims struct {
		Sub string  `json:"sub"`
		Exp float64 `json:"exp"`
	}
	if json.Unmarshal(payload, &claims) != nil || claims.Sub == "" {
		return "", false
	}
	if claims.Exp > 0 && time.Now().Unix() > int64(claims.Exp) {
		return "", false
	}
	return claims.Sub, true
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func parseMetrics(raw string) []string {
	if raw == "" {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	for _, part := range strings.Split(raw, ",") {
		metric := strings.TrimSpace(part)
		if metric == "" || seen[metric] || !metricRE.MatchString(metric) {
			continue
		}
		seen[metric] = true
		out = append(out, metric)
	}
	return out
}

func expandFields(selected []string, mappings map[string]string) []string {
	if len(selected) == 0 {
		return nil
	}
	expanded := map[string]bool{}
	for _, metric := range selected {
		expanded[metric] = true
		if target, ok := edrAliases[metric]; ok {
			expanded[target] = true
		}
	}
	for source, target := range mappings {
		if expanded[target] {
			expanded[source] = true
		}
	}
	out := make([]string, 0, len(expanded))
	for key := range expanded {
		out = append(out, key)
	}
	return out
}

func (s *server) mappings(ctx context.Context) (map[string]string, map[string]string, error) {
	rows, err := s.db.Query(ctx, `
		SELECT r.field_name
		FROM modbus_registers r
		JOIN modbus_devices d ON d.id = r.device_id
		WHERE d.device_type = 'daq10'`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	roles := map[string]string{
		"WOH": "HookLoad", "WOB": "WeightOnBit", "PUMP1": "SPM1", "MP1_SPM": "SPM1", "PUMP2": "SPM2", "MP2_SPM": "SPM2",
		"STROKES1": "PumpStrokes1", "STROKES2": "PumpStrokes2", "STP_PRS": "StandpipePressure", "TOT_STRK": "TotalStrokes",
		"TOT_SPM": "TotalSPM", "RPM": "RPM", "TORQUE": "Torque", "TONG_TRQ": "Pipe Torque", "ROP": "ROP",
		"Depth": "Depth", "DEPTH": "Depth", "BitDepth": "BitDepth", "BITDEPTH": "BitDepth", "BH": "BlockPosition",
		"FLOW_RT": "FlowRate", "FLOW_IN": "FlowRate", "FLOW_OUT": "FlowOutPercent", "TANK_1": "PitVolume1",
		"TANK_2": "PitVolume2", "TANK_3": "PitVolume3", "TRIP_TNK": "TripTank1", "TOTAL_VOL": "TotalVolume",
		"GAIN_LSS": "GainLoss", "SLIPS_STAT": "SLIPS_STAT",
	}
	mappings := map[string]string{}
	for rows.Next() {
		var field string
		if err := rows.Scan(&field); err != nil {
			return nil, nil, err
		}
		if role, ok := roles[field]; ok {
			mappings[field] = role
		}
	}
	return mappings, map[string]string{}, rows.Err()
}

func rangeStart(rangeStr string, now time.Time) time.Time {
	re := regexp.MustCompile(`^-?([0-9]+)([smhdwy])$`)
	match := re.FindStringSubmatch(rangeStr)
	if match == nil {
		return now.Add(-5 * time.Minute)
	}
	value, _ := strconv.Atoi(match[1])
	seconds := map[string]int{"s": 1, "m": 60, "h": 3600, "d": 86400, "w": 604800, "y": 31536000}[match[2]]
	return now.Add(-time.Duration(value*seconds) * time.Second)
}

func bucketSeconds(span float64) int {
	switch {
	case span <= 5*60:
		return 0
	case span <= 15*60:
		return 3
	case span <= 60*60:
		return 10
	case span <= 6*60*60:
		return 30
	case span <= 24*60*60:
		return 120
	case span <= 3*24*60*60:
		return 600
	case span <= 7*24*60*60:
		return 1800
	case span <= 30*24*60*60:
		return 7200
	case span <= 90*24*60*60:
		return 21600
	default:
		return 43200
	}
}

func bucketForPoints(span float64, bucket, points int) int {
	if points <= 0 || span <= 0 {
		return bucket
	}
	raw := 0.5
	step := float64(bucket)
	if bucket == 0 {
		step = raw
	}
	if span/step <= float64(points) {
		return bucket
	}
	for _, candidate := range []int{3, 10, 30, 120, 600, 1800, 7200, 21600, 43200} {
		if candidate > bucket && span/float64(candidate) <= float64(points) {
			return candidate
		}
	}
	return 43200
}

func bucketForBuckets(span float64, target int) int {
	base := bucketSeconds(span)
	if base == 0 || target <= 0 || span <= 0 {
		return base
	}
	need := int(math.Ceil(span / float64(target)))
	if need > base {
		return need
	}
	return base
}

func pointsArg(raw string) int {
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return 0
	}
	if n > 4000 {
		return 4000
	}
	return n
}

type reduceReply struct {
	Rows []map[string]any `json:"rows"`
}

func (s *server) reduce(start, stop time.Time, fields []string, bucket int, mode string) ([]map[string]any, error) {
	body, _ := json.Marshal(map[string]any{
		"start": float64(start.UnixNano()) / 1e9, "stop": float64(stop.UnixNano()) / 1e9,
		"fields": fields, "bucket": bucket, "mode": mode,
	})
	resp, err := s.httpClient.Post(s.historian+"/reduce", "application/json", strings.NewReader(string(body)))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	payload, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("historian %s", payload)
	}
	var reply reduceReply
	if err := json.Unmarshal(payload, &reply); err != nil {
		return nil, err
	}
	return reply.Rows, nil
}

func historyRows(reduced []map[string]any, bucket int, mappings map[string]string, selected, queried []string) []map[string]any {
	grouped := map[int64]map[string]any{}
	order := []int64{}
	for _, item := range reduced {
		bucketEpoch := int64(item["bucket"].(float64))
		row, ok := grouped[bucketEpoch]
		if !ok {
			stamp := time.Unix(bucketEpoch, 0).UTC().Format(time.RFC3339)
			row = map[string]any{"time": stamp, "_sample_interval_ms": bucket * 1000}
			grouped[bucketEpoch] = row
			order = append(order, bucketEpoch)
		}
		field, _ := item["field"].(string)
		row[field] = item["value"]
	}
	out := make([]map[string]any, 0, len(order))
	for _, bucketEpoch := range order {
		row := grouped[bucketEpoch]
		applyMappings(row, mappings)
		convertRow(row)
		out = append(out, trimRow(row, selected, queried))
	}
	return out
}

func rawHistoryRows(samples []map[string]any, mappings map[string]string, selected, queried []string) []map[string]any {
	grouped := map[int64]map[string]any{}
	order := []int64{}
	for _, sample := range samples {
		stamp := int64(sample["t"].(float64) * 1000)
		row, ok := grouped[stamp]
		if !ok {
			row = map[string]any{
				"time": time.UnixMilli(stamp).UTC().Format(time.RFC3339Nano),
				"_sample_interval_ms": 0,
			}
			grouped[stamp] = row
			order = append(order, stamp)
		}
		field, _ := sample["field"].(string)
		row[field] = sample["value"]
	}
	out := make([]map[string]any, 0, len(order))
	for _, stamp := range order {
		row := grouped[stamp]
		applyMappings(row, mappings)
		convertRow(row)
		out = append(out, trimRow(row, selected, queried))
	}
	return out
}

func (s *server) historyWindow(w http.ResponseWriter, r *http.Request, start, stop time.Time) {
	selected := parseMetrics(r.URL.Query().Get("metrics"))
	mappings, _, err := s.mappings(r.Context())
	if err != nil {
		writeJSON(w, 500, map[string]any{"detail": err.Error()})
		return
	}
	queried := expandFields(selected, mappings)
	points := pointsArg(r.URL.Query().Get("points"))
	span := stop.Sub(start).Seconds()
	bucket := bucketSeconds(span)
	if points > 0 {
		bucket = bucketForPoints(span, bucket, points)
	}
	var rows []map[string]any
	if bucket == 0 {
		samples, err := s.reduce(start, stop, queried, 0, "raw")
		if err != nil {
			writeJSON(w, 502, map[string]any{"detail": err.Error()})
			return
		}
		rows = rawHistoryRows(samples, mappings, selected, queried)
	} else {
		reduced, err := s.reduce(start, stop, queried, bucket, "average")
		if err != nil {
			writeJSON(w, 502, map[string]any{"detail": err.Error()})
			return
		}
		rows = historyRows(reduced, bucket, mappings, selected, queried)
	}
	writeJSON(w, 200, rows)
}

func (s *server) history(w http.ResponseWriter, r *http.Request, _ string) {
	now := time.Now().UTC()
	rangeStr := r.URL.Query().Get("range")
	if rangeStr == "" {
		rangeStr = "-5m"
	}
	s.historyWindow(w, r, rangeStart(rangeStr, now), now)
}

func (s *server) historyRange(w http.ResponseWriter, r *http.Request, _ string) {
	startRaw, stopRaw := r.URL.Query().Get("start"), r.URL.Query().Get("stop")
	if startRaw == "" || stopRaw == "" {
		writeJSON(w, 200, []any{})
		return
	}
	start, err1 := time.Parse(time.RFC3339, startRaw)
	stop, err2 := time.Parse(time.RFC3339, stopRaw)
	if err1 != nil || err2 != nil {
		writeJSON(w, 400, map[string]any{"detail": "start and stop must be RFC3339"})
		return
	}
	s.historyWindow(w, r, start.UTC(), stop.UTC())
}

func envelopeMarks(rows []map[string]any, metric string) [][2]float64 {
	type mark struct{ t, v float64 }
	var marks []mark
	for _, row := range rows {
		if row["field"] != metric {
			continue
		}
		lowT, _ := row["tmin"].(float64)
		lowV, _ := row["vmin"].(float64)
		highT, _ := row["tmax"].(float64)
		highV, _ := row["vmax"].(float64)
		if lowT <= highT {
			marks = append(marks, mark{lowT, lowV})
			if lowT != highT || lowV != highV {
				marks = append(marks, mark{highT, highV})
			}
		} else {
			marks = append(marks, mark{highT, highV}, mark{lowT, lowV})
		}
	}
	returnMarks := make([][2]float64, 0, len(marks))
	for _, item := range marks {
		returnMarks = append(returnMarks, [2]float64{item.t, item.v})
	}
	return returnMarks
}

func gapRanges(present map[int64]bool, t0, t1 float64, step int) [][]int64 {
	if step == 0 {
		return [][]int64{}
	}
	var gaps [][]int64
	var run *int64
	first := int64(math.Floor(t0/float64(step))) * int64(step)
	for edge := first; edge <= int64(t1)+int64(step); edge += int64(step) {
		if present[edge] {
			if run != nil {
				gaps = append(gaps, []int64{*run * 1000, edge * 1000})
				run = nil
			}
		} else if run == nil {
			value := edge
			run = &value
		}
	}
	if run != nil {
		gaps = append(gaps, []int64{*run * 1000, int64(t1 * 1000)})
	}
	out := [][]int64{}
	for _, gap := range gaps {
		if gap[1]-gap[0] > int64(1500*step) {
			out = append(out, gap)
		}
	}
	return out
}

func (s *server) series(w http.ResponseWriter, r *http.Request, _ string) {
	selected := parseMetrics(r.URL.Query().Get("metrics"))
	if len(selected) == 0 {
		writeJSON(w, 200, map[string]any{"error": "metrics is required"})
		return
	}
	mappings, units, err := s.mappings(r.Context())
	if err != nil {
		writeJSON(w, 500, map[string]any{"detail": err.Error()})
		return
	}
	queried := expandFields(selected, mappings)
	now := time.Now().UTC()
	start, stop := rangeStart(r.URL.Query().Get("range"), now), now
	if r.URL.Query().Get("range") == "" && r.URL.Query().Get("start") == "" {
		start = rangeStart("-1h", now)
	}
	if r.URL.Query().Get("start") != "" && r.URL.Query().Get("stop") != "" {
		var err1, err2 error
		start, err1 = time.Parse(time.RFC3339, r.URL.Query().Get("start"))
		stop, err2 = time.Parse(time.RFC3339, r.URL.Query().Get("stop"))
		if err1 != nil || err2 != nil || !stop.After(start) {
			writeJSON(w, 200, map[string]any{"error": "start must be before stop"})
			return
		}
	}
	want := pointsArg(r.URL.Query().Get("points"))
	if want == 0 {
		want = 600
	}
	span := stop.Sub(start).Seconds()
	bucket := bucketForBuckets(span, max(1, want/2))
	series := map[string]any{}
	present := map[string]map[int64]bool{}
	if bucket == 0 {
		samples, err := s.reduce(start, stop, queried, 0, "raw")
		if err != nil {
			writeJSON(w, 502, map[string]any{"detail": err.Error()})
			return
		}
		rows := rawHistoryRows(samples, mappings, selected, queried)
		for _, metric := range selected {
			points := [][]any{}
			for _, row := range rows {
				value, ok := number(row, metric)
				stamp, _ := row["time"].(string)
				if !ok || stamp == "" {
					continue
				}
				parsed, err := time.Parse(time.RFC3339Nano, stamp)
				if err != nil {
					continue
				}
				points = append(points, []any{parsed.UnixMilli(), value})
			}
			series[metric] = map[string]any{"points": points, "samples": len(points), "reduced": false}
		}
	} else {
		env, err := s.reduce(start, stop, queried, bucket, "envelope")
		if err != nil {
			writeJSON(w, 502, map[string]any{"detail": err.Error()})
			return
		}
		for _, row := range env {
			field, _ := row["field"].(string)
			bucketEpoch := int64(row["bucket"].(float64))
			if present[field] == nil {
				present[field] = map[int64]bool{}
			}
			present[field][bucketEpoch] = true
		}
		for _, metric := range selected {
			marks := envelopeMarks(env, metric)
			points := [][]any{}
			for _, mark := range marks {
				row := map[string]any{"time": time.Unix(int64(mark[0]), 0).UTC().Format(time.RFC3339), metric: mark[1]}
				applyMappings(row, mappings)
				convertRow(row)
				if value, ok := number(row, metric); ok {
					points = append(points, []any{int64(mark[0] * 1000), value})
				}
			}
			series[metric] = map[string]any{"points": points, "samples": len(points), "reduced": true}
		}
	}
	for _, metric := range selected {
		info, _ := series[metric].(map[string]any)
		if info == nil {
			info = map[string]any{"points": []any{}, "samples": 0, "reduced": bucket != 0}
		}
		info["gaps"] = gapRanges(present[metric], float64(start.Unix()), float64(stop.Unix()), bucket)
		info["unit"] = units[metric+"_UNIT"]
		series[metric] = info
	}
	writeJSON(w, 200, map[string]any{
		"start": float64(start.UnixNano()) / 1e9, "stop": float64(stop.UnixNano()) / 1e9,
		"bucket_s": bucket, "max_points": want, "server_time": float64(time.Now().UnixNano()) / 1e9,
		"series": series,
	})
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}
