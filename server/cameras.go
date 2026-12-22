package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/md5"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Rig cameras, read only: pictures are fetched, nothing is ever sent to a camera. Passwords are stored encrypted and never
// returned. <img> and WebSocket requests cannot carry the sign-in header, so a stream is opened with a short-lived signed
// ticket. RTSP is converted by go2rtc (loopback only) and relayed.

const (
	cameraKey      = "rig_cameras"
	maxCameras     = 16
	ticketLife     = 120 * time.Second
	streamLife     = time.Hour // the page reconnects
	cameraPicture  = 16 << 20
	cameraBoundary = "drillbitframe"
)

type camera struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	URL      string  `json:"url"`
	User     string  `json:"username"`
	Enabled  bool    `json:"enabled"`
	FPS      float64 `json:"fps"`
	Location string  `json:"location"`
	Password string  `json:"password_enc"`
}

func (c camera) view() M {
	return M{"id": c.ID, "name": c.Name, "kind": c.Kind, "url": c.URL, "username": c.User, "enabled": c.Enabled, "fps": c.FPS, "location": c.Location, "has_password": c.Password != ""}
}

type cameraWork struct {
	key    []byte
	client *http.Client
	origin string // go2rtc
	mu     sync.Mutex
	known  map[string]string
}

func newCameraWork(secret []byte) *cameraWork {
	key := sha256.Sum256(append([]byte("cameras:"), secret...))
	return &cameraWork{key: key[:], origin: setting("GO2RTC_URL", "http://127.0.0.1:1984"), known: map[string]string{}, client: &http.Client{
		Transport: &http.Transport{Proxy: nil, MaxIdleConnsPerHost: 2, ResponseHeaderTimeout: 8 * time.Second, IdleConnTimeout: 30 * time.Second},
		// the password goes only to the address that was entered
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			if len(via) > 3 || r.URL.Host != via[0].URL.Host {
				return http.ErrUseLastResponse
			}
			return nil
		}}}
}

// ── Stored passwords: the Fernet format (AES-128-CBC with HMAC-SHA256), so existing ones stay valid ─────────────────

func (w *cameraWork) lock(password string) (string, error) {
	if password == "" {
		return "", nil
	}
	block, err := aes.NewCipher(w.key[16:])
	if err != nil {
		return "", err
	}
	pad := aes.BlockSize - len(password)%aes.BlockSize
	plain := append([]byte(password), bytes.Repeat([]byte{byte(pad)}, pad)...)
	out := binary.BigEndian.AppendUint64([]byte{0x80}, uint64(time.Now().Unix()))
	out = append(out, make([]byte, aes.BlockSize+len(plain))...)
	iv := out[9 : 9+aes.BlockSize]
	if _, err := rand.Read(iv); err != nil {
		return "", err
	}
	cipher.NewCBCEncrypter(block, iv).CryptBlocks(out[9+aes.BlockSize:], plain)
	return base64.URLEncoding.EncodeToString(append(out, w.sign(w.key[:16], out)...)), nil
}

func (w *cameraWork) sign(key, data []byte) []byte {
	h := hmac.New(sha256.New, key)
	h.Write(data)
	return h.Sum(nil)
}

// unlock returns "" when the secret has changed since: the password then has to be entered again.
func (w *cameraWork) unlock(token string) string {
	data, err := base64.URLEncoding.DecodeString(token)
	if err != nil || len(data) < 1+8+2*aes.BlockSize+sha256.Size || data[0] != 0x80 {
		return ""
	}
	body, mac := data[:len(data)-sha256.Size], data[len(data)-sha256.Size:]
	text := bytes.Clone(body[9+aes.BlockSize:])
	block, err := aes.NewCipher(w.key[16:])
	if err != nil || !hmac.Equal(mac, w.sign(w.key[:16], body)) || len(text)%aes.BlockSize != 0 {
		return ""
	}
	cipher.NewCBCDecrypter(block, body[9:9+aes.BlockSize]).CryptBlocks(text, text)
	pad := int(text[len(text)-1])
	if pad < 1 || pad > aes.BlockSize {
		return ""
	}
	return string(text[:len(text)-pad])
}

