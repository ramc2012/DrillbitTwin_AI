package main

import (
	"encoding/json"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

var realtimeUpgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

type realtimeHub struct {
	mu      sync.Mutex
	clients int
	sent    atomic.Int64
	last    atomic.Int64
}

func (s *server) realtime(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	username, _, ok := verifyHS256(token, s.secret)
	if !ok {
		http.Error(w, "unauthorized", http.StatusForbidden)
		return
	}
	var stored string
	if err := s.db.QueryRow(r.Context(), "SELECT username FROM users WHERE username = $1", username).Scan(&stored); err != nil {
		http.Error(w, "unauthorized", http.StatusForbidden)
		return
	}
	conn, err := realtimeUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	clientID := r.URL.Query().Get("client_id")
	if clientID == "" {
		clientID = username
	}
	s.hub.mu.Lock()
	s.hub.clients++
	s.hub.mu.Unlock()
	defer func() {
		s.hub.mu.Lock()
		s.hub.clients--
		s.hub.mu.Unlock()
	}()
	_ = conn.WriteJSON(map[string]any{
		"type": "connection", "status": "connected", "client_id": clientID, "message": "Real-time data stream active",
	})

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			_, raw, err := conn.ReadMessage()
			if err != nil {
				return
			}
			var message map[string]any
			if json.Unmarshal(raw, &message) != nil {
				continue
			}
			switch message["type"] {
			case "ping":
				_ = conn.WriteJSON(map[string]any{"type": "pong", "timestamp": time.Now().Format(time.RFC3339Nano)})
			case "subscribe":
				_ = conn.WriteJSON(map[string]any{"type": "subscribed", "channels": message["channels"]})
			}
		}
	}()

	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-done:
			return
		case <-ticker.C:
			payload, err := s.cachedLatest(r.Context())
			if err != nil {
				continue
			}
			message := make(map[string]any, len(payload)+1)
			for key, value := range payload {
				message[key] = value
			}
			message["_type"] = "realtime_data"
			if err := conn.WriteJSON(message); err != nil {
				return
			}
			s.hub.sent.Add(1)
			s.hub.last.Store(time.Now().Unix())
		}
	}
}

func (s *server) wsStats(w http.ResponseWriter, _ *http.Request) {
	s.hub.mu.Lock()
	clients := s.hub.clients
	s.hub.mu.Unlock()
	var last any
	if stamp := s.hub.last.Load(); stamp > 0 {
		last = time.Unix(stamp, 0).UTC().Format(time.RFC3339)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"active_connections": clients,
		"total_messages_sent": s.hub.sent.Load(),
		"last_broadcast_time": last,
	})
}
