package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	roleAdmin    = "admin"
	roleOperator = "operator"
	roleViewer   = "viewer"
	signInLasts  = 24 * time.Hour
	hashRounds   = 29000
)

type user struct {
	name, email, role, hash string
	active                  *bool
}

// roleName is one spelling for a role. Older databases hold "Admin", " viewer " or "UserRole.VIEWER".
func roleName(v any) string {
	return strings.TrimPrefix(strings.ToLower(strings.TrimSpace(str(v))), "userrole.")
}

func (u *user) may(need access) error {
	switch {
	case need == admin && u.role != roleAdmin:
		return fail(403, "Admin access required")
	case need == operator && u.role != roleAdmin && u.role != roleOperator:
		return fail(403, "Operator or admin access required")
	}
	return nil
}

func (a *app) findUser(r *http.Request, name string) (*user, error) {
	row, err := one(r.Context(), a.db, "SELECT username, email, hashed_password, role, is_active FROM users WHERE username=$1", name)
	if row == nil || err != nil {
		return nil, err
	}
	u := &user{name: str(row["username"]), email: str(row["email"]), role: roleName(row["role"]), hash: str(row["hashed_password"])}
	if active, ok := row["is_active"].(bool); ok {
		u.active = &active
	}
	return u, nil
}

func (a *app) signedIn(r *http.Request) (*user, error) {
	scheme, token, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "bearer") || token == "" {
		return nil, fail(401, "Not authenticated")
	}
	name, err := verifyToken(a.secret, token, time.Now())
	if err != nil {
		return nil, fail(401, "Could not validate credentials")
	}
	u, err := a.findUser(r, name)
	if err != nil {
		return nil, err
	}
	if u == nil || u.active != nil && !*u.active {
		return nil, fail(401, "Could not validate credentials")
	}
	return u, nil
}

// The stored form is passlib's "$pbkdf2-sha256$rounds$salt$hash", so existing passwords keep working both ways.
var passBase64 = base64.NewEncoding("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789./").WithPadding(base64.NoPadding)

func passwordMatches(password, stored string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 5 || parts[1] != "pbkdf2-sha256" {
		return false
	}
	rounds, err := strconv.Atoi(parts[2])
	salt, saltErr := passBase64.DecodeString(parts[3])
	want, hashErr := passBase64.DecodeString(parts[4])
	if err != nil || saltErr != nil || hashErr != nil || rounds < 1 || rounds > 10_000_000 || len(want) != sha256.Size {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, rounds, len(want))
	return err == nil && subtle.ConstantTimeCompare(got, want) == 1
}

func hashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	key, err := pbkdf2.Key(sha256.New, password, salt, hashRounds, sha256.Size)
	return fmt.Sprintf("$pbkdf2-sha256$%d$%s$%s", hashRounds, passBase64.EncodeToString(salt), passBase64.EncodeToString(key)), err
}

func (a *app) session(u *user) M {
	claims, _ := json.Marshal(M{"sub": u.name, "role": u.role, "exp": time.Now().Add(signInLasts).Unix()})
	return M{"access_token": signToken(a.secret, claims), "token_type": "bearer", "username": u.name, "role": u.role}
}

type newUser struct {
	Username string  `json:"username"`
	Email    string  `json:"email"`
	Password string  `json:"password"`
	Role     *string `json:"role,omit"`
}

func (a *app) addUser(r *request, in newUser, role string) (any, error) {
	for _, check := range []struct{ column, value, message string }{{"username", in.Username, "Username already registered"}, {"email", in.Email, "Email already registered"}} {
		if found, err := one(r.Context(), a.db, "SELECT 1 AS x FROM users WHERE "+check.column+"=$1", check.value); err != nil {
			return nil, err
		} else if found != nil {
			return nil, fail(400, check.message)
		}
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		return nil, err
	}
	_, err = insert(r.Context(), a.db, "users", M{"username": in.Username, "email": in.Email, "hashed_password": hash, "role": role, "is_active": true})
	if duplicate(err) {
		return nil, fail(400, "Username already registered")
	}
	return M{"username": in.Username, "email": in.Email, "role": role}, err
}