// ── Tickets ──────────────────────────────────────────────────────────────────────────────────────────────────────────

func (w *cameraWork) ticket(id, user string, at time.Time) string {
	body, _ := toJSON([]any{id, at.Add(ticketLife).Unix(), user})
	text := base64.RawURLEncoding.EncodeToString(body)
	return text + "." + hex.EncodeToString(w.sign(w.key, []byte(text)))[:32]
}

func (w *cameraWork) valid(ticket, id string, at time.Time) bool {
	text, mac, found := strings.Cut(ticket, ".")
	if !found || !hmac.Equal([]byte(mac), []byte(hex.EncodeToString(w.sign(w.key, []byte(text)))[:32])) {
		return false
	}
	var body []any
	data, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil || json.Unmarshal(data, &body) != nil || len(body) != 3 {
		return false
	}
	until, ok := float(body[1])
	return ok && body[0] == id && until >= float64(at.Unix())
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────────────────────────

func (a *app) cameraList(ctx context.Context) ([]camera, error) {
	v, err := preference(ctx, a.db, cameraKey)
	if err != nil {
		return nil, err
	}
	rows, _ := v.([]any)
	out := []camera{}
	for _, row := range rows {
		c := camera{Enabled: true, FPS: 1}
		if text, err := toJSON(row); err == nil && json.Unmarshal(text, &c) == nil {
			out = append(out, c)
		}
	}
	return out, nil
}

func (a *app) camera(ctx context.Context, id string) (camera, error) {
	list, err := a.cameraList(ctx)
	if err != nil {
		return camera{}, err
	}
	for _, c := range list {
		if c.ID == id {
			if !c.Enabled {
				return c, fail(409, "Camera is switched off in the camera settings")
			}
			return c, nil
		}
	}
	return camera{}, fail(404, "Camera not found")
}

func cut(v any, most int) string {
	s := strings.TrimSpace(str(v))
	if r := []rune(s); len(r) > most {
		return string(r[:most])
	}
	return s
}

func cameraURL(kind, address string) (string, error) {
	address = strings.TrimSpace(address)
	u, err := url.Parse(address)
	if err != nil {
		return "", fail(400, "Not a valid address: %s", address)
	}
	want, label := []string{"http", "https"}, "Snapshot / MJPEG"
	if kind == "rtsp" {
		want, label = []string{"rtsp", "rtsps"}, "RTSP"
	}
	if !slices.Contains(want, strings.ToLower(u.Scheme)) || u.Hostname() == "" {
		return "", fail(400, "%s address must start with %s:// and include the camera IP", label, want[0])
	}
	if u.User != nil {
		return "", fail(400, "Put the username and password in their own boxes, not in the address")
	}
	return address, nil
}

func (w *cameraWork) checked(rows []any, existing []camera) ([]camera, error) {
	if len(rows) > maxCameras {
		return nil, fail(400, "Up to %d cameras", maxCameras)
	}
	out, names := []camera{}, map[string]bool{}
	for i, row := range rows {
		in, _ := row.(M)
		c := camera{Name: cut(in["name"], 40), Kind: strings.TrimSpace(str(in["kind"])), User: cut(in["username"], 60), Location: cut(in["location"], 40), Enabled: true, FPS: 1}
		if c.Name == "" {
			return nil, fail(400, "Camera %d: enter a name", i+1)
		}
		if names[strings.ToLower(c.Name)] {
			return nil, fail(400, "Camera name '%s' is used twice", c.Name)
		}
		names[strings.ToLower(c.Name)] = true
		if !slices.Contains([]string{"snapshot", "mjpeg", "rtsp"}, c.Kind) {
			return nil, fail(400, "%s: type must be one of snapshot, mjpeg, rtsp", c.Name)
		}
		if v := in["fps"]; v != nil && v != "" {
			n, ok := loose(v)
			if !ok {
				return nil, fail(400, "%s: pictures per second must be a number", c.Name)
			}
			c.FPS = n
		}
		if c.FPS < 0.2 || c.FPS > 5 {
			return nil, fail(400, "%s: pictures per second must be 0.2 to 5", c.Name)
		}
		if v, set := in["enabled"]; set {
			c.Enabled = truthy(v)
		}
		old := camera{}
		if j := slices.IndexFunc(existing, func(e camera) bool { return e.ID != "" && e.ID == str(in["id"]) }); j >= 0 {
			old = existing[j]
		}
		if c.ID = old.ID; c.ID == "" {
			id := make([]byte, 5)
			_, _ = rand.Read(id)
			c.ID = hex.EncodeToString(id)
		}
		var err error
		if c.URL, err = cameraURL(c.Kind, str(in["url"])); err != nil {
			return nil, err
		}
		if !truthy(in["clear_password"]) {
			c.Password = old.Password
		}
		if p := str(in["password"]); p != "" {
			if c.Password, err = w.lock(p); err != nil {
				return nil, err
			}
		}
		out = append(out, c)
	}
	return out, nil
}

// ── Pictures ─────────────────────────────────────────────────────────────────────────────────────────────────────────

var challenge = regexp.MustCompile(`(\w+)=(?:"([^"]*)"|([^\s,]+))`)

// digest answers the camera's challenge (RFC 7616, MD5 or SHA-256, as IP cameras use it).
func digest(header, method, uri, user, password string) string {
	kind, rest, _ := strings.Cut(strings.TrimSpace(header), " ")
	if !strings.EqualFold(kind, "digest") {
		return ""
	}
	p := map[string]string{}
	for _, m := range challenge.FindAllStringSubmatch(rest, -1) {
		p[strings.ToLower(m[1])] = m[2] + m[3]
	}
	algorithm := strings.ToUpper(or(p["algorithm"], "MD5"))
	h := func(s string) string {
		if strings.HasPrefix(algorithm, "SHA-256") {
			sum := sha256.Sum256([]byte(s))
			return hex.EncodeToString(sum[:])
		}
		sum := md5.Sum([]byte(s))
		return hex.EncodeToString(sum[:])
	}
	nonce := make([]byte, 8)
	_, _ = rand.Read(nonce)
	cnonce := hex.EncodeToString(nonce)
	first := h(user + ":" + p["realm"] + ":" + password)
	if strings.HasSuffix(algorithm, "-SESS") {
		first = h(first + ":" + p["nonce"] + ":" + cnonce)
	}
	second := h(method + ":" + uri)
	out := fmt.Sprintf(`Digest username="%s", realm="%s", nonce="%s", uri="%s", algorithm=%s`, strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(user), p["realm"], p["nonce"], uri, algorithm)
	if slices.Contains(strings.Split(strings.ReplaceAll(p["qop"], " ", ""), ","), "auth") {
		out += fmt.Sprintf(`, qop=auth, nc=00000001, cnonce="%s", response="%s"`, cnonce, h(first+":"+p["nonce"]+":00000001:"+cnonce+":auth:"+second))
	} else {
		out += fmt.Sprintf(`, response="%s"`, h(first+":"+p["nonce"]+":"+second))
	}
	if p["opaque"] != "" {
		out += `, opaque="` + p["opaque"] + `"`
	}
	return out
}

func (w *cameraWork) get(ctx context.Context, c camera) (*http.Response, error) {
	ask := func(authorization string) (*http.Response, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL, nil)
		if err != nil {
			return nil, err
		}
		if authorization != "" {
			req.Header.Set("Authorization", authorization)
		} else if c.User != "" {
			req.SetBasicAuth(c.User, w.unlock(c.Password))
		}
		return w.client.Do(req)
	}
	res, err := ask("")
	if err != nil || res.StatusCode != 401 || c.User == "" {
		return res, err
	}
	for _, header := range res.Header.Values("Www-Authenticate") {
		if answer := digest(header, http.MethodGet, res.Request.URL.RequestURI(), c.User, w.unlock(c.Password)); answer != "" {
			_ = res.Body.Close()
			return ask(answer)
		}
	}
	return res, nil
}

