package main

import (
	"context"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCameraPasswordsStoredByPythonStayReadable(t *testing.T) {
	w := newCameraWork([]byte("test-secret"))
	if got := w.unlock("gAAAAABrKejv1fC92W19Afh_ZpdM3gxuHXTC62CKBGYlOv-rKp420GmTdEjRqYHE5VpPE8Rl_krG2lrW1kFFkr-7LkCvOfdJRw=="); got != "Pässwort 1" {
		t.Errorf("%q", got)
	}
	token, err := w.lock("Pässwort 1")
	if err != nil || w.unlock(token) != "Pässwort 1" {
		t.Errorf("not readable again: %v", err)
	}
	if newCameraWork([]byte("other")).unlock(token) != "" {
		t.Error("readable with another secret")
	}
	raw, _ := base64.URLEncoding.DecodeString(token)
	raw[20] ^= 1
	if w.unlock(base64.URLEncoding.EncodeToString(raw)) != "" || w.unlock("x") != "" {
		t.Error("a changed password was accepted")
	}
}

func md5Hex(s string) string { sum := md5.Sum([]byte(s)); return hex.EncodeToString(sum[:]) }

func TestTicketsAreForOneCameraAndShort(t *testing.T) {
	w := newCameraWork(secret)
	ticket := w.ticket("a", "driller", t0)
	if !w.valid(ticket, "a", t0.Add(time.Minute)) {
		t.Error("refused")
	}
	if w.valid(ticket, "b", t0) || w.valid(ticket, "a", t0.Add(3*time.Minute)) || w.valid("x"+ticket, "a", t0) || w.valid("", "a", t0) {
		t.Error("accepted")
	}
}

func TestSettingsKeepThePasswordAndRefuseMistakes(t *testing.T) {
	w := newCameraWork(secret)
	good := M{"name": "Floor", "kind": "snapshot", "url": "http://192.0.2.1/p.jpg", "username": "u", "password": "p"}
	first, err := w.checked([]any{good}, nil)
	if err != nil || first[0].Password == "" || strings.Contains(first[0].Password, "p\"") {
		t.Fatal(err, first)
	}
	again, err := w.checked([]any{M{"id": first[0].ID, "name": "Floor 2", "kind": "snapshot", "url": good["url"]}}, first)
	if err != nil || again[0].ID != first[0].ID || w.unlock(again[0].Password) != "p" {
		t.Errorf("password lost: %v %v", again, err)
	}
	if view, _ := toJSON(again[0].view()); strings.Contains(string(view), again[0].Password) {
		t.Error("the stored password is shown")
	}
	for name, change := range map[string]M{"no name": {"name": " "}, "type": {"kind": "ftp"}, "scheme": {"url": "file:///etc/passwd"}, "password in address": {"url": "http://a:b@192.0.2.1/"}, "speed": {"fps": 50}} {
		row := copied(good)
		for k, v := range change {
			row[k] = v
		}
		if _, err := w.checked([]any{row}, nil); err == nil {
			t.Errorf("accepted: %s", name)
		}
	}
}

func TestPicturesWithDigestSignIn(t *testing.T) {
	picture := "\xff\xd8picture"
	cam := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "Digest ") {
			w.Header().Set("WWW-Authenticate", `Digest realm="cam", qop="auth", nonce="n1", opaque="o1"`)
			w.WriteHeader(401)
			return
		}
		p := map[string]string{}
		for _, m := range challenge.FindAllStringSubmatch(auth, -1) {
			p[m[1]] = m[2] + m[3]
		}
		if r.Method != "GET" || p["uri"] != "/snap?ch=1" || p["opaque"] != "o1" || p["response"] != md5Hex(md5Hex("u:cam:secret")+":n1:00000001:"+p["cnonce"]+":auth:"+md5Hex("GET:/snap?ch=1")) {
			w.WriteHeader(403)
			return
		}
		_, _ = io.WriteString(w, picture)
	}))
	defer cam.Close()
	w := newCameraWork(secret)
	stored, _ := w.lock("secret")
	c := camera{ID: "a", Kind: "snapshot", URL: cam.URL + "/snap?ch=1", User: "u", Password: stored, FPS: 5}
	if data, err := w.picture(context.Background(), c); err != nil || string(data) != picture {
		t.Fatalf("%q %v", data, err)
	}
	site := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) { _, _ = w.stream(&request{Request: r, w: rw}, c) }))
	defer site.Close()
	res, err := http.Get(site.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	two := make([]byte, 160)
	if _, err := io.ReadFull(res.Body, two); err != nil || strings.Count(string(two), "Content-Length: 9\r\n\r\n"+picture) != 2 {
		t.Errorf("%q %v", two, err)
	}
}
