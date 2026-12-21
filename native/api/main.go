package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type server struct {
	db       *pgxpool.Pool
	secret   string
	python   *url.URL
	history  *url.URL
	latest   map[string]any
	latestAt time.Time
	latestMu sync.Mutex
	hub      realtimeHub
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
	pythonURL, err := url.Parse(envOr("PYTHON_API_URL", "http://127.0.0.1:18012"))
	if err != nil {
		log.Fatal(err)
	}
	historyURL, err := url.Parse(envOr("ANALYTICS_GO_URL", "http://127.0.0.1:18010"))
	if err != nil {
		log.Fatal(err)
	}
	srv := &server{db: pool, secret: secret, python: pythonURL, history: historyURL}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", srv.health)
	mux.HandleFunc("/routes", srv.routes)
	mux.HandleFunc("/auth/login", srv.login)
	mux.HandleFunc("/auth/register", srv.register)
	mux.HandleFunc("/auth/users", srv.users)
	mux.HandleFunc("/auth/users/", srv.deleteUser)
	mux.HandleFunc("/auth/verify-pin", srv.verifyPin)
	mux.HandleFunc("/preferences/", srv.preference)
	mux.HandleFunc("/rig/latest", srv.auth(srv.latestRig))
	mux.HandleFunc("/rig/sensors", srv.auth(srv.latestRig))
	mux.HandleFunc("/rig/field-registry", srv.auth(srv.fieldRegistry))
	mux.HandleFunc("/rig/history", srv.auth(srv.proxyHistory))
	mux.HandleFunc("/rig/history-range", srv.auth(srv.proxyHistory))
	mux.HandleFunc("/rig/series", srv.auth(srv.proxyHistory))
	mux.HandleFunc("/wells", srv.wells)
	mux.HandleFunc("/wells/", srv.wells)
	mux.HandleFunc("/messages", srv.messages)
	mux.HandleFunc("/messages/", srv.messages)
	mux.HandleFunc("/modbus-config", srv.modbusConfig)
	mux.HandleFunc("/modbus-config/", srv.modbusConfig)
	mux.HandleFunc("/ws/realtime", srv.realtime)
	mux.HandleFunc("/ws/stats", srv.wsStats)
	mux.HandleFunc("/", srv.proxyPython)
	addr := "127.0.0.1:" + envOr("API_PORT", "8000")
	log.Printf("Go API listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, srv.cors(mux)))
}

func (s *server) cors(next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, origin := range strings.Split(envOr("CORS_ORIGINS", "http://localhost:3001,http://127.0.0.1:3001,http://localhost:8081,http://127.0.0.1:8081"), ",") {
		allowed[strings.TrimSpace(origin)] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if allowed[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "live_mode": os.Getenv("LIVE_MODE") == "true", "server": "go-api"})
}

func (s *server) routes(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"server": "go-api",
		"native": []string{
			"/health", "/auth/login", "/auth/register", "/auth/users", "/auth/verify-pin",
			"/preferences/{key}", "/rig/latest", "/rig/sensors", "/rig/field-registry",
			"/rig/history", "/rig/history-range", "/rig/series",
			"/wells", "/wells/active", "/wells/service-types", "/wells/{id}", "/wells/{id}/start", "/wells/{id}/summary",
			"/messages", "/messages/{id}/ack", "/messages/{id}/reply",
			"/modbus-config", "/modbus-config/status", "/ws/realtime", "/ws/stats",
		},
		"forwarded": "Analytics classification, WITSML, cameras, power plant, gas skid, exports, mud pumps, BOP and remaining well programme routes stay on the internal Python worker.",
	})
}

func (s *server) auth(next func(http.ResponseWriter, *http.Request, string, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		username, role, ok := verifyHS256(token, s.secret)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
			return
		}
		var storedRole string
		err := s.db.QueryRow(r.Context(), "SELECT role FROM users WHERE username = $1", username).Scan(&storedRole)
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
			return
		}
		if role == "" {
			role = storedRole
		}
		next(w, r, username, role)
	}
}

