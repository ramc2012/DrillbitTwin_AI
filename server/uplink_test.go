package main

import (
	"compress/gzip"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type central struct {
	answer int
	got    []M
}

func (c *central) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if c.answer == 302 {
		http.Redirect(w, r, "/login", 302)
		return
	}
	if r.URL.Path == "/login" {
		return // a page that says 200 to everything
	}
	body := io.Reader(r.Body)
	if r.Header.Get("Content-Encoding") == "gzip" {
		body, _ = gzip.NewReader(r.Body)
	}
	m := M{}
	if json.NewDecoder(body).Decode(&m) != nil || r.Header.Get("Authorization") != "Bearer t" || r.URL.Path != "/ingest" {
		w.WriteHeader(400)
		return
	}
	if c.answer == 200 {
		c.got = append(c.got, m)
	}
	w.WriteHeader(c.answer)
}

func testUplink(t *testing.T, dir, address string) *uplink {
	t.Helper()
	u, err := openUplink(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := u.use(uplinkSettings(M{"centralUrl": address, "deviceToken": "t"})); err != nil {
		t.Fatal(err)
	}
	return u
}

func TestNothingIsLostWhileTheCentralServerIsAway(t *testing.T) {
	c := &central{answer: 503}
	server := httptest.NewServer(c)
	defer server.Close()
	dir := t.TempDir()
	u := testUplink(t, dir, server.URL)
	for i := range 3 {
		u.add(M{"n": float64(i), "gone": nil}, M{"id": 1}, time.Now())
		u.send(context.Background())
	}
	if s := u.status(); s["bufferedBatches"] != 3 || s["connected"] != false || s["lastError"] != "HTTP 503" {
		t.Fatal(s)
	}
	for _, bad := range []int{302, 500} {
		c.answer = bad
		if u.send(context.Background()); len(u.buffer) != 3 {
			t.Fatalf("%d counted as delivered", bad)
		}
	}
	// The program ends and the counters are lost: the files are found again and no number is used twice.
	_ = os.WriteFile(filepath.Join(dir, "sync_state.json"), []byte(`{"next`), 0o644)
	u = testUplink(t, dir, server.URL)
	u.config.Compression = false // files written before a change of this setting still arrive
	c.answer = 200
	u.add(M{"n": 3.0}, nil, time.Now())
	u.send(context.Background())
	if len(c.got) != 4 || len(u.buffer) != 0 || u.status()["ackedPoints"] != 4 {
		t.Fatal(len(c.got), u.status())
	}
	for i, m := range c.got {
		values := m["channels"].([]any)[0].(M)["values"].(M)
		if _, there := values["gone"]; there || values["n"] != float64(i) || m["seq"] != float64(i+1) {
			t.Fatal(i, m)
		}
	}
	u.send(context.Background())
	if len(c.got) != 5 || len(c.got[4]["events"].([]any)) != 1 {
		t.Fatal("no heartbeat")
	}
	left, _ := os.ReadDir(filepath.Join(dir, "sync_buffer"))
	if len(left) != 0 {
		t.Fatal(left)
	}
}

func TestOldReadingsAreDroppedAndCounted(t *testing.T) {
	dir := t.TempDir()
	u := testUplink(t, dir, "http://127.0.0.1:1")
	u.add(M{"n": 1.0}, nil, time.Now())
	u.send(context.Background())
	old := time.Now().Add(-16 * 24 * time.Hour)
	_ = os.Chtimes(filepath.Join(u.folder(), u.buffer[0].name), old, old)
	u = testUplink(t, dir, "http://127.0.0.1:1")
	u.add(M{"n": 2.0}, nil, time.Now())
	u.seal(true)
	if s := u.status(); s["bufferedBatches"] != 1 || s["droppedBatches"] != 1 || s["bufferedPoints"] != 1 {
		t.Fatal(s)
	}
}

func TestUnencryptedAddressesAreRefused(t *testing.T) {
	for address, ok := range map[string]bool{"https://central": true, "http://localhost:6000": true, "http://127.0.0.1": true, "http://central": false, "http://localhost.other.net": false, "ftp://localhost": false} {
		if secured(address, "https") != ok {
			t.Error(address)
		}
	}
}

func certificate(t *testing.T, name string, names ...string) (tls.Certificate, *x509.Certificate) {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	like := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: name}, DNSNames: names, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), IsCA: true, BasicConstraintsValid: true}
	der, err := x509.CreateCertificate(rand.Reader, like, like, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	parsed, _ := x509.ParseCertificate(der)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, parsed
}

func TestOnlyTheRightCertificateIsTrusted(t *testing.T) {
	good, known := certificate(t, "central", "central")
	plain, onlySubject := certificate(t, "central")
	other, _ := certificate(t, "central", "central")
	for i, c := range []struct {
		shown tls.Certificate
		roots []*x509.Certificate
		name  string
		ok    bool
	}{{good, []*x509.Certificate{known}, "central", true}, {good, []*x509.Certificate{known}, "elsewhere", false}, {other, []*x509.Certificate{known}, "central", false},
		{good, nil, "central", false}, {plain, []*x509.Certificate{onlySubject}, "central", true}, {plain, []*x509.Certificate{onlySubject}, "elsewhere", false}} {
		pool := x509.NewCertPool()
		for _, r := range c.roots {
			pool.AddCert(r)
		}
		if c.roots == nil {
			pool = nil
		}
		door, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{c.shown}})
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			if conn, err := door.Accept(); err == nil {
				_ = conn.(*tls.Conn).Handshake()
				conn.Close()
			}
		}()
		conn, err := tls.Dial("tcp", door.Addr().String(), &tls.Config{ServerName: c.name, InsecureSkipVerify: true, VerifyConnection: func(s tls.ConnectionState) error { return trusted(s, pool) }})
		if err == nil {
			conn.Close()
		}
		door.Close()
		if (err == nil) != c.ok {
			t.Errorf("%d: %v", i, err)
		}
	}
}
