package main

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"os"
	"strconv"
	"strings"
	"time"
)

// Commands to rig equipment. This file is the only place in the server that can send one.
//
// The product monitors: sending is OFF unless the rig switches it on (PLC_WRITES_ENABLED=1 in config.env). Then every
// write needs a signed-in operator or administrator, the manager PIN, a device that is not monitored-only plant, a register
// that is in the saved map with approved limits, and an audit row stored BEFORE anything is sent. Whatever is not known to
// be allowed is refused.

const (
	connectWait = 3 * time.Second
	answerWait  = 3 * time.Second
)

func writesEnabled() (bool, any) {
	if strings.TrimSpace(os.Getenv("PLC_WRITES_ENABLED")) != "1" {
		return false, "Sending values to the PLC is switched off on this computer. DrillBit Twin is monitoring only."
	}
	if len(managerPin()) < minPinLength {
		return false, "Sending values to the PLC is blocked because no manager PIN is configured."
	}
	return true, nil
}

// target is a device that may be written to; only allowed returns one.
type target struct {
	id    any
	name  any
	where string
	slave byte
}

func (a *app) allowed(r *request, id int) (*target, error) {
	if on, why := writesEnabled(); !on {
		return nil, fail(403, "%s", why)
	}
	if err := pins.check(r.user.name, r.Header.Get("X-Safety-PIN")); err != nil {
		return nil, err
	}
	d, err := one(r.Context(), a.db, "SELECT * FROM modbus_devices WHERE id=$1", id)
	if err != nil {
		return nil, err
	}
	if d == nil {
		return nil, fail(404, "Modbus Device not found")
	}
	if kind := str(d["device_type"]); isReadOnly(kind) {
		what := "a gas blending skid controller"
		if isGenerator(kind) {
			what = "a generator controller"
		}
		return nil, fail(403, "'%s' is %s and is read-only. DrillBit Twin never writes to monitored plant.", str(d["name"]), what)
	}
	host := str(d["ip_address"])
	if host == "" {
		return nil, fail(400, "Device has no IP address configured")
	}
	port, _ := d["port"].(int)
	slave, ok := d["slave_id"].(int)
	if !ok || slave < 0 || slave > 255 {
		return nil, fail(400, "Device has no valid slave ID configured")
	}
	return &target{d["id"], d["name"], net.JoinHostPort(host, strconv.Itoa(port)), byte(slave)}, nil
}

// approved returns the register's name when it is in the saved map and the value is inside its approved limits.
func (a *app) approved(ctx context.Context, device any, address int, raw float64, coil bool) (string, error) {
	kind := "holding"
	if coil {
		kind = "coil"
	}
	reg, err := one(ctx, a.db, "SELECT * FROM modbus_registers WHERE device_id=$1 AND address=$2 AND register_type=$3 ORDER BY id LIMIT 1", device, address, kind)
	if err != nil {
		return "", err
	}
	if reg == nil {
		return "", fail(400, "Register %d is not in this device's register map. Nothing was sent.", address)
	}
	name := str(reg["field_name"])
	if coil {
		return name, nil
	}
	if math.IsNaN(raw) || math.IsInf(raw, 0) {
		return "", fail(400, "The value is not a number. Nothing was sent.")
	}
	low, hasLow := float(reg["min_value"])
	high, hasHigh := float(reg["max_value"])
	if !hasLow || !hasHigh {
		return "", fail(400, "%s has no approved minimum and maximum. An administrator must set both in the register map first. Nothing was sent.", name)
	}
	scale, ok := float(reg["scale"])
	if !ok {
		scale = 1
	}
	offset, _ := float(reg["offset"])
	if v := raw*scale + offset; !(low <= v && v <= high) {
		return "", fail(400, "%s = %.6g %s is outside the approved range %.6g to %.6g. Nothing was sent.", name, v, str(reg["unit"]), low, high)
	}
	return name, nil
}

// send records the command, runs it, and records how it ended. If it cannot be recorded, nothing is sent.
func (a *app) send(r *request, t *target, action string, address int, shown string, field any, command func(*modbus) error) error {
	row, err := insert(r.Context(), a.db, "plc_write_audit", M{"created_at": now(), "username": r.user.name, "device_id": t.id, "device_name": t.name, "action": action, "address": address,
		"field_name": field, "value": shown, "outcome": "requested"})
	if err != nil {
		log.Printf("write audit: %v", err)
		return fail(503, "The write could not be recorded in the audit log, so nothing was sent.")
	}
	m, sent := (*modbus)(nil), error(nil)
	if m, sent = openModbus(t.where, t.slave); sent == nil {
		sent = command(m)
		_ = m.conn.Close()
	}
	outcome, detail := "sent", any(nil)
	if sent != nil {
		outcome, detail = "failed", sent.Error()
	}
	log.Printf("PLC write by %s: %s %d = %s on %s: %s", r.user.name, action, address, shown, t.where, outcome)
	// the outcome is stored even if the browser has gone in the meantime
	ctx, done := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer done()
	if _, err := change(ctx, a.db, "plc_write_audit", "id", row["id"], M{"outcome": outcome, "detail": detail}); err != nil {
		log.Printf("write audit: %v", err)
	}
	return sent
}