func (w *cameraWork) picture(ctx context.Context, c camera) ([]byte, error) {
	ctx, done := context.WithTimeout(ctx, 6*time.Second)
	defer done()
	res, err := w.get(ctx, c)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, cameraPicture))
	if err == nil && (res.StatusCode != 200 || !bytes.HasPrefix(data, []byte{0xff, 0xd8})) {
		err = errors.New("no picture")
	}
	return data, err
}

func (w *cameraWork) stream(r *request, c camera) (any, error) {
	ctx, done := context.WithTimeout(r.Context(), streamLife)
	defer done()
	h := r.w.Header()
	h.Set("Cache-Control", "no-store")
	out := http.NewResponseController(r.w)
	send := func(data []byte) error {
		_ = out.SetWriteDeadline(time.Now().Add(20 * time.Second)) // a browser that stopped reading does not hold the camera
		if _, err := r.w.Write(data); err != nil {
			return err
		}
		return out.Flush()
	}
	if c.Kind == "mjpeg" {
		res, err := w.get(ctx, c)
		if err != nil {
			return nil, fail(502, "Camera not reachable")
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return nil, fail(502, "Camera answered %d", res.StatusCode)
		}
		h.Set("Content-Type", or(res.Header.Get("Content-Type"), "multipart/x-mixed-replace"))
		part := make([]byte, 32<<10)
		for {
			n, err := res.Body.Read(part)
			if n > 0 && send(part[:n]) != nil || err != nil {
				return handled{}, nil
			}
		}
	}
	h.Set("Content-Type", "multipart/x-mixed-replace; boundary="+cameraBoundary)
	tick := time.NewTicker(time.Duration(float64(time.Second) / c.FPS))
	defer tick.Stop()
	for failures := 0; failures < 5; { // then the camera is unreachable: the page says so and tries again
		data, err := w.picture(ctx, c)
		if err != nil {
			failures++
		} else {
			failures = 0
			if send(append(append([]byte(fmt.Sprintf("--%s\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n", cameraBoundary, len(data))), data...), "\r\n"...)) != nil {
				return handled{}, nil
			}
		}
		select {
		case <-ctx.Done():
			return handled{}, nil
		case <-tick.C:
		}
	}
	return handled{}, nil
}

