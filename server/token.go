package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

var errToken = errors.New("sign-in token not accepted")

func sign(secret []byte, body string) []byte {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(body))
	return mac.Sum(nil)
}

// verifyToken accepts exactly what backend/auth/utils.py issues: HS256, not expired, with a user name.
func verifyToken(secret []byte, token string, now time.Time) (string, error) {
	parts := strings.Split(token, ".")
	if len(secret) == 0 || len(parts) != 3 {
		return "", errToken
	}
	enc := base64.RawURLEncoding.Strict()
	signature, err := enc.DecodeString(parts[2])
	if err != nil || !hmac.Equal(signature, sign(secret, parts[0]+"."+parts[1])) {
		return "", errToken
	}
	var header struct {
		Alg string `json:"alg"`
	}
	var claims struct {
		Sub string   `json:"sub"`
		Exp *float64 `json:"exp"`
	}
	for i, target := range []any{&header, &claims} {
		raw, err := enc.DecodeString(parts[i])
		if err != nil || json.Unmarshal(raw, target) != nil {
			return "", errToken
		}
	}
	if header.Alg != "HS256" || claims.Sub == "" || claims.Exp == nil || float64(now.Unix()) >= *claims.Exp {
		return "", errToken
	}
	return claims.Sub, nil
}

func signToken(secret, claims []byte) string {
	enc := base64.RawURLEncoding
	body := enc.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + enc.EncodeToString(claims)
	return body + "." + enc.EncodeToString(sign(secret, body))
}

// serviceToken lets the server sign in to the Python backend for a few minutes, with the secret both already share.
func serviceToken(secret []byte, now time.Time) string {
	claims, _ := json.Marshal(map[string]any{"sub": "realtime-gateway", "exp": now.Add(5 * time.Minute).Unix()})
	return signToken(secret, claims)
}