func pythonBool(v bool) string { // as the audit has always shown it
	if v {
		return "True"
	}
	return "False"
}

func inRange(name string, v, high int) error {
	if v < 0 || v > high {
		return invalid("range", fmt.Sprintf("Input should be 0 to %d", high), "body", name)
	}
	return nil
}

func (a *app) hooter() (t *target, address, bit int) {
	host := strings.TrimSpace(os.Getenv("TWINSTOP_HOOTER_HOST"))
	if on, _ := writesEnabled(); !on || host == "" {
		return nil, 0, 0
	}
	numbers := [4]int{}
	for i, s := range [4][2]string{{"PORT", "502"}, {"SLAVE", "1"}, {"REGISTER", "41"}, {"BIT", "0"}} {
		n, err := strconv.Atoi(strings.TrimSpace(setting("TWINSTOP_HOOTER_"+s[0], s[1])))
		if err != nil || n < 0 || n > [4]int{65535, 255, 65535, 15}[i] {
			return nil, 0, 0
		}
		numbers[i] = n
	}
	return &target{nil, nil, net.JoinHostPort(host, strconv.Itoa(numbers[0])), byte(numbers[1])}, numbers[2], numbers[3]
}

func (a *app) commands() {
	a.handle("GET /modbus/write-status", anyUser, func(*request) (any, error) {
		on, why := writesEnabled()
		t, _, _ := a.hooter()
		return M{"enabled": on, "reason": why, "hooter": t != nil}, nil
	})
	// write checks one request and sends it; values are what goes to consecutive registers, check what is compared with the limits.
	write := func(r *request, device, address int, action, shown string, check []float64, coil, oneName bool, command func(*modbus) error, done M) (any, error) {
		if err := inRange("address", address, 65535); err != nil {
			return nil, err
		}
		t, err := a.allowed(r, device)
		if err != nil {
			return nil, err
		}
		var field any
		for i, v := range check {
			name, err := a.approved(r.Context(), t.id, address+i, v, coil)
			if err != nil {
				return nil, err
			}
			if oneName {
				field = name
			}
		}
		if err := a.send(r, t, action, address, shown, field, command); err != nil {
			return nil, fail(502, "%s", err)
		}
		done["success"], done["address"] = true, address
		return done, nil
	}
	a.handle("POST /modbus/write-coil", operator, func(r *request) (any, error) {
		var in struct {
			Device  int  `json:"device_id"`
			Address int  `json:"address"`
			Value   bool `json:"value"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		return write(r, in.Device, in.Address, "write-coil", pythonBool(in.Value), []float64{0}, true, true, func(m *modbus) error { return m.coil(in.Address, in.Value) }, M{"value": in.Value})
	})
	a.handle("POST /modbus/write-register", operator, func(r *request) (any, error) {
		var in struct {
			Device  int `json:"device_id"`
			Address int `json:"address"`
			Value   int `json:"value"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if err := inRange("value", in.Value, 65535); err != nil {
			return nil, err
		}
		return write(r, in.Device, in.Address, "write-register", strconv.Itoa(in.Value), []float64{float64(in.Value)}, false, true,
			func(m *modbus) error { return m.register(in.Address, uint16(in.Value)) }, M{"value": in.Value})
	})
	a.handle("POST /modbus/write-registers-bulk", operator, func(r *request) (any, error) {
		var in struct {
			Device  int   `json:"device_id"`
			Address int   `json:"address"`
			Values  []int `json:"values"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if n := len(in.Values); n < 1 || n > 123 { // the most that function 16 carries
			return nil, invalid("range", "Give 1 to 123 values", "body", "values")
		}
		words, check := make([]uint16, len(in.Values)), make([]float64, len(in.Values))
		for i, v := range in.Values {
			if err := inRange("values", v, 65535); err != nil {
				return nil, err
			}
			words[i], check[i] = uint16(v), float64(v)
		}
		if in.Address+len(words) > 65536 {
			return nil, invalid("range", "The values do not fit behind this address", "body", "address")
		}
		return write(r, in.Device, in.Address, "write-registers-bulk", strings.ReplaceAll(fmt.Sprint(in.Values), " ", ", "), check, false, false,
			func(m *modbus) error { return m.registers(in.Address, words) }, M{"count": len(words)})
	})
	a.handle("POST /modbus/write-float", operator, func(r *request) (any, error) {
		var in struct {
			Device  int     `json:"device_id"`
			Address int     `json:"address"`
			Value   float64 `json:"value"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if in.Address == 65535 || math.IsInf(float64(float32(in.Value)), 0) {
			return nil, fail(400, "The value does not fit a 32-bit register. Nothing was sent.")
		}
		bits := math.Float32bits(float32(in.Value))
		words := []uint16{uint16(bits), uint16(bits >> 16)} // the PLC expects the low word first (CDAB)
		return write(r, in.Device, in.Address, "write-float", decimal(in.Value), []float64{in.Value}, false, true,
			func(m *modbus) error { return m.registers(in.Address, words) }, M{"count": 2})
	})
	// The rig hooter follows the alarm on screen. An alarm cannot wait for a PIN, so this needs none; it can change only the
	// one bit named in config.env, and only when writing is switched on and an address is entered there.
	a.handle("POST /modbus/twinstop/hooter-sync", operator, func(r *request) (any, error) {
		var in struct {
			Active bool `json:"active"`
		}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if on, why := writesEnabled(); !on {
			return nil, fail(403, "%s", why)
		}
		t, address, bit := a.hooter()
		if t == nil {
			return nil, fail(409, "The rig hooter is not configured on this computer.")
		}
		if err := a.send(r, t, "hooter", address, pythonBool(in.Active), "TWINSTOP hooter", func(m *modbus) error { return m.bit(address, bit, in.Active) }); err != nil {
			return M{"status": "error", "message": err.Error()}, nil // the alarm on screen works without the PLC
		}
		return M{"status": "ok", "physical_state": in.Active}, nil
	})
}

// ── Modbus TCP ───────────────────────────────────────────────────────────────────────────────────────────────────────

type modbus struct {
	conn  net.Conn
	slave byte
	next  uint16
}

func openModbus(where string, slave byte) (*modbus, error) {
	conn, err := net.DialTimeout("tcp", where, connectWait)
	if err != nil {
		return nil, errors.New("Could not connect to PLC at " + where)
	}
	return &modbus{conn: conn, slave: slave}, nil
}

var modbusErrors = map[byte]string{1: "it does not support this function", 2: "it has no such address", 3: "it does not accept this value", 4: "it reported a failure", 6: "it is busy"}

// ask sends one request and returns the answer after the function code. It is never repeated: after a lost answer nobody
// knows whether the command arrived, and that is what is reported.
func (m *modbus) ask(function byte, data []byte) ([]byte, error) {
	m.next++
	frame := binary.BigEndian.AppendUint16(nil, m.next)
	frame = append(frame, 0, 0)
	frame = binary.BigEndian.AppendUint16(frame, uint16(len(data)+2))
	frame = append(append(frame, m.slave, function), data...)
	_ = m.conn.SetDeadline(time.Now().Add(answerWait))
	if _, err := m.conn.Write(frame); err != nil {
		return nil, errors.New("The connection to the PLC broke while sending")
	}
	var head [8]byte
	if _, err := io.ReadFull(m.conn, head[:]); err != nil {
		return nil, errors.New("The PLC did not answer; it is not known whether the value arrived")
	}
	size := int(binary.BigEndian.Uint16(head[4:]))
	if binary.BigEndian.Uint16(head[:]) != m.next || head[2] != 0 || head[3] != 0 || size < 3 || size > 254 || head[6] != m.slave {
		return nil, errors.New("The PLC gave an answer that does not belong to this command")
	}
	body := make([]byte, size-2)
	if _, err := io.ReadFull(m.conn, body); err != nil {
		return nil, errors.New("The PLC's answer was cut off; it is not known whether the value arrived")
	}
	if head[7] == function|0x80 {
		return nil, fmt.Errorf("The PLC refused: %s (code %d)", or(modbusErrors[body[0]], "unknown reason"), body[0])
	}
	if head[7] != function {
		return nil, errors.New("The PLC gave an answer that does not belong to this command")
	}
	return body, nil
}

func pairOf(a, b int) []byte {
	return binary.BigEndian.AppendUint16(binary.BigEndian.AppendUint16(nil, uint16(a)), uint16(b))
}

func (m *modbus) confirmed(function byte, data []byte) error {
	answer, err := m.ask(function, data)
	if err == nil && (len(answer) < 4 || string(answer[:4]) != string(data[:4])) {
		err = errors.New("The PLC confirmed something other than what was sent")
	}
	return err
}

func (m *modbus) coil(address int, on bool) error {
	v := 0
	if on {
		v = 0xFF00
	}
	return m.confirmed(5, pairOf(address, v))
}

func (m *modbus) register(address int, v uint16) error {
	return m.confirmed(6, pairOf(address, int(v)))
}

func (m *modbus) registers(address int, words []uint16) error {
	data := append(pairOf(address, len(words)), byte(2*len(words)))
	for _, w := range words {
		data = binary.BigEndian.AppendUint16(data, w)
	}
	return m.confirmed(16, data)
}

func (m *modbus) bit(address, bit int, on bool) error {
	answer, err := m.ask(3, pairOf(address, 1))
	if err != nil {
		return err
	}
	if len(answer) != 3 || answer[0] != 2 {
		return errors.New("The PLC gave an answer that does not belong to this command")
	}
	old := binary.BigEndian.Uint16(answer[1:])
	v := old &^ (1 << bit)
	if on {
		v = old | 1<<bit
	}
	if v == old {
		return nil
	}
	return m.register(address, v)
}