// ── Live video ───────────────────────────────────────────────────────────────────────────────────────────────────────

func (w *cameraWork) converter(ctx context.Context) bool {
	ctx, done := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer done()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, w.origin+"/api", nil)
	res, err := w.client.Do(req)
	if err != nil {
		return false
	}
	_ = res.Body.Close()
	return res.StatusCode == 200
}

// register gives go2rtc the camera's address once; go2rtc keeps it until it restarts.
func (w *cameraWork) register(ctx context.Context, c camera) (string, error) {
	u, err := url.Parse(c.URL)
	if err != nil {
		return "", errors.New("the camera's address is not valid")
	}
	if c.User != "" {
		u.User = url.UserPassword(c.User, w.unlock(c.Password))
	}
	name, source := "cam_"+c.ID, u.String()
	sum := sha256.Sum256([]byte(source))
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.known[name] == hex.EncodeToString(sum[:]) {
		return name, nil
	}
	ctx, done := context.WithTimeout(ctx, 4*time.Second)
	defer done()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut, w.origin+"/api/streams?"+url.Values{"name": {name}, "src": {source}}.Encode(), nil)
	res, err := w.client.Do(req)
	if err != nil {
		return "", errors.New("Live-video converter not running. See camera settings.") // the library's error would repeat the password
	}
	_ = res.Body.Close()
	if res.StatusCode >= 400 {
		return "", fmt.Errorf("Live-video converter refused the stream (%d). See camera settings.", res.StatusCode)
	}
	w.known[name] = hex.EncodeToString(sum[:])
	return name, nil
}

func (w *cameraWork) forget() {
	w.mu.Lock()
	clear(w.known)
	w.mu.Unlock()
}

var playback = regexp.MustCompile(`^[A-Za-z0-9.,\- ]{0,400}$`)

