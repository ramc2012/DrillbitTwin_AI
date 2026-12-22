package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ── Readings to the central server ───────────────────────────────────────────────────────────────────────────────────
//
// Every reading is first written to a file, then sent, and the file is removed only when the central server has said yes.
// So nothing is lost while the line is down or the program restarts. The files and the counters are those of
// backend/services/sync_agent.py, which does this work when the Go server is not installed. Only one of the two may run:
// the launcher says which, with CENTRAL_SYNC.

const (
	uplinkKey     = "sync_config"
	batchVersion  = "1.0"
	uplinkTimeout = 15 * time.Second
	heldInMemory  = 3600 // readings kept when the disk refuses to store them
)

type uplinkConfig struct {
	Enabled     bool   `json:"enabled,omit"`
	CentralURL  string `json:"centralUrl,omit"`
	DeviceID    string `json:"deviceId,omit"`
	DeviceToken string `json:"deviceToken,omit"`
	Batch       int    `json:"batchSeconds,omit"`
	Flush       int    `json:"flushIntervalMs,omit"`
	Keep        int    `json:"maxBufferDays,omit"`
	Compression bool   `json:"compression,omit"`
}

type stored struct {
	name   string
	points int
	at     time.Time
}

type uplink struct {
	dir     string
	sending sync.Mutex // one upload at a time

	mu        sync.Mutex
	config    uplinkConfig
	counters  map[string]int
	readings  []any
	buffer    []stored // oldest first; the folder is listed once, since it can hold a file for every second of many days
	points    int
	sealed    time.Time
	connected bool
	lastSync  any
	lastErr   any
	client    *http.Client
}

var batchName = regexp.MustCompile(`^batch-(\d+)-(\d+)\.json\.gz$`)

func openUplink(dir string) (*uplink, error) {
	u := &uplink{dir: dir, counters: map[string]int{"nextSeq": 1, "droppedBatches": 0, "sentBatches": 0, "ackedBatches": 0, "ackedPoints": 0}}
	if err := os.MkdirAll(u.folder(), 0o755); err != nil {
		return nil, err
	}
	saved := map[string]any{}
	if text, err := os.ReadFile(u.stateFile()); err == nil && json.Unmarshal(text, &saved) == nil {
		for k, v := range saved {
			if f, ok := float(v); ok {
				u.counters[k] = int(f)
			}
		}
	}
	files, err := os.ReadDir(u.folder()) // sorted by name, which is by number
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		m := batchName.FindStringSubmatch(f.Name())
		if m == nil {
			continue
		}
		info, err := f.Info()
		if err != nil {
			continue
		}
		seq, _ := strconv.Atoi(m[1])
		points, _ := strconv.Atoi(m[2])
		u.buffer, u.points = append(u.buffer, stored{f.Name(), points, info.ModTime()}), u.points+points
		u.counters["nextSeq"] = max(u.counters["nextSeq"], seq+1) // a number is never used twice, even if the counters were lost
	}
	return u, nil
}

func (u *uplink) folder() string    { return filepath.Join(u.dir, "sync_buffer") }
func (u *uplink) stateFile() string { return filepath.Join(u.dir, "sync_state.json") }
func (u *uplink) caFile() string    { return filepath.Join(u.dir, "central-ca.pem") }

func (u *uplink) saveCounters() {
	text, _ := json.Marshal(u.counters)
	if err := replaceFile(u.stateFile(), string(text)); err != nil {
		u.lastErr = "The upload counters cannot be saved: " + err.Error()
	}
}

func uplinkSettings(saved any) uplinkConfig {
	c := uplinkConfig{Enabled: true, CentralURL: "https://localhost:6000", DeviceID: "E-1400-7", Batch: 1, Flush: 1000, Keep: 15, Compression: true}
	m, _ := saved.(M)
	fallback := c
	for key, into := range map[string]any{"enabled": &c.Enabled, "centralUrl": &c.CentralURL, "deviceId": &c.DeviceID, "deviceToken": &c.DeviceToken, "batchSeconds": &c.Batch,
		"flushIntervalMs": &c.Flush, "maxBufferDays": &c.Keep, "compression": &c.Compression} {
		v, there := m[key]
		if !there || v == nil {
			continue
		}
		switch p := into.(type) {
		case *bool:
			*p = truthy(v)
		case *string:
			*p = strings.TrimSpace(str(v))
		case *int:
			if f, ok := loose(v); ok {
				*p = int(f)
			}
		}
	}
	c.DeviceID = or(c.DeviceID, fallback.DeviceID)
	c.Batch, c.Flush, c.Keep = max(1, c.Batch), max(1000, c.Flush), max(1, c.Keep)
	return c
}