func (a *app) accounts() {
	a.handle("POST /auth/register", public, func(r *request) (any, error) {
		var in newUser
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		first, err := one(r.Context(), a.db, "SELECT 1 AS x FROM users LIMIT 1")
		if err != nil {
			return nil, err
		}
		role := roleAdmin // the very first account can configure the system
		if first != nil {
			if role = roleViewer; a.env == "production" {
				return nil, fail(403, "Public registration disabled. Contact system administrator.")
			}
		}
		return a.addUser(r, in, role)
	})
	a.handle("POST /auth/login", public, func(r *request) (any, error) {
		r.Body = http.MaxBytesReader(r.w, r.Body, 1<<20)
		name, password := r.PostFormValue("username"), r.PostFormValue("password")
		if name == "" || password == "" {
			return nil, invalid("missing", "Field required", "body", "username")
		}
		u, err := a.findUser(r.Request, name)
		if err != nil {
			return nil, err
		}
		if u == nil || u.active != nil && !*u.active || !passwordMatches(password, u.hash) {
			return nil, fail(401, "Incorrect username or password")
		}
		return a.session(u), nil
	})
	// Signs the rig PC's own screen in without a password. Off unless KIOSK_USERNAME is set; only for a connection from
	// this very computer; never as an administrator.
	a.handle("POST /auth/kiosk-login", public, func(r *request) (any, error) {
		name, from := strings.TrimSpace(os.Getenv("KIOSK_USERNAME")), address(r.Request)
		if name == "" || from != "127.0.0.1" && from != "::1" {
			return nil, fail(403, "Automatic sign-in is not available on this computer. Please sign in.")
		}
		u, err := a.findUser(r.Request, name)
		if err != nil {
			return nil, err
		}
		if u == nil || !value(u.active) || u.role == roleAdmin {
			return nil, fail(403, "Automatic sign-in is not set up correctly. Please sign in.")
		}
		return a.session(u), nil
	})
	a.handle("GET /auth/users", admin, func(r *request) (any, error) {
		rows, err := all(r.Context(), a.db, "SELECT username, email, role FROM users ORDER BY id")
		for _, row := range rows {
			row["role"] = roleName(row["role"])
		}
		return rows, err
	})
	a.handle("POST /auth/users", admin, func(r *request) (any, error) {
		var in newUser
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		role := roleViewer
		if in.Role != nil {
			role = strings.ToLower(strings.TrimSpace(*in.Role))
		}
		if role != roleAdmin && role != roleOperator && role != roleViewer {
			return nil, fail(400, "Invalid role. Allowed roles: admin, operator, viewer")
		}
		out, err := a.addUser(r, in, role)
		return created{out}, err
	})
	a.handle("DELETE /auth/users/{name}", admin, func(r *request) (any, error) {
		target, err := a.findUser(r.Request, r.PathValue("name"))
		if err != nil {
			return nil, err
		}
		if target == nil {
			return nil, fail(404, "User not found")
		}
		if target.name == r.user.name {
			return nil, fail(400, "You cannot delete your own account")
		}
		if target.role == roleAdmin {
			rows, err := all(r.Context(), a.db, "SELECT role FROM users")
			if err != nil {
				return nil, err
			}
			admins := 0
			for _, row := range rows {
				if roleName(row["role"]) == roleAdmin {
					admins++
				}
			}
			if admins <= 1 {
				return nil, fail(400, "Cannot delete the last admin user")
			}
		}
		_, err = a.db.Exec(r.Context(), "DELETE FROM users WHERE username=$1", target.name)
		return noContent{}, err
	})
	a.handle("POST /auth/verify-pin", operator, func(r *request) (any, error) {
		var in struct {
			Pin string `json:"pin"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		return M{"success": true}, pins.check(r.user.name, in.Pin)
	})
}

// ── The manager PIN ──────────────────────────────────────────────────────────────────────────────────────────────────

const (
	maxPinFailures = 5
	pinLockout     = 300 * time.Second
	minPinLength   = 4
)

type pinGuard struct {
	mu       sync.Mutex
	failures map[string]pinFailures
	now      func() time.Time
}

type pinFailures struct {
	count int
	since time.Time
}

var pins = &pinGuard{failures: map[string]pinFailures{}, now: time.Now}

func managerPin() string { return strings.TrimSpace(os.Getenv("MANAGER_PIN")) }

// check refuses with 403, never 401: a wrong PIN must not sign the user out.
func (g *pinGuard) check(name, pin string) error {
	expected := managerPin()
	if len(expected) < minPinLength {
		return fail(403, "No manager PIN is configured on this computer.")
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	f := g.failures[name]
	if f.count >= maxPinFailures {
		if wait := pinLockout - g.now().Sub(f.since); wait > 0 {
			return fail(429, "Too many wrong PIN attempts. Try again in %d min.", int(math.Ceil(wait.Minutes())))
		}
		f.count = 0
	}
	if subtle.ConstantTimeCompare([]byte(pin), []byte(expected)) != 1 {
		g.failures[name] = pinFailures{f.count + 1, g.now()}
		return fail(403, "Manager PIN is missing or wrong. Nothing was sent.")
	}
	delete(g.failures, name)
	return nil
}