func (s *server) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
		return
	}
	if err := r.ParseMultipartForm(1 << 20); err != nil && err != http.ErrNotMultipart {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid login form"})
		return
	}
	if err := r.ParseForm(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid login form"})
		return
	}
	username := r.Form.Get("username")
	password := r.Form.Get("password")
	var hash, role string
	err := s.db.QueryRow(r.Context(), "SELECT hashed_password, role FROM users WHERE username = $1", username).Scan(&hash, &role)
	if err != nil || !verifyPasslib(password, hash) {
		w.Header().Set("WWW-Authenticate", "Bearer")
		writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Incorrect username or password"})
		return
	}
	token, err := signHS256(username, role, s.secret, 24*time.Hour)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": "Could not create token"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token": token, "token_type": "bearer", "username": username, "role": role,
	})
}

func (s *server) preference(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimPrefix(r.URL.Path, "/preferences/")
	if key == "" || strings.Contains(key, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Not found"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		var raw *string
		err := s.db.QueryRow(r.Context(), "SELECT value FROM system_preferences WHERE key = $1", key).Scan(&raw)
		if err != nil || raw == nil {
			writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": nil})
			return
		}
		var decoded any
		if json.Unmarshal([]byte(*raw), &decoded) != nil {
			writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": *raw})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": decoded})
	case http.MethodPost:
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if _, _, ok := verifyHS256(token, s.secret); !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
			return
		}
		var value any
		if json.NewDecoder(r.Body).Decode(&value) != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid preference"})
			return
		}
		encoded, _ := json.Marshal(value)
		_, err := s.db.Exec(r.Context(), `
			INSERT INTO system_preferences (key, value, updated_at) VALUES ($1, $2, now())
			ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, key, string(encoded))
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": value})
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
	}
}

func (s *server) latestRig(w http.ResponseWriter, r *http.Request, _ string, _ string) {
	payload, err := s.cachedLatest(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *server) fieldRegistry(w http.ResponseWriter, _ *http.Request, _ string, _ string) {
	raw, err := os.ReadFile(envOr("FIELD_REGISTRY_PATH", "field_registry.json"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": "Field registry is unavailable"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (s *server) activeWell(w http.ResponseWriter, r *http.Request, _ string, _ string) {
	var id int
	var name, api, operator, status string
	var description *string
	var start, end *time.Time
	err := s.db.QueryRow(r.Context(), `
		SELECT id, name, COALESCE(api_number, ''), COALESCE(operator, ''), status, description, start_date, end_date
		FROM wells WHERE status = 'active' ORDER BY start_date DESC NULLS LAST LIMIT 1`).Scan(
		&id, &name, &api, &operator, &status, &description, &start, &end)
	if err != nil {
		writeJSON(w, http.StatusOK, nil)
		return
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
	writeJSON(w, http.StatusOK, map[string]any{
		"id": id, "name": name, "uwi": api, "field": text("field"), "operator": operator,
		"rig": text("rig"), "location": text("location"), "country": text("country"),
		"serviceType": text("serviceType"), "jobNo": text("jobNo"), "objective": text("objective"),
		"companyMan": text("companyMan"), "toolpusher": text("toolpusher"), "plannedTdM": meta["plannedTdM"],
		"spudDate": text("spudDate"), "status": status, "startedAt": start, "completedAt": end,
		"startedBy": "", "summary": map[string]any{},
	})
}

func (s *server) proxyHistory(w http.ResponseWriter, r *http.Request, _ string, _ string) {
	s.proxyTo(s.history, w, r, true)
}

func (s *server) proxyPython(w http.ResponseWriter, r *http.Request) {
	s.proxyTo(s.python, w, r, false)
}

func (s *server) proxyTo(target *url.URL, w http.ResponseWriter, r *http.Request, fallbackPython bool) {
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		if fallbackPython {
			s.proxyPython(w, r)
			return
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"detail": "API worker unavailable"})
	}
	proxy.ServeHTTP(w, r)
}