// use starts working with these settings.
func (u *uplink) use(c uplinkConfig) error {
	client, err := u.connection()
	u.mu.Lock()
	defer u.mu.Unlock()
	u.config, u.client, u.lastErr = c, client, nil
	if err != nil {
		u.lastErr = err.Error()
	}
	return err
}

// connection trusts the certificate authority chosen on the page, else the machine's.
func (u *uplink) connection() (*http.Client, error) {
	var roots *x509.CertPool
	for _, path := range []string{os.Getenv("REQUESTS_CA_BUNDLE"), os.Getenv("CURL_CA_BUNDLE"), os.Getenv("SSL_CERT_FILE"), u.caFile(), filepath.Join(u.dir, "..", "..", "data", "central-trust", "ca-bundle.pem")} {
		if path == "" {
			continue
		}
		if text, err := os.ReadFile(path); err == nil {
			if roots = x509.NewCertPool(); !roots.AppendCertsFromPEM(text) {
				return nil, fmt.Errorf("%s holds no usable certificate", filepath.Base(path))
			}
			break
		}
	}
	return &http.Client{Timeout: uplinkTimeout,
		// A redirect would turn the upload into a plain page request whose "yes" says nothing about the readings.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{Proxy: http.ProxyFromEnvironment, TLSHandshakeTimeout: 10 * time.Second, IdleConnTimeout: 30 * time.Second,
			TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: true, VerifyConnection: func(s tls.ConnectionState) error { return trusted(s, roots) }}}}, nil
}

// trusted is the usual full check of chain, dates and name. The one addition: a certificate that lists no names at all may
// name the server in its subject, as older in-house certificates do and as the Python backend accepts.
func trusted(s tls.ConnectionState, roots *x509.CertPool) error {
	if len(s.PeerCertificates) == 0 {
		return errors.New("the central server showed no certificate")
	}
	leaf, between := s.PeerCertificates[0], x509.NewCertPool()
	for _, c := range s.PeerCertificates[1:] {
		between.AddCert(c)
	}
	if _, err := leaf.Verify(x509.VerifyOptions{Roots: roots, Intermediates: between}); err != nil {
		return err
	}
	err := leaf.VerifyHostname(s.ServerName)
	if err != nil && len(leaf.DNSNames)+len(leaf.IPAddresses)+len(leaf.EmailAddresses)+len(leaf.URIs) == 0 && strings.EqualFold(leaf.Subject.CommonName, s.ServerName) {
		return nil
	}
	return err
}

func localHost(host string) bool { return host == "localhost" || host == "127.0.0.1" || host == "::1" }

// secured refuses an address that would send readings and the device's token unencrypted over a network.
func secured(address, scheme string) bool {
	u, err := url.Parse(strings.TrimSpace(address))
	return err == nil && (u.Scheme == scheme || u.Scheme == strings.TrimSuffix(scheme, "s") && localHost(u.Hostname()))
}

func (c uplinkConfig) target() (string, error) {
	if c.CentralURL == "" {
		return "", errors.New("Central URL not configured")
	}
	if !secured(c.CentralURL, "https") {
		return "", errors.New("Central URL refused: HTTPS is required outside localhost")
	}
	if strings.HasSuffix(c.CentralURL, "/ingest") {
		return c.CentralURL, nil
	}
	u, _ := url.Parse(c.CentralURL)
	return u.Scheme + "://" + u.Host + "/ingest", nil
}

// without drops what holds no value.
func without(v any) any {
	switch x := v.(type) {
	case M:
		out := M{}
		for k, e := range x {
			if e = without(clean(e)); e != nil {
				out[k] = e
			}
		}
		return out
	case []any:
		return slices.DeleteFunc(slices.Clone(x), func(e any) bool { return e == nil })
	}
	return v
}

func (u *uplink) wanted() bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.config.Enabled
}

