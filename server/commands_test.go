package main

import (
	"encoding/binary"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// plc answers one connection with whatever answer returns for the bytes after the unit number.
func plc(t *testing.T, answer func(request []byte) []byte) string {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	go func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			for {
				head := make([]byte, 7)
				if _, err := io.ReadFull(conn, head); err != nil {
					break
				}
				body := make([]byte, binary.BigEndian.Uint16(head[4:])-1)
				_, _ = io.ReadFull(conn, body)
				out := answer(body)
				if out == nil {
					break
				}
				binary.BigEndian.PutUint16(head[4:], uint16(len(out)+1))
				_, _ = conn.Write(append(head, out...))
			}
			_ = conn.Close()
		}
	}()
	return l.Addr().String()
}

func TestAWriteCountsOnlyWhenThePLCConfirmsIt(t *testing.T) {
	for want, answer := range map[string]func([]byte) []byte{
		"":                                func(b []byte) []byte { return b },
		"refused: it has no such address": func(b []byte) []byte { return []byte{b[0] | 0x80, 2} },
		"something other":                 func(b []byte) []byte { return []byte{b[0], b[1], b[2], 0, 0} },
		"does not belong":                 func(b []byte) []byte { return []byte{3, 2, 0, 0} },
		"not known whether":               func([]byte) []byte { return nil },
	} {
		m, err := openModbus(plc(t, answer), 1)
		if err != nil {
			t.Fatal(err)
		}
		err = m.register(5, 77)
		_ = m.conn.Close()
		if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
			t.Errorf("want %q, got %v", want, err)
		}
	}
}

func TestTheHooterBitLeavesTheOtherBitsAlone(t *testing.T) {
	value, writes := uint16(0xA0F0), 0
	where := plc(t, func(b []byte) []byte {
		if b[0] == 3 {
			return binary.BigEndian.AppendUint16([]byte{3, 2}, value)
		}
		value = binary.BigEndian.Uint16(b[3:])
		writes++
		return b
	})
	for _, step := range []struct {
		on   bool
		want uint16
	}{{true, 0xA0F1}, {true, 0xA0F1}, {false, 0xA0F0}} {
		m, err := openModbus(where, 1)
		if err != nil {
			t.Fatal(err)
		}
		err = m.bit(41, 0, step.on)
		_ = m.conn.Close()
		if err != nil || value != step.want {
			t.Errorf("%v: %x %v", step.on, value, err)
		}
	}
	if writes != 2 {
		t.Errorf("%d writes; nothing may be sent when nothing changes", writes)
	}
}

// Without a database every one of these must already be refused: none may get as far as looking a device up.
func TestCommandsAreOffUnlessSwitchedOn(t *testing.T) {
	a := &app{mux: http.NewServeMux()}
	ask := func(pin string) error {
		r := &request{Request: httptest.NewRequest("POST", "/", nil), user: &user{name: t.Name() + pin}}
		r.Header.Set("X-Safety-PIN", pin)
		_, err := a.allowed(r, 1)
		return err
	}
	for name, c := range map[string]struct {
		on, pin, given string
		status         int
	}{"off by default": {"", "2468", "2468", 403}, "only 1 switches on": {"true", "2468", "2468", 403}, "no PIN configured": {"1", "", "", 403},
		"short PIN configured": {"1", "12", "12", 403}, "wrong PIN": {"1", "2468", "1", 403}, "no PIN given": {"1", "2468", "", 403}} {
		t.Setenv("PLC_WRITES_ENABLED", c.on)
		t.Setenv("MANAGER_PIN", c.pin)
		if e, ok := ask(c.given).(*apiError); !ok || e.status != c.status {
			t.Errorf("%s: %v", name, e)
		}
	}
	t.Setenv("TWINSTOP_HOOTER_HOST", "192.0.2.1")
	t.Setenv("PLC_WRITES_ENABLED", "0")
	if target, _, _ := a.hooter(); target != nil {
		t.Error("the hooter may not be reachable while writing is off")
	}
	if !isReadOnly("catpowerpack") || !isReadOnly("dgb") || isReadOnly("daq10") {
		t.Error("read-only plant")
	}
}
