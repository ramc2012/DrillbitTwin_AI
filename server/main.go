// The DrillBit Twin server: serves the screens, answers the API, sends the live readings, and passes on to the Python
// backend whatever has not been moved here yet.
package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type app struct {
	db          *pgxpool.Pool
	secret      []byte
	mux         *http.ServeMux
	live        *gateway
	python      *httputil.ReverseProxy
	origin      string // the Python backend's address
	env         string
	store       *store
	engine      *engine
	latest      latestCache
	plant       plantJob
	camerasWork *cameraWork
	pages       pageCache
	uplink      *uplink    // nil while the Python backend does the upload
	collecting  sync.Mutex // one writer of the collector's configuration at a time
}

func setting(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func newApp(db *pgxpool.Pool, secret, backend string) *app {
	a := &app{db: db, secret: []byte(secret), mux: http.NewServeMux(), env: strings.ToLower(setting("ENV", "development")), origin: backend, engine: &engine{path: enginePath()}}
	a.store = newStore(db, a.engine)
	a.live = &gateway{hub: newHub(), secret: a.secret, upstream: strings.Replace(backend, "http", "ws", 1) + "/ws/realtime", retry: time.Second}
	target, err := url.Parse(backend)
	if err != nil {
		log.Fatalf("backend address: %v", err)
	}
	a.python = &httputil.ReverseProxy{
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(target)
			p.Out.Host = p.In.Host
			p.Out.Header.Set("X-Real-IP", address(p.In)) // always overwritten: a client cannot claim another address
			p.Out.Header.Del("Accept-Encoding")
		},
		Transport:     &http.Transport{DialContext: (&net.Dialer{Timeout: 2 * time.Second}).DialContext, MaxIdleConnsPerHost: 32, IdleConnTimeout: 4 * time.Second, ResponseHeaderTimeout: 120 * time.Second},
		FlushInterval: -1,
		ErrorLog:      log.New(quiet{}, "", 0),
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if r.Context().Err() == nil {
				log.Printf("%s %s: backend: %v", r.Method, r.URL.Path, err)
				reply(w, r, 502, M{"detail": "This part of the application is restarting. Please try again in a moment."})
			}
		},
	}
	a.mux.Handle("/", a.python)
	a.accounts()
	a.preferences()
	a.wells()
	a.rig()
	a.plantRoutes()
	a.skid()
	a.pumps()
	a.messages()
	a.deviceRoutes()
	a.commands()
	a.cameras()
	a.analyticsRoutes()
	a.uplinkRoutes()
	return a
}

// enginePath is the calculation process: named by ENGINE, or beside this program. Empty when it is not installed.
func enginePath() string {
	name := os.Getenv("ENGINE")
	if name == "" {
		self, err := os.Executable()
		if err != nil {
			return ""
		}
		name = filepath.Join(filepath.Dir(self), "drillbit_engine"+filepath.Ext(self))
	}
	if info, err := os.Stat(name); err != nil || info.IsDir() {
		return ""
	}
	return name
}

// askPython fetches one answer from the Python backend with the signed-in user's own token.
func (a *app) askPython(r *request, uri string) ([]byte, error) {
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, a.origin+uri, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	res, err := a.python.Transport.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the backend answered %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, maxBody))
}

type quiet struct{}

func (quiet) Write(p []byte) (int, error) { return len(p), nil }

func address(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// handler is the whole web address space, the same one nginx used to serve.
func (a *app) handler(webroot string) http.Handler {
	api := a.crossOrigin(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store") // readings, history and sign-in replies are never reused
		a.mux.ServeHTTP(w, r)
	}))
	front := http.NewServeMux()
	front.Handle("/api/", http.StripPrefix("/api", api))
	front.HandleFunc("GET /ws/realtime", a.live.serveScreen)
	front.Handle("/ws/", a.mux)
	for _, direct := range []string{"/messages/incoming", "/messages/receive", "/central-messages", "/central-messages/incoming"} {
		front.Handle(direct, api) // the central server posts to these without /api
	}
	front.HandleFunc("GET /health/server", func(w http.ResponseWriter, r *http.Request) {
		state := M(a.live.hub.stats())
		state["history_engine"] = a.engine.state()
		reply(w, r, 200, state)
	})
	front.Handle("/", screens(webroot))
	return compress(front)
}

// screens serves the built pages. Unknown addresses open the application, which has its own routes.
func screens(webroot string) http.Handler {
	root, err := os.OpenRoot(webroot)
	if err != nil {
		log.Printf("pages not available: %v", err)
		return http.NotFoundHandler()
	}
	files := http.FileServerFS(root.FS())
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		info, err := root.Stat(name)
		found := name != "" && err == nil && !info.IsDir()
		hashed := strings.HasPrefix(name, "static/") || strings.HasPrefix(name, "assets/")
		switch {
		case found && hashed:
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable") // the name changes with the content
		case found && name != "index.html":
			w.Header().Set("Cache-Control", "no-cache")
		case !found && (hashed || path.Ext(name) != "" && !strings.Contains(r.Header.Get("Accept"), "text/html")):
			http.NotFound(w, r)
			return
		default:
			w.Header().Set("Cache-Control", "no-store")
			http.ServeFileFS(w, r, root.FS(), "index.html")
			return
		}
		files.ServeHTTP(w, r)
	})
}

func (a *app) crossOrigin(next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, o := range strings.Split(setting("CORS_ORIGINS", "http://localhost:8081,http://127.0.0.1:8081,http://localhost:3001,http://127.0.0.1:3001"), ",") {
		allowed[strings.TrimSpace(o)] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" && allowed[origin] {
			r.Header.Del("Origin") // answered here, not a second time by the backend
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Credentials", "true")
			h.Add("Vary", "Origin")
			if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
				h.Set("Access-Control-Allow-Methods", "DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT")
				h.Set("Access-Control-Allow-Headers", r.Header.Get("Access-Control-Request-Headers"))
				h.Set("Access-Control-Max-Age", "600")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	log.SetFlags(log.LstdFlags)
	secret, database := os.Getenv("JWT_SECRET"), os.Getenv("DATABASE_URL")
	if secret == "" || database == "" {
		log.Fatal("JWT_SECRET and DATABASE_URL must be set")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	db, err := connect(ctx, database)
	if err != nil {
		log.Fatal(err) // never prints the address: it holds the password
	}
	defer db.Close()
	a := newApp(db, secret, setting("PYTHON_BACKEND", "http://127.0.0.1:18000"))
	listener, err := net.Listen("tcp", setting("LISTEN", "127.0.0.1:18005"))
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{Handler: a.handler(setting("WEBROOT", "../frontend/dist")), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 75 * time.Second,
		BaseContext: func(net.Listener) context.Context { return ctx }}
	go a.live.follow(ctx)
	go a.broadcast(ctx)
	if os.Getenv("SERVER_JOBS") != "off" { // off only while comparing with Python, which then keeps the ledger
		go a.keepLedger(ctx)
	}
	uploading := make(chan struct{})
	go func() {
		defer close(uploading)
		if a.uplink != nil {
			a.keepUplink(ctx)
		}
	}()
	defer func() { // the last readings are stored before the program ends
		select {
		case <-uploading:
		case <-time.After(3 * time.Second):
		}
	}()
	defer a.engine.close()
	go func() {
		<-ctx.Done()
		_ = server.Close()
	}()
	log.Printf("listening on %s", listener.Addr())
	if err := server.Serve(listener); err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
