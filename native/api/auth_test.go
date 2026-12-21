package main

import "testing"

func TestPasslibRoundTrip(t *testing.T) {
	encoded, err := hashPasslib("admin-local-review", []byte("0123456789abcdef"), 29000)
	if err != nil {
		t.Fatal(err)
	}
	if !verifyPasslib("admin-local-review", encoded) {
		t.Fatal("expected the password to verify")
	}
	if verifyPasslib("wrong", encoded) {
		t.Fatal("wrong password must fail")
	}
}

func TestJWTRoundTrip(t *testing.T) {
	token, err := signHS256("Drillbit_Twin", "admin", "local-review-secret", 60)
	if err != nil {
		t.Fatal(err)
	}
	user, role, ok := verifyHS256(token, "local-review-secret")
	if !ok || user != "Drillbit_Twin" || role != "admin" {
		t.Fatalf("token did not round trip: %s %s %v", user, role, ok)
	}
}