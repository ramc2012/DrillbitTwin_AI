package main

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"os"
	"strings"
)

func (s *server) requireUser(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	username, role, ok := verifyHS256(token, s.secret)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
		return "", "", false
	}
	var storedRole string
	err := s.db.QueryRow(r.Context(), "SELECT role FROM users WHERE username = $1", username).Scan(&storedRole)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Could not validate credentials"})
		return "", "", false
	}
	if storedRole != "" {
		role = storedRole
	}
	return username, role, true
}

func (s *server) register(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
		return
	}
	var body struct {
		Username string `json:"username"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil || strings.TrimSpace(body.Username) == "" || strings.TrimSpace(body.Email) == "" || body.Password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid user"})
		return
	}
	var count int
	if err := s.db.QueryRow(r.Context(), "SELECT COUNT(*) FROM users").Scan(&count); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	if strings.EqualFold(os.Getenv("ENV"), "production") && count > 0 {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Public registration disabled. Contact system administrator."})
		return
	}
	role := "viewer"
	if count == 0 {
		role = "admin"
	}
	s.insertUser(w, r, body.Username, body.Email, body.Password, role, http.StatusOK)
}

func (s *server) users(w http.ResponseWriter, r *http.Request) {
	_, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Admin access required"})
		return
	}
	switch r.Method {
	case http.MethodGet:
		rows, err := s.db.Query(r.Context(), "SELECT username, email, role FROM users ORDER BY id")
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		defer rows.Close()
		out := []map[string]any{}
		for rows.Next() {
			var username, email, userRole string
			if err := rows.Scan(&username, &email, &userRole); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
				return
			}
			out = append(out, map[string]any{"username": username, "email": email, "role": userRole})
		}
		writeJSON(w, http.StatusOK, out)
	case http.MethodPost:
		var body struct {
			Username string `json:"username"`
			Email    string `json:"email"`
			Password string `json:"password"`
			Role     string `json:"role"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid user"})
			return
		}
		userRole := strings.ToLower(strings.TrimSpace(body.Role))
		if userRole == "" {
			userRole = "viewer"
		}
		if userRole != "admin" && userRole != "operator" && userRole != "viewer" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid role. Allowed roles: admin, operator, viewer"})
			return
		}
		s.insertUser(w, r, body.Username, body.Email, body.Password, userRole, http.StatusCreated)
	default:
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
	}
}

func (s *server) deleteUser(w http.ResponseWriter, r *http.Request) {
	username, role, ok := s.requireUser(w, r)
	if !ok {
		return
	}
	if role != "admin" {
		writeJSON(w, http.StatusForbidden, map[string]any{"detail": "Admin access required"})
		return
	}
	if r.Method != http.MethodDelete {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
		return
	}
	target := strings.TrimPrefix(r.URL.Path, "/auth/users/")
	if target == "" || strings.Contains(target, "/") {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "User not found"})
		return
	}
	var targetRole string
	if err := s.db.QueryRow(r.Context(), "SELECT role FROM users WHERE username = $1", target).Scan(&targetRole); err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"detail": "User not found"})
		return
	}
	if target == username {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "You cannot delete your own account"})
		return
	}
	if targetRole == "admin" {
		var admins int
		_ = s.db.QueryRow(r.Context(), "SELECT COUNT(*) FROM users WHERE role = 'admin'").Scan(&admins)
		if admins <= 1 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Cannot delete the last admin user"})
			return
		}
	}
	if _, err := s.db.Exec(r.Context(), "DELETE FROM users WHERE username = $1", target); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) verifyPin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"detail": "Method not allowed"})
		return
	}
	pin := strings.TrimSpace(os.Getenv("MANAGER_PIN"))
	if pin == "" {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": "MANAGER_PIN not configured in environment"})
		return
	}
	var body struct {
		Pin string `json:"pin"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid PIN"})
		return
	}
	if body.Pin == pin {
		writeJSON(w, http.StatusOK, map[string]any{"success": true})
		return
	}
	writeJSON(w, http.StatusUnauthorized, map[string]any{"detail": "Invalid Manager PIN"})
}

func (s *server) insertUser(w http.ResponseWriter, r *http.Request, username, email, password, role string, status int) {
	username = strings.TrimSpace(username)
	email = strings.TrimSpace(email)
	if username == "" || email == "" || password == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Invalid user"})
		return
	}
	var exists bool
	_ = s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM users WHERE username = $1)", username).Scan(&exists)
	if exists {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Username already registered"})
		return
	}
	_ = s.db.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM users WHERE email = $1)", email).Scan(&exists)
	if exists {
		writeJSON(w, http.StatusBadRequest, map[string]any{"detail": "Email already registered"})
		return
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": "Could not hash password"})
		return
	}
	hash, err := hashPasslib(password, salt, 29000)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": "Could not hash password"})
		return
	}
	_, err = s.db.Exec(r.Context(), `
		INSERT INTO users (username, email, hashed_password, role, is_active)
		VALUES ($1, $2, $3, $4, true)`, username, email, hash, role)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	writeJSON(w, status, map[string]any{"username": username, "email": email, "role": role})
}
