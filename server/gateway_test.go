package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

var secret = []byte("test-secret")

func userToken(claims string) string {
	enc := base64.RawURLEncoding
	body := enc.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + enc.EncodeToString([]byte(claims))
	return body + "." + enc.EncodeToString(sign(secret, body))
}

var valid = userToken(fmt.Sprintf(`{"sub":"driller","exp":%d}`, time.Now().Add(time.Hour).Unix()))

func TestTokens(t *testing.T) {
	now := time.Now()
	// issued by the backend's own create_access_token (python-jose), secret "test-secret", expires in 2126
	python := "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJEcmlsbGVyIiwicm9sZSI6Im9wZXJhdG9yIiwiZXhwIjo0OTUxNTAzNzgzfQ.4IZOOsQiRTDHWM64gSXRU4Ct5XHbcTRcuCU_559wyrk"
	for _, ok := range []string{valid, serviceToken(secret, now), python} {
		if _, err := verifyToken(secret, ok, now); err != nil {
			t.Errorf("refused a valid token: %s", ok)
		}
	}
	enc := base64.RawURLEncoding
	none := enc.EncodeToString([]byte(`{"alg":"none"}`)) + "." + strings.Split(valid, ".")[1] + "."
	noneSigned := strings.Join(strings.Split(none, ".")[:2], ".")
	noneSigned += "." + enc.EncodeToString(sign(secret, noneSigned))
	for name, bad := range map[string]string{
		"empty": "", "garbage": "a.b.c", "unsigned": none, "other algorithm": noneSigned, "changed": valid[:len(valid)-2] + "xx",
		"expired": userToken(`{"sub":"driller","exp":1}`), "no user": userToken(`{"exp":99999999999}`), "no expiry": userToken(`{"sub":"driller"}`),
	} {
		if _, err := verifyToken(secret, bad, now); err == nil {
			t.Errorf("accepted a token that is %s", name)
		}
	}
	if _, err := verifyToken([]byte("other"), valid, now); err == nil {
		t.Error("accepted a token signed with another secret")
	}
	if _, err := verifyToken(nil, valid, now); err == nil {
		t.Error("accepted a token without a configured secret")
	}
}

// rig is a stand-in backend plus a gateway connected to it.
type rig struct {
	t       *testing.T
	g       *gateway
	send    chan string
	drop    chan struct{}
	accept  atomic.Bool
	gateway *httptest.Server
}

func newRig(t *testing.T) *rig {
	r := &rig{t: t, send: make(chan string, 1000), drop: make(chan struct{})}
	r.accept.Store(true)
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if _, err := verifyToken(secret, req.URL.Query().Get("token"), time.Now()); err != nil || !r.accept.Load() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		conn, err := websocket.Accept(w, req, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		ctx := conn.CloseRead(req.Context())
		_ = conn.Write(ctx, websocket.MessageText, []byte(`{"type":"connection","status":"connected"}`))
		for {
			select {
			case m := <-r.send:
				if conn.Write(ctx, websocket.MessageText, []byte(m)) != nil {
					return
				}
			case <-r.drop:
				return
			case <-ctx.Done():
				return
			}
		}
	}))
	r.g = &gateway{hub: newHub(), secret: secret, upstream: "ws" + strings.TrimPrefix(backend.URL, "http"), retry: 10 * time.Millisecond}
	ctx, cancel := context.WithCancel(context.Background())
	go r.g.follow(ctx)
	r.gateway = httptest.NewServer(http.HandlerFunc(r.g.serveScreen))
	t.Cleanup(func() {
		cancel()
		r.gateway.CloseClientConnections()
		r.gateway.Close()
		backend.CloseClientConnections()
		backend.Close()
	})
	r.until("the backend connection", r.g.hub.ready)
	return r
}

func (r *rig) until(what string, done func() bool) {
	r.t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(2 * time.Millisecond) {
		if done() {
			return
		}
	}
	r.t.Fatalf("timed out waiting for %s", what)
}

func (r *rig) screen() *websocket.Conn {
	r.t.Helper()
	before := r.count()
	conn, _, err := websocket.Dial(context.Background(), r.gateway.URL+"/ws/realtime?token="+valid, nil)
	if err != nil {
		r.t.Fatal(err)
	}
	conn.SetReadLimit(1 << 20)
	r.t.Cleanup(func() { _ = conn.CloseNow() })
	r.until("the screen to join", func() bool { return r.count() > before })
	return conn
}

func (r *rig) count() int {
	r.g.hub.mu.Lock()
	defer r.g.hub.mu.Unlock()
	return len(r.g.hub.clients)
}