func (u *uplink) add(row, well M, at time.Time) {
	item := M{"ts": iso(at.UTC()), "values": without(row)}
	if well != nil {
		item["well"] = well
	}
	text, err := toJSON(clean(item)) // made now, since the row is used elsewhere as well
	if err != nil {
		return
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.config.Enabled && len(u.readings) < heldInMemory {
		u.readings = append(u.readings, json.RawMessage(text))
	}
}

func (u *uplink) batch(seq int, readings, events []any) ([]byte, error) {
	text, err := toJSON(M{"seq": seq, "deviceId": u.config.DeviceID, "schemaVersion": batchVersion, "createdAt": iso(now()), "channels": readings, "events": events})
	if err != nil || !u.config.Compression {
		return text, err
	}
	var out bytes.Buffer
	z := gzip.NewWriter(&out)
	_, _ = z.Write(text)
	err = z.Close()
	return out.Bytes(), err
}

// seal moves the readings collected so far into a file.
func (u *uplink) seal(force bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if !u.config.Enabled || len(u.readings) == 0 || !force && time.Since(u.sealed) < time.Duration(u.config.Batch)*time.Second {
		return
	}
	u.sealed = time.Now()
	seq, n := u.counters["nextSeq"], len(u.readings)
	body, err := u.batch(seq, u.readings, []any{})
	name := fmt.Sprintf("batch-%09d-%06d.json.gz", seq, n)
	if err == nil {
		err = replaceFile(filepath.Join(u.folder(), name), string(body))
	}
	if err != nil { // the readings stay in memory and are tried again
		u.lastErr = "The readings cannot be stored: " + err.Error()
		return
	}
	u.counters["nextSeq"], u.readings = seq+1, nil
	u.buffer, u.points = append(u.buffer, stored{name, n, time.Now()}), u.points+n
	limit, dropped := time.Now().Add(-time.Duration(u.config.Keep)*24*time.Hour), 0
	for len(u.buffer) > 0 && u.buffer[0].at.Before(limit) {
		_ = os.Remove(filepath.Join(u.folder(), u.buffer[0].name))
		u.points -= u.buffer[0].points
		u.buffer, dropped = u.buffer[1:], dropped+1
	}
	u.counters["droppedBatches"] += dropped
	u.saveCounters()
}

func (u *uplink) post(ctx context.Context, c uplinkConfig, body []byte) error {
	target, err := c.target()
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-Id", c.DeviceID)
	req.Header.Set("X-Schema-Version", batchVersion)
	if len(body) > 1 && body[0] == 0x1f && body[1] == 0x8b { // what this file is, not what the setting is now
		req.Header.Set("Content-Encoding", "gzip")
	}
	if c.DeviceToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.DeviceToken)
	}
	u.mu.Lock()
	client := u.client
	u.mu.Unlock()
	if client == nil {
		return errors.New("The certificate for the central server cannot be used")
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return nil
}

func (u *uplink) report(err error, points int) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.connected = err == nil; err != nil {
		u.lastErr = err.Error()
		return
	}
	u.lastErr, u.lastSync = nil, iso(now())
	u.counters["sentBatches"]++
	u.counters["ackedBatches"]++
	u.counters["ackedPoints"] += points
	u.saveCounters()
}

// send uploads everything stored, oldest first, and stops at the first refusal. With nothing stored it says "still here".
func (u *uplink) send(ctx context.Context) {
	u.sending.Lock()
	defer u.sending.Unlock()
	u.seal(true)
	for first := true; ctx.Err() == nil; first = false {
		u.mu.Lock()
		c, waiting := u.config, len(u.buffer)
		var next stored
		var hello []byte
		var err error
		if waiting > 0 {
			next = u.buffer[0]
		} else if first {
			at := iso(now())
			hello, err = u.batch(u.counters["nextSeq"], []any{}, []any{M{"ts": at, "type": "heartbeat", "payload": M{"source": "edge-sync"}}})
		}
		u.mu.Unlock()
		if !c.Enabled || waiting == 0 && !first {
			return
		}
		if waiting == 0 {
			if err == nil {
				err = u.post(ctx, c, hello)
			}
			u.report(err, 0)
			return
		}
		path := filepath.Join(u.folder(), next.name)
		body, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			u.drop(next)
			continue
		}
		if err == nil {
			err = u.post(ctx, c, body)
		}
		if err == nil {
			_ = os.Remove(path)
			u.drop(next)
		}
		if u.report(err, next.points); err != nil {
			return
		}
	}
}

func (u *uplink) drop(s stored) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if len(u.buffer) > 0 && u.buffer[0].name == s.name {
		u.buffer, u.points = u.buffer[1:], u.points-s.points
	}
}

