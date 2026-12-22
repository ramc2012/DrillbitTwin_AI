package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/coder/websocket"
)

const (
	writeTimeout = 5 * time.Second
	idleTimeout  = 90 * time.Second // browsers ping every 25 s
	pingEvery    = 20 * time.Second
)

type gateway struct {
	hub      *hub
	secret   []byte
	upstream string
	retry    time.Duration
}

func (g *gateway) serveScreen(w http.ResponseWriter, r *http.Request) {
	user, err := verifyToken(g.secret, r.URL.Query().Get("token"), time.Now())
	if err != nil {
		http.Error(w, "sign in again", http.StatusForbidden)
		return
	}
	// The token in the address is the proof of sign-in (no cookies), so the page's origin adds nothing to check.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(4096)
	name := r.URL.Query().Get("client_id")
	if name == "" {
		name = user
	}
	c := newClient()
	hello, _ := json.Marshal(map[string]string{"type": "connection", "status": "connected", "client_id": name, "message": "Real-time data stream active"})
	c.offerEvent(hello)
	g.hub.join(c, name)
	defer g.hub.leave(c)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go func() {
		defer cancel()
		for {
			read, done := context.WithTimeout(ctx, idleTimeout)
			_, data, err := conn.Read(read)
			done()
			if err != nil {
				return
			}
			var m struct {
				Type     string          `json:"type"`
				Channels json.RawMessage `json:"channels"`
			}
			if json.Unmarshal(data, &m) != nil {
				continue
			}
			switch m.Type {
			case "ping":
				reply, _ := json.Marshal(map[string]string{"type": "pong", "timestamp": time.Now().Format("2006-01-02T15:04:05.000000")})
				c.offerEvent(reply)
			case "subscribe":
				if m.Channels == nil {
					m.Channels = json.RawMessage("[]")
				}
				reply, _ := json.Marshal(map[string]any{"type": "subscribed", "channels": m.Channels})
				c.offerEvent(reply)
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.wake:
		}
		due, ok := c.take()
		for _, m := range due {
			write, done := context.WithTimeout(ctx, writeTimeout)
			err := conn.Write(write, websocket.MessageText, m)
			done()
			if err != nil {
				return
			}
		}
		if !ok {
			conn.Close(websocket.StatusTryAgainLater, "too slow")
			return
		}
	}
}

// follow keeps the one connection to the backend open and publishes what arrives.
func (g *gateway) follow(ctx context.Context) {
	for ctx.Err() == nil {
		err := g.followOnce(ctx)
		g.hub.setUpstream(false)
		if ctx.Err() == nil {
			log.Printf("backend connection lost: %v; trying again", err)
		}
		select {
		case <-ctx.Done():
		case <-time.After(g.retry):
		}
	}
}

func (g *gateway) followOnce(ctx context.Context) error {
	dial, done := context.WithTimeout(ctx, 5*time.Second)
	defer done()
	conn, _, err := websocket.Dial(dial, g.upstream+"?client_id=realtime-gateway&token="+serviceToken(g.secret, time.Now()), nil)
	if err != nil {
		return fmt.Errorf("cannot connect to the backend") // the library's error would repeat the token
	}
	defer conn.CloseNow()
	conn.SetReadLimit(4 << 20)
	g.hub.setUpstream(true)
	log.Print("connected to the backend")
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		tick := time.NewTicker(pingEvery)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				write, done := context.WithTimeout(ctx, writeTimeout)
				err := conn.Write(write, websocket.MessageText, []byte(`{"type":"ping"}`))
				done()
				if err != nil {
					cancel()
					return
				}
			}
		}
	}()
	for {
		// The backend answers pings even when there is nothing to report, so this much silence means it hangs.
		read, done := context.WithTimeout(ctx, 3*pingEvery)
		kind, data, err := conn.Read(read)
		done()
		if err != nil {
			return err
		}
		if kind == websocket.MessageText {
			g.hub.relay(data)
		}
	}
}