func (a *app) cameraVideo(w http.ResponseWriter, r *http.Request) {
	work, id := a.camerasWork, r.PathValue("id")
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true}) // the ticket is the proof
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(4096)
	if !work.valid(r.URL.Query().Get("t"), id, time.Now()) {
		_ = conn.Close(4401, "ticket expired")
		return
	}
	c, err := a.camera(r.Context(), id)
	if err != nil {
		code := websocket.StatusCode(4500)
		if e, ok := err.(*apiError); ok {
			code = websocket.StatusCode(4000 + e.status)
		}
		_ = conn.Close(code, "")
		return
	}
	if c.Kind != "rtsp" {
		_ = conn.Close(4400, "")
		return
	}
	ctx, stop := context.WithCancel(r.Context())
	defer stop()
	problem := func(text string) {
		body, _ := toJSON(M{"type": "error", "value": text})
		_ = conn.Write(ctx, websocket.MessageText, body)
		_ = conn.Close(websocket.StatusNormalClosure, "")
	}
	name, err := work.register(ctx, c)
	if err != nil {
		problem(err.Error())
		return
	}
	dial, done := context.WithTimeout(ctx, 6*time.Second)
	up, _, err := websocket.Dial(dial, strings.Replace(work.origin, "http", "ws", 1)+"/api/ws?src="+url.QueryEscape(name), nil)
	done()
	if err != nil {
		work.forget() // it may have restarted and lost the stream
		problem("Live-video converter not running. See camera settings.")
		return
	}
	defer up.CloseNow()
	up.SetReadLimit(-1)
	go func() { // only the playback request goes to the converter, no other command
		defer stop()
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var m struct{ Type, Value string }
			if json.Unmarshal(data, &m) != nil || m.Type != "mse" || !playback.MatchString(m.Value) {
				continue
			}
			body, _ := toJSON(M{"type": "mse", "value": m.Value})
			if up.Write(ctx, websocket.MessageText, body) != nil {
				return
			}
		}
	}()
	for {
		kind, data, err := up.Read(ctx)
		if err != nil {
			if ctx.Err() == nil {
				work.forget()
				problem("Camera stream stopped")
			}
			return
		}
		write, done := context.WithTimeout(ctx, 20*time.Second)
		err = conn.Write(write, kind, data)
		done()
		if err != nil {
			return
		}
	}
}

func (a *app) cameras() {
	work := newCameraWork(a.secret)
	a.camerasWork = work
	views := func(list []camera) []M {
		out := make([]M, len(list))
		for i, c := range list {
			out[i] = c.view()
		}
		return out
	}
	a.handle("GET /cameras", anyUser, func(r *request) (any, error) {
		list, err := a.cameraList(r.Context())
		if err != nil {
			return nil, err
		}
		return M{"cameras": views(list), "can_edit": r.user.may(admin) == nil, "converter": M{"running": work.converter(r.Context())}, "converter_path": "runtime/go2rtc/go2rtc.exe"}, nil
	})
	a.handle("PUT /cameras", admin, func(r *request) (any, error) {
		var in M
		if err := r.json(&in); err != nil {
			return nil, err
		}
		rows, ok := in["cameras"].([]any)
		if !ok && truthy(in["cameras"]) {
			return nil, fail(400, "Up to %d cameras", maxCameras)
		}
		old, err := a.cameraList(r.Context())
		if err != nil {
			return nil, err
		}
		list, err := work.checked(rows, old)
		if err != nil {
			return nil, err
		}
		if err := savePreference(r.Context(), a.db, cameraKey, list); err != nil {
			return nil, err
		}
		work.forget()
		return M{"cameras": views(list)}, nil
	})
	a.handle("GET /cameras/{id}/ticket", anyUser, func(r *request) (any, error) {
		c, err := a.camera(r.Context(), r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		return M{"ticket": work.ticket(c.ID, r.user.name, time.Now()), "ttl_s": int(ticketLife.Seconds()), "kind": c.Kind}, nil
	})
	a.handle("GET /cameras/{id}/mjpeg", public, func(r *request) (any, error) {
		id := r.PathValue("id")
		if !work.valid(r.URL.Query().Get("t"), id, time.Now()) {
			return nil, fail(401, "Camera ticket expired - reload the page")
		}
		c, err := a.camera(r.Context(), id)
		if err != nil {
			return nil, err
		}
		if c.Kind == "rtsp" {
			return nil, fail(400, "RTSP cameras play as live video, not MJPEG")
		}
		return work.stream(r, c)
	})
	a.mux.HandleFunc("GET /ws/camera/{id}", a.cameraVideo)
}