func (u *uplink) run(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	go func() { // apart from storing, so a slow line never delays it
		last := time.Time{}
		for ctx.Err() == nil {
			u.mu.Lock()
			due := u.config.Enabled && time.Since(last) >= time.Duration(u.config.Flush)*time.Millisecond
			u.mu.Unlock()
			if due {
				u.send(ctx)
				last = time.Now()
			}
			select {
			case <-ctx.Done():
			case <-time.After(200 * time.Millisecond):
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			u.seal(true)
			return
		case <-tick.C:
			u.seal(false)
		}
	}
}

func (u *uplink) status() M {
	u.mu.Lock()
	defer u.mu.Unlock()
	var lag any
	if len(u.buffer) > 0 {
		lag = int(max(0, time.Since(u.buffer[0].at).Seconds()) + 0.5)
	}
	problem := u.lastErr
	if u.config.Enabled && u.config.CentralURL == "" {
		problem = "Central URL not configured"
	}
	return M{"enabled": u.config.Enabled, "connected": u.connected, "deviceId": u.config.DeviceID, "centralUrl": u.config.CentralURL, "bufferedBatches": len(u.buffer), "bufferedPoints": u.points,
		"syncLagSec": lag, "lastSyncAt": u.lastSync, "ackedBatches": u.counters["ackedBatches"], "ackedPoints": u.counters["ackedPoints"], "droppedBatches": u.counters["droppedBatches"],
		"lastError": problem, "batchSeconds": u.config.Batch, "flushIntervalMs": u.config.Flush, "maxBufferDays": u.config.Keep, "compression": u.config.Compression}
}

func fingerprint(text string) (string, error) {
	block, _ := pem.Decode([]byte(text))
	if block == nil || block.Type != "CERTIFICATE" {
		return "", errors.New("Select a PEM-encoded CA certificate")
	}
	if _, err := x509.ParseCertificate(block.Bytes); err != nil {
		return "", errors.New("The selected file is not a valid PEM certificate")
	}
	return fmt.Sprintf("%X", sha256.Sum256(block.Bytes)), nil
}

func (u *uplink) view(c uplinkConfig) M {
	out := columns(c)
	delete(out, "deviceToken")
	out["deviceTokenSet"], out["caConfigured"], out["caFingerprint"] = c.DeviceToken != "", false, nil
	if text, err := os.ReadFile(u.caFile()); err == nil {
		if print, err := fingerprint(string(text)); err == nil {
			out["caConfigured"], out["caFingerprint"] = true, print
		}
	}
	return out
}

// activeWell is the well the readings belong to, as the central server knows it.
func (a *app) activeWell(ctx context.Context) (M, error) {
	w, err := one(ctx, a.db, "SELECT * FROM wells WHERE status='active' ORDER BY start_date DESC LIMIT 1")
	if w == nil || err != nil {
		return nil, err
	}
	meta := M{}
	_ = json.Unmarshal([]byte(str(w["description"])), &meta)
	out := M{"id": w["id"], "name": w["name"], "uwi": str(w["api_number"]), "operator": str(w["operator"]), "status": w["status"], "startedAt": w["start_date"], "completedAt": w["end_date"],
		"plannedTdM": meta["plannedTdM"]}
	for _, key := range []string{"field", "rig", "location", "country", "serviceType", "jobNo", "objective", "companyMan", "toolpusher", "spudDate"} {
		if out[key] = meta[key]; out[key] == nil {
			out[key] = ""
		}
	}
	return out, nil
}

type uplinkInput struct {
	Enabled     *bool   `json:"enabled,omit"`
	CentralURL  string  `json:"centralUrl,omit"`
	DeviceID    string  `json:"deviceId,omit"`
	DeviceToken *string `json:"deviceToken,omit"`
	Batch       *int    `json:"batchSeconds,omit"`
	Flush       *int    `json:"flushIntervalMs,omit"`
	Keep        *int    `json:"maxBufferDays,omit"`
	Compression *bool   `json:"compression,omit"`
	CA          *string `json:"centralCaPem,omit"`
}

func (a *app) saveUplink(r *request) (any, error) {
	var in uplinkInput
	if _, err := r.bind(&in); err != nil {
		return nil, err
	}
	saved, err := preference(r.Context(), a.db, uplinkKey)
	if err != nil {
		return nil, err
	}
	next, u := uplinkSettings(saved), a.uplink
	next.CentralURL, next.DeviceID = strings.TrimSpace(or(in.CentralURL, next.CentralURL)), or(strings.TrimSpace(in.DeviceID), next.DeviceID)
	if next.CentralURL != "" && !secured(next.CentralURL, "https") {
		return nil, fail(400, "Central URL must use HTTPS outside localhost")
	}
	if ca := strings.TrimSpace(value(in.CA)); ca != "" {
		if _, err := fingerprint(ca); err != nil {
			return nil, fail(400, "%s", err.Error())
		}
		if err := replaceFile(u.caFile(), ca+"\n"); err != nil {
			return nil, err
		}
	}
	next.Enabled, next.Compression = in.Enabled == nil || *in.Enabled, in.Compression == nil || *in.Compression
	next.Batch, next.Flush, next.Keep = max(1, or(value(in.Batch), next.Batch)), max(1000, or(value(in.Flush), next.Flush)), max(1, or(value(in.Keep), next.Keep))
	next.DeviceToken = or(value(in.DeviceToken), next.DeviceToken)
	kept, _ := saved.(M) // settings this program does not know stay
	kept = copied(kept)
	for k, v := range columns(next) {
		kept[k] = v
	}
	if err := savePreference(r.Context(), a.db, uplinkKey, kept); err != nil {
		return nil, err
	}
	if err := u.use(next); err != nil {
		return nil, fail(400, "%s", err.Error())
	}
	return M{"success": true, "config": u.view(next)}, nil
}

func (a *app) edgeHealth(r *request) (any, error) {
	row, err := a.current(r.Context())
	if err != nil {
		return nil, err
	}
	convert(row)
	quality, fresh, old := qualities(row), 0, []string{}
	for key, state := range quality {
		if m, _ := state.(M); m["quality"] == "LIVE" {
			fresh++
		} else {
			old = append(old, key)
		}
	}
	slices.Sort(old)
	state, tone := "MISSING", "stale"
	switch {
	case len(quality) > 0 && fresh == len(quality):
		state, tone = "LIVE", "good"
	case fresh > 0:
		state, tone = "PARTIAL", "warning"
	case len(quality) > 0:
		state = "STALE"
	}
	link, detail := "warning", "Offline / buffering"
	if a.uplink.status()["connected"] == true {
		link, detail = "good", "Connected"
	}
	part := func(name, status, detail string) M {
		return M{"name": name, "status": status, "score": nil, "detail": detail}
	}
	return M{"score": nil, "grade": state, "present": fresh, "expected": nil, "missing": old, "updatedAt": iso(now()), "components": []M{
		part("Data freshness", tone, state+"; per-tag timestamps, no synthetic quality score"),
		part("Collector / PLC link", "unknown", "Connection state not independently verified; freshness is reported separately"),
		part("Central sync", link, detail)}}, nil
}

// uplinkRoutes takes over the upload when the launcher says so; otherwise the Python backend keeps it.
func (a *app) uplinkRoutes() {
	if os.Getenv("CENTRAL_SYNC") != "server" {
		return
	}
	u, err := openUplink(setting("EDGE_DATA", filepath.Join("..", "backend", "data")))
	if err != nil {
		log.Printf("central upload: %v", err)
		return
	}
	a.uplink = u
	a.handle("GET /sync/status", anyUser, func(*request) (any, error) { return u.status(), nil })
	a.handle("GET /sync/config", anyUser, func(r *request) (any, error) {
		saved, err := preference(r.Context(), a.db, uplinkKey)
		return u.view(uplinkSettings(saved)), err
	})
	a.handle("PUT /sync/config", admin, a.saveUplink)
	a.handle("POST /sync/flush", admin, func(r *request) (any, error) {
		u.send(r.Context())
		return M{"success": true, "status": u.status()}, nil
	})
	a.handle("GET /health/edge", anyUser, a.edgeHealth)
}

func (a *app) keepUplink(ctx context.Context) {
	for ctx.Err() == nil { // the database may still be starting
		saved, err := preference(ctx, a.db, uplinkKey)
		if err == nil {
			if err := a.uplink.use(uplinkSettings(saved)); err != nil {
				log.Printf("central upload: %v", err)
			}
			break
		}
		time.Sleep(time.Second)
	}
	a.uplink.run(ctx)
}
