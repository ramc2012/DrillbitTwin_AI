package main

import (
	"context"
	"crypto/subtle"
	"os"
	"slices"
	"strings"
	"unicode/utf8"
)

func messageView(m M) M {
	return M{"id": m["id"], "messageType": m["message_type"], "priority": m["priority"], "subject": str(m["subject"]), "body": m["body"], "status": m["status"],
		"senderUsername": m["sender_username"], "acknowledgedBy": m["acknowledged_by"], "replyText": str(m["reply_text"]), "repliedBy": m["replied_by"], "createdAt": m["created_at"],
		"acknowledgedAt": m["acknowledged_at"], "repliedAt": m["replied_at"], "updatedAt": m["updated_at"]}
}

func oneOf(v, fallback string, allowed ...string) string {
	if v = strings.ToLower(strings.TrimSpace(v)); slices.Contains(allowed, v) {
		return v
	}
	return fallback
}

func (a *app) storeMessage(ctx context.Context, kind, priority, subject, body, sender string) (M, error) {
	at := now()
	row, err := insert(ctx, a.db, "rig_messages", M{"message_type": oneOf(kind, "general", "general", "instruction", "warning", "safety", "maintenance", "network", "etp"),
		"priority": oneOf(priority, "normal", "low", "normal", "high", "critical"), "subject": strings.TrimSpace(subject), "body": body, "status": "sent", "sender_username": sender,
		"created_at": at, "updated_at": at})
	if err != nil {
		return nil, err
	}
	return messageView(row), nil
}

func length(name, v string, low, high int) error {
	if n := utf8.RuneCountInString(v); n < low {
		return invalid("string_too_short", "String should have at least 1 character", "body", name)
	} else if n > high {
		return invalid("string_too_long", "The text is too long", "body", name)
	}
	return nil
}

type centralMessage struct {
	MessageType *string `json:"message_type,omit"`
	Priority    *string `json:"priority,omit"`
	Subject     *string `json:"subject,omit"`
	Body        *string `json:"body,omit"`
	Message     *string `json:"message,omit"`
	Title       *string `json:"title,omit"`
	Sender      *string `json:"sender,omit"`
	SenderUser  *string `json:"sender_username,omit"`
	SenderName  *string `json:"sender_name,omit"`
	Source      *string `json:"source,omit"`
}

func firstOf(list ...*string) string {
	for _, s := range list {
		if value(s) != "" {
			return *s
		}
	}
	return ""
}

// receive stores a message from the central server and shows it on every screen.
func (a *app) receive(ctx context.Context, in centralMessage) (M, error) {
	body := strings.TrimSpace(firstOf(in.Body, in.Message))
	if body == "" {
		return nil, fail(400, "Message body is required")
	}
	sender := or(strings.TrimSpace(firstOf(in.SenderUser, in.SenderName, in.Sender, in.Source)), "central_server")
	m, err := a.storeMessage(ctx, value(in.MessageType), value(in.Priority), firstOf(in.Subject, in.Title), body, sender)
	if err == nil {
		a.live.hub.event(M{"_type": "central_message", "event": "received", "message": m})
	}
	return m, err
}

// centralTokens are the tokens the central server may use. Without any, messages are accepted as before.
func (a *app) centralTokens(ctx context.Context) ([]string, error) {
	out := []string{strings.TrimSpace(os.Getenv("CENTRAL_MESSAGE_TOKEN"))}
	for key, name := range map[string]string{"sync_config": "deviceToken", "etp_config": "token"} {
		v, err := preference(ctx, a.db, key)
		if err != nil {
			return nil, err
		}
		if cfg, ok := v.(M); ok {
			out = append(out, strings.TrimSpace(str(cfg[name])))
		}
	}
	return slices.DeleteFunc(out, func(s string) bool { return s == "" }), nil
}

func (a *app) messages() {
	list := func(r *request) (any, error) {
		limit, err := r.number("limit", 50)
		if err != nil || limit < 1 || limit > 200 {
			return nil, invalid("range", "limit must be 1 to 200", "query", "limit")
		}
		rows, err := all(r.Context(), a.db, "SELECT * FROM rig_messages ORDER BY created_at DESC, id DESC LIMIT $1", int(limit))
		for i := range rows {
			rows[i] = messageView(rows[i])
		}
		return rows, err
	}
	add := func(r *request) (any, error) {
		in := struct {
			Type     string  `json:"message_type,omit"`
			Priority string  `json:"priority,omit"`
			Subject  *string `json:"subject,omit"`
			Body     string  `json:"body"`
		}{Type: "general", Priority: "normal"}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		for _, err := range []error{length("message_type", in.Type, 0, 40), length("priority", in.Priority, 0, 20), length("subject", value(in.Subject), 0, 120), length("body", in.Body, 1, 2000)} {
			if err != nil {
				return nil, err
			}
		}
		m, err := a.storeMessage(r.Context(), in.Type, in.Priority, value(in.Subject), strings.TrimSpace(in.Body), r.user.name)
		return created{m}, err
	}
	for _, path := range []string{"/messages", "/messages/{$}"} {
		a.handle("GET "+path, anyUser, list)
		a.handle("POST "+path, operator, add)
	}
	update := func(r *request, set M) (any, error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		set["updated_at"] = now()
		m, err := change(r.Context(), a.db, "rig_messages", "id", id, set)
		if err != nil {
			return nil, err
		}
		if m == nil {
			return nil, fail(404, "Message not found")
		}
		return messageView(m), nil
	}
	a.handle("POST /messages/{id}/ack", operator, func(r *request) (any, error) {
		return update(r, M{"status": "acknowledged", "acknowledged_by": r.user.name, "acknowledged_at": now()})
	})
	a.handle("POST /messages/{id}/reply", operator, func(r *request) (any, error) {
		var in struct {
			Text string `json:"reply_text"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if err := length("reply_text", in.Text, 1, 2000); err != nil {
			return nil, err
		}
		return update(r, M{"reply_text": strings.TrimSpace(in.Text), "replied_by": r.user.name, "replied_at": now(), "status": "replied"})
	})
	for _, path := range []string{"/messages/incoming", "/messages/receive", "/central-messages", "/central-messages/incoming"} {
		a.handle("POST "+path, public, func(r *request) (any, error) {
			var in centralMessage
			if _, err := r.bind(&in); err != nil {
				return nil, err
			}
			tokens, err := a.centralTokens(r.Context())
			if err != nil {
				return nil, err
			}
			given := strings.TrimSpace(r.Header.Get("Authorization"))
			if len(given) >= 7 && strings.EqualFold(given[:7], "bearer ") {
				given = strings.TrimSpace(given[7:])
			}
			given = or(given, strings.TrimSpace(r.Header.Get("X-Device-Token")))
			known := len(tokens) == 0
			for _, t := range tokens {
				known = known || subtle.ConstantTimeCompare([]byte(t), []byte(given)) == 1
			}
			if !known {
				return nil, fail(401, "Invalid central message token")
			}
			m, err := a.receive(r.Context(), in)
			if err != nil {
				return nil, err
			}
			return created{M{"success": true, "receivedAt": isoNaive(now()), "path": r.URL.Path, "message": m}}, nil
		})
	}
}