func (r *rig) read(conn *websocket.Conn) string {
	r.t.Helper()
	ctx, done := context.WithTimeout(context.Background(), 5*time.Second)
	defer done()
	_, m, err := conn.Read(ctx)
	if err != nil {
		r.t.Fatal(err)
	}
	return string(m)
}

func TestEveryScreenGetsTheSameMessage(t *testing.T) {
	r := newRig(t)
	a, b := r.screen(), r.screen()
	reading := `{"WOB": 12.340, "ROP":null,"_quality":{"WOB":{"quality":"LIVE"}},"_type":"realtime_data"}`
	r.g.hub.publish([]byte(reading))
	for _, conn := range []*websocket.Conn{a, b} {
		if m := r.read(conn); !strings.Contains(m, `"connected"`) {
			t.Errorf("no welcome: %s", m)
		}
		if m := r.read(conn); m != reading {
			t.Errorf("changed on the way: %s", m)
		}
	}
	_ = a.Write(context.Background(), websocket.MessageText, []byte(`{"type":"ping"}`))
	if m := r.read(a); !strings.Contains(m, `"pong"`) {
		t.Errorf("no pong: %s", m)
	}
}

func TestAStalledScreenDoesNotDelayTheOthers(t *testing.T) {
	r := newRig(t)
	r.screen() // never reads
	good := r.screen()
	r.read(good)
	big := strings.Repeat("x", 200_000)
	for i := range 100 {
		m := fmt.Sprintf(`{"_type":"realtime_data","i":%d,"pad":"%s"}`, i, big)
		start := time.Now()
		r.g.hub.publish([]byte(m))
		if got := r.read(good); got != m {
			t.Fatal("wrong or missing reading")
		}
		if d := time.Since(start); d > time.Second {
			t.Fatalf("delayed by %s", d)
		}
	}
}

func TestReadingsAreReplacedNotQueuedAndEventsAreKeptInOrder(t *testing.T) {
	c := newClient()
	c.offerLive([]byte("old"))
	c.offerEvent([]byte("alarm 1"))
	c.offerLive([]byte("new"))
	c.offerEvent([]byte("alarm 2"))
	due, ok := c.take()
	if got := fmt.Sprintf("%s", due); got != "[alarm 1 alarm 2 new]" || !ok {
		t.Errorf("got %s", got)
	}
	for range eventQueue + 1 {
		c.offerEvent([]byte("e"))
	}
	if _, ok := c.take(); ok {
		t.Error("a screen that missed an event must be reconnected, not left without it")
	}
}

func TestANewScreenIsNeverShownAnOldReading(t *testing.T) {
	h, now := newHub(), time.Now()
	h.now = func() time.Time { return now }
	h.publish([]byte(`{"_type":"realtime_data"}`))
	fresh, late := newClient(), newClient()
	h.join(fresh, "a")
	now = now.Add(snapshotAge)
	h.join(late, "b")
	if due, _ := fresh.take(); len(due) != 1 {
		t.Error("the current reading is missing")
	}
	if due, _ := late.take(); len(due) != 0 {
		t.Error("an old reading was sent as if live")
	}
}

func TestScreensNeedASignInButNotTheBackend(t *testing.T) {
	r := newRig(t)
	if _, res, err := websocket.Dial(context.Background(), r.gateway.URL+"/ws/realtime?token=wrong", nil); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Errorf("wrong token: %v %v", res, err)
	}
	r.accept.Store(false)
	r.drop <- struct{}{}
	r.until("the loss to be noticed", func() bool { return !r.g.hub.ready() })
	conn := r.screen()
	r.read(conn)
	r.g.hub.publish([]byte(`{"_type":"realtime_data"}`))
	if m := r.read(conn); m != `{"_type":"realtime_data"}` {
		t.Errorf("without the backend: %s", m)
	}
}

func TestTheBackendsOwnReadingsAreNotShownTwice(t *testing.T) {
	r := newRig(t)
	conn := r.screen()
	r.read(conn)
	r.send <- `{"_type":"realtime_data","WOB":1}`
	r.send <- `{"_type":"central_message","n":1}`
	if m := r.read(conn); m != `{"_type":"central_message","n":1}` {
		t.Errorf("got %s", m)
	}
}

func TestItReconnectsAndOpenScreensContinue(t *testing.T) {
	r := newRig(t)
	conn := r.screen()
	r.read(conn)
	r.drop <- struct{}{}
	r.send <- `{"_type":"alarm","n":1}`
	if m := r.read(conn); m != `{"_type":"alarm","n":1}` {
		t.Errorf("got %s", m)
	}
}
