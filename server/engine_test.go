package main

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// Runs with ENGINE set to the built program: cargo build --release in native/engine.
func TestEngineAnswersAndRecovers(t *testing.T) {
	path := os.Getenv("ENGINE")
	if path == "" {
		t.Skip("ENGINE is not set")
	}
	e, ctx := &engine{path: path}, context.Background()
	defer e.close()
	var group sync.WaitGroup
	for i := range 50 {
		group.Go(func() {
			var out M
			if err := e.call(ctx, "echo", M{"i": i, "text": strings.Repeat("ü", 1000*i)}, &out); err != nil || out["i"] != float64(i) {
				t.Errorf("%d: %v %v", i, out["i"], err)
			}
		})
	}
	group.Wait()
	if err := e.call(ctx, "nothing", nil, new(any)); err == nil || !strings.Contains(err.Error(), "no calculation") {
		t.Errorf("unknown calculation: %v", err)
	}
	_, send, answer, err := e.open()
	if err != nil {
		t.Fatal(err)
	}
	_ = send(99, nil) // an unknown request is answered, not fatal
	if a := <-answer; a.err == nil {
		t.Error("no error for an unknown request")
	}
	e.mu.Lock()
	_ = e.in.Close() // it ends; the next request starts another
	e.mu.Unlock()
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		if err = e.call(ctx, "echo", 1, new(any)); err == nil && !e.failed.IsZero() {
			return
		}
	}
	t.Errorf("did not come back: %v", err)
}
