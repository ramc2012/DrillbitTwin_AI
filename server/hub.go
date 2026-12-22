package main

import (
	"encoding/json"
	"sync"
	"time"
)

const (
	eventQueue  = 64
	snapshotAge = 5 * time.Second
)

// client holds what one screen still has to receive. Live readings are never queued: a slow screen skips to the newest
// one, so it can fall behind in how often it updates but never in how old the readings are. Events (messages, alarms,
// changed settings) are queued in order; a screen too slow even for those is disconnected and reconnects by itself.
type client struct {
	mu      sync.Mutex
	live    []byte
	events  [][]byte
	dropped bool
	wake    chan struct{}
	skipped int
}

func newClient() *client { return &client{wake: make(chan struct{}, 1)} }

func (c *client) signal() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

func (c *client) offerLive(m []byte) {
	c.mu.Lock()
	if c.live != nil {
		c.skipped++
	}
	c.live = m
	c.mu.Unlock()
	c.signal()
}

func (c *client) offerEvent(m []byte) {
	c.mu.Lock()
	if len(c.events) >= eventQueue {
		c.dropped = true
	} else {
		c.events = append(c.events, m)
	}
	c.mu.Unlock()
	c.signal()
}

// take returns everything due, events first, and false once the client must be disconnected.
func (c *client) take() ([][]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := c.events
	if c.live != nil {
		out = append(out, c.live)
	}
	c.events, c.live = nil, nil
	return out, !c.dropped
}

type hub struct {
	mu       sync.Mutex
	clients  map[*client]string
	snapshot []byte
	at       time.Time
	upstream bool
	total    int
	messages int
	now      func() time.Time
}

func newHub() *hub { return &hub{clients: map[*client]string{}, now: time.Now} }

func (h *hub) join(c *client, name string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients[c] = name
	h.total++
	// Only a reading from the last moments: a screen must never open on an old value that looks live.
	if h.snapshot != nil && h.now().Sub(h.at) < snapshotAge {
		c.offerLive(h.snapshot)
	}
}

func (h *hub) leave(c *client) {
	h.mu.Lock()
	delete(h.clients, c)
	h.mu.Unlock()
}

func (h *hub) screens() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

// relay passes on what the Python backend announces. Its readings are left out: this server sends them itself.
func (h *hub) relay(m []byte) {
	var kind struct {
		Type string `json:"_type"`
	}
	if json.Unmarshal(m, &kind) == nil && kind.Type != "" && kind.Type != "realtime_data" {
		h.publish(m)
	}
}

// publish sends a message to every screen.
func (h *hub) publish(m []byte) {
	var kind struct {
		Type       string `json:"type"`
		Underscore string `json:"_type"`
	}
	if json.Unmarshal(m, &kind) != nil {
		return
	}
	live := kind.Underscore == "realtime_data"
	h.mu.Lock()
	defer h.mu.Unlock()
	h.messages++
	if live {
		h.snapshot, h.at = m, h.now()
	}
	for c := range h.clients {
		if live {
			c.offerLive(m)
		} else {
			c.offerEvent(m)
		}
	}
}

func (h *hub) setUpstream(up bool) {
	h.mu.Lock()
	h.upstream = up
	h.mu.Unlock()
}

func (h *hub) ready() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.upstream
}

func (h *hub) stats() map[string]any {
	h.mu.Lock()
	defer h.mu.Unlock()
	skipped := 0
	for c := range h.clients {
		c.mu.Lock()
		skipped += c.skipped
		c.mu.Unlock()
	}
	s := map[string]any{"backend_connected": h.upstream, "screens": len(h.clients), "screens_total": h.total, "messages": h.messages,
		"skipped_for_slow_screens": skipped, "last_reading_age_s": nil}
	if !h.at.IsZero() {
		s["last_reading_age_s"] = h.now().Sub(h.at).Round(100 * time.Millisecond).Seconds()
	}
	return s
}
