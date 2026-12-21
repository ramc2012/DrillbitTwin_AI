package main

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func (s *server) messages(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/messages"), "/")
	switch {
	case path == "" && r.Method == http.MethodGet:
		s.listMessages(w, r)
	case path == "" && r.Method == http.MethodPost:
		s.createMessage(w, r)
	case strings.HasSuffix(path, "/ack") && r.Method == http.MethodPost:
		s.ackMessage(w, r, strings.TrimSuffix(path, "/ack"))
	case strings.HasSuffix(path, "/reply") && r.Method == http.MethodPost:
		s.replyMessage(w, r, strings.TrimSuffix(path, "/reply"))
	default:
		s.proxyPython(w, r)
	}
}

func (s *server) listMessages(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.requireUser(w, r); !ok {
		return
	}
	limit := 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			limit = parsed
		}
	}
	if limit < 1 {
		limit = 1
	}
	if limit > 200 {
		limit = 200
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT id, message_type, priority, COALESCE(subject, ''), body, status, sender_username,
		       acknowledged_by, COALESCE(reply_text, ''), replied_by, created_at, acknowledged_at, replied_at, updated_at
		FROM rig_messages ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $1`, limit)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		item, err := scanMessage(rows)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		out = append(out, item)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) createMessage(w http.ResponseWriter, r *http.Request) {
	username, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	var body struct {
		MessageType string `json:"message_type"`
		Priority    string `json:"priority"`
		Subject     string `json:"subject"`
		Body        string `json:"body"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.Body) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid message"})
		return
	}
	var id int
	err := s.db.QueryRow(r.Context(), `
		INSERT INTO rig_messages (message_type, priority, subject, body, status, sender_username, created_at, updated_at)
		VALUES ($1, $2, $3, $4, 'sent', $5, now(), now()) RETURNING id`,
		normalizeMessageType(body.MessageType), normalizePriority(body.Priority), strings.TrimSpace(body.Subject), strings.TrimSpace(body.Body), username).Scan(&id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	item, err := s.loadMessage(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *server) ackMessage(w http.ResponseWriter, r *http.Request, idRaw string) {
	username, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	id, err := strconv.Atoi(strings.Trim(idRaw, "/"))
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Message not found"})
		return
	}
	tag, err := s.db.Exec(r.Context(), `
		UPDATE rig_messages SET status = 'acknowledged', acknowledged_by = $1, acknowledged_at = now(), updated_at = now()
		WHERE id = $2`, username, id)
	if err != nil || tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Message not found"})
		return
	}
	item, err := s.loadMessage(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *server) replyMessage(w http.ResponseWriter, r *http.Request, idRaw string) {
	username, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" && role != "operator" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Operator or admin access required"})
		return
	}
	id, err := strconv.Atoi(strings.Trim(idRaw, "/"))
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Message not found"})
		return
	}
	var body struct {
		ReplyText string `json:"reply_text"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.ReplyText) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid reply"})
		return
	}
	tag, err := s.db.Exec(r.Context(), `
		UPDATE rig_messages SET reply_text = $1, replied_by = $2, replied_at = now(), updated_at = now()
		WHERE id = $3`, strings.TrimSpace(body.ReplyText), username, id)
	if err != nil || tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "Message not found"})
		return
	}
	item, err := s.loadMessage(r, id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *server) loadMessage(r *http.Request, id int) (map[string]any, error) {
	row := s.db.QueryRow(r.Context(), `
		SELECT id, message_type, priority, COALESCE(subject, ''), body, status, sender_username,
		       acknowledged_by, COALESCE(reply_text, ''), replied_by, created_at, acknowledged_at, replied_at, updated_at
		FROM rig_messages WHERE id = $1`, id)
	return scanMessage(row)
}

func scanMessage(row wellScanner) (map[string]any, error) {
	var id int
	var messageType, priority, subject, body, status, sender, reply string
	var acknowledgedBy, repliedBy *string
	var created, acknowledged, replied, updated *time.Time
	if err := row.Scan(&id, &messageType, &priority, &subject, &body, &status, &sender, &acknowledgedBy, &reply, &repliedBy, &created, &acknowledged, &replied, &updated); err != nil {
		return nil, err
	}
	return map[string]any{
		"id": id, "messageType": messageType, "priority": priority, "subject": subject, "body": body,
		"status": status, "senderUsername": sender, "acknowledgedBy": acknowledgedBy, "replyText": reply,
		"repliedBy": repliedBy, "createdAt": isoNaive(created), "acknowledgedAt": isoNaive(acknowledged),
		"repliedAt": isoNaive(replied), "updatedAt": isoNaive(updated),
	}, nil
}

func normalizeMessageType(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "instruction", "warning", "safety", "maintenance", "network", "etp":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return "general"
	}
}

func normalizePriority(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "low", "high", "critical":
		return strings.ToLower(strings.TrimSpace(value))
	default:
		return "normal"
	}
}

func isoNaive(value *time.Time) any {
	if value == nil {
		return nil
	}
	return value.UTC().Format("2006-01-02T15:04:05.999999")
}
