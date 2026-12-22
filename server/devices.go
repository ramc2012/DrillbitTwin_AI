package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"log"
	"net"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// The register map a new device of each type starts with. The CAT addresses are from LEBE0010 Appendix A; those of the
// gas skid and several DAQ-10 channels are placeholders until the real map is entered.
//
//go:embed registers.json
var registerTemplates []byte

// Plant that is monitored only: generator controllers and the gas blending skid. Never written to.
func isGenerator(kind string) bool { return kind == "catpowerpack" }
func isReadOnly(kind string) bool  { return isGenerator(kind) || kind == "dgb" }

type deviceFields struct {
	Name        *string `json:"name,omit"`
	Kind        string  `json:"device_type,omit"`
	Enabled     bool    `json:"is_enabled,omit"`
	Address     *string `json:"ip_address,omit"`
	Port        int     `json:"port,omit"`
	Slave       int     `json:"slave_id,omit"`
	Protocol    string  `json:"protocol,omit"`
	Baud        int     `json:"baud_rate,omit"`
	Timeout     string  `json:"timeout,omit"`
	Measurement string  `json:"measurement_name,omit"`
	Interval    *string `json:"poll_interval,omit"`
	Slot        *string `json:"generator_slot,omit"`
}

type registerFields struct {
	Name     string   `json:"field_name"`
	Kind     string   `json:"register_type,omit"`
	Function *int     `json:"function_code,omit"`
	Address  int      `json:"address,omit"`
	Type     string   `json:"data_type,omit"`
	Order    string   `json:"byte_order,omit"`
	Scale    float64  `json:"scale,omit"`
	Offset   float64  `json:"offset,omit"`
	Unit     *string  `json:"unit,omit"`
	Min      *float64 `json:"min_value,omit"`
	Max      *float64 `json:"max_value,omit"`
	RawMin   *float64 `json:"raw_min,omit"`
	RawMax   *float64 `json:"raw_max,omit"`
}

func newRegister() registerFields {
	read := 3
	return registerFields{Kind: "holding", Function: &read, Type: "FLOAT32", Order: "ABCD", Scale: 1}
}

func deviceView(row M, registers []M) M {
	delete(row, "updated_at")
	row["registers"] = registers
	return row
}

func (a *app) devices(ctx context.Context, db querier, where string, args ...any) ([]M, error) {
	rows, err := all(ctx, db, "SELECT * FROM modbus_devices "+where, args...)
	if err != nil {
		return nil, err
	}
	registers, err := all(ctx, db, "SELECT * FROM modbus_registers ORDER BY id")
	if err != nil {
		return nil, err
	}
	of := map[any][]M{}
	for _, reg := range registers {
		of[reg["device_id"]] = append(of[reg["device_id"]], reg)
	}
	for i, row := range rows {
		rows[i] = deviceView(row, append([]M{}, of[row["id"]]...))
	}
	return rows, nil
}

func (a *app) device(ctx context.Context, db querier, id int) (M, error) {
	rows, err := a.devices(ctx, db, "WHERE id=$1", id)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, fail(404, "Device not found")
	}
	return rows[0], nil
}

// slotFor gives a generator controller its own slot, which is what keeps the four power packs apart everywhere else.
func slotFor(ctx context.Context, db querier, device M, wanted string) (any, error) {
	if !isGenerator(str(device["device_type"])) {
		return nil, nil
	}
	rows, err := all(ctx, db, "SELECT generator_slot FROM modbus_devices WHERE id <> $1 AND generator_slot <> ''", device["id"])
	if err != nil {
		return nil, err
	}
	taken := func(slot string) bool {
		return slices.ContainsFunc(rows, func(r M) bool { return r["generator_slot"] == slot })
	}
	if wanted = strings.ToLower(strings.TrimSpace(or(wanted, str(device["generator_slot"])))); wanted == "" {
		for _, slot := range slots {
			if !taken(slot) {
				return slot, nil
			}
		}
		return nil, fail(409, "All four generator slots (gs1-gs4) are already in use")
	}
	if !slices.Contains(slots, wanted) {
		return nil, fail(400, "Generator slot must be one of %s", strings.Join(slots, ", "))
	}
	if taken(wanted) {
		return nil, fail(409, "Generator slot %s is already used by another device", wanted)
	}
	return wanted, nil
}

// saveDevice runs one change of the device tables and then rewrites the collector's configuration.
func (a *app) saveDevice(ctx context.Context, work func(pgx.Tx) (int, error)) (any, error) {
	id := 0
	err := a.transaction(ctx, func(tx pgx.Tx) (err error) {
		if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('modbus-devices', 0))"); err == nil { // two changes at once cannot take the same slot
			id, err = work(tx)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	if err := a.writeCollector(ctx); err != nil {
		log.Printf("collector configuration: %v", err)
		return nil, fail(500, "The device was saved, but the collector's configuration could not be written, so readings continue with the old one. Save again; if it repeats, see logs/web.log.")
	}
	if id == 0 {
		return nil, nil
	}
	return a.device(ctx, a.db, id)
}

func addRegisters(ctx context.Context, tx pgx.Tx, device int, list []registerFields) error {
	for _, reg := range list {
		row := columns(reg)
		row["device_id"] = device
		if _, err := insert(ctx, tx, "modbus_registers", row); err != nil {
			return err
		}
	}
	return nil
}

func template(kind string) ([]registerFields, error) {
	var all M
	if err := json.Unmarshal(registerTemplates, &all); err != nil {
		return nil, err
	}
	rows, _ := all[kind].([]any)
	out := make([]registerFields, len(rows))
	for i, row := range rows {
		var problems []M
		out[i] = newRegister()
		out[i].Function = nil // as the template says, and nothing where it does not
		assign(row.(M), reflect.ValueOf(&out[i]).Elem(), nil, &problems)
	}
	return out, nil
}

func (a *app) deviceRoutes() {
	list := func(r *request) (any, error) { return a.devices(r.Context(), a.db, "ORDER BY created_at DESC") }
	add := func(r *request) (any, error) {
		in := deviceFields{Kind: "engine", Enabled: true, Port: 502, Slave: 1, Protocol: "tcp", Baud: 9600, Timeout: "1s", Measurement: "rig_sensors"}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		if in.Name == nil {
			return nil, invalid("missing", "Field required", "body", "name")
		}
		registers, err := template(in.Kind)
		if err != nil {
			return nil, err
		}
		return a.saveDevice(r.Context(), func(tx pgx.Tx) (int, error) {
			row := columns(in)
			row["created_at"], row["generator_slot"] = now(), nil
			row, err := insert(r.Context(), tx, "modbus_devices", row)
			if err != nil {
				return 0, err
			}
			id := row["id"].(int)
			slot, err := slotFor(r.Context(), tx, row, value(in.Slot))
			if err != nil {
				return 0, err
			}
			if _, err := change(r.Context(), tx, "modbus_devices", "id", id, M{"generator_slot": slot}); err != nil {
				return 0, err
			}
			return id, addRegisters(r.Context(), tx, id, registers)
		})
	}
	for _, path := range []string{"/modbus-config", "/modbus-config/{$}"} {
		a.handle("GET "+path, anyUser, list)
		a.handle("POST "+path, admin, add)
	}
	a.handle("PUT /modbus-config/{id}", admin, func(r *request) (any, error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		var in deviceFields
		given, err := r.bind(&in)
		if err != nil {
			return nil, err
		}
		return a.saveDevice(r.Context(), func(tx pgx.Tx) (int, error) {
			row, err := a.device(r.Context(), tx, id)
			if err != nil {
				return 0, err
			}
			set := M{}
			for name, v := range columns(in) {
				if given[name] && name != "generator_slot" {
					set[name], row[name] = v, v
				}
			}
			if in.Slot != nil || !isGenerator(str(row["device_type"])) {
				if set["generator_slot"], err = slotFor(r.Context(), tx, row, value(in.Slot)); err != nil {
					return 0, err
				}
			}
			if len(set) > 0 {
				_, err = change(r.Context(), tx, "modbus_devices", "id", id, set)
			}
			return id, err
		})
	})
	a.handle("DELETE /modbus-config/{id}", admin, func(r *request) (any, error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		_, err = a.saveDevice(r.Context(), func(tx pgx.Tx) (int, error) {
			if _, err := tx.Exec(r.Context(), "DELETE FROM modbus_registers WHERE device_id=$1", id); err != nil {
				return 0, err
			}
			done, err := tx.Exec(r.Context(), "DELETE FROM modbus_devices WHERE id=$1", id)
			if err == nil && done.RowsAffected() == 0 {
				err = fail(404, "Device not found")
			}
			return 0, err
		})
		return M{"detail": "Device deleted"}, err
	})
	a.handle("PUT /modbus-config/{id}/toggle", admin, func(r *request) (any, error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		return a.saveDevice(r.Context(), func(tx pgx.Tx) (int, error) {
			done, err := tx.Exec(r.Context(), "UPDATE modbus_devices SET is_enabled = NOT COALESCE(is_enabled, false) WHERE id=$1", id)
			if err == nil && done.RowsAffected() == 0 {
				err = fail(404, "Device not found")
			}
			return id, err
		})
	})
	a.handle("PUT /modbus-config/{id}/registers/bulk", admin, func(r *request) (any, error) {
		id, err := r.id("id")
		if err != nil {
			return nil, err
		}
		var body any
		if err := r.json(&body); err != nil {
			return nil, err
		}
		rows, ok := body.([]any)
		if !ok {
			return nil, invalid("list_type", "Input should be a valid list", "body")
		}
		in, problems := make([]registerFields, len(rows)), []M{}
		for i, row := range rows {
			in[i] = newRegister()
			put(row, reflect.ValueOf(&in[i]).Elem(), []any{"body", i}, &problems)
		}
		if len(problems) > 0 {
			return nil, &apiError{422, problems}
		}
		saved, err := a.saveDevice(r.Context(), func(tx pgx.Tx) (int, error) {
			if _, err := a.device(r.Context(), tx, id); err != nil {
				return 0, err
			}
			if _, err := tx.Exec(r.Context(), "DELETE FROM modbus_registers WHERE device_id=$1", id); err != nil {
				return 0, err
			}
			return id, addRegisters(r.Context(), tx, id, in)
		})
		if err != nil {
			return nil, err
		}
		return saved.(M)["registers"], nil
	})
	a.handle("GET /modbus-config/status", anyUser, func(r *request) (any, error) {
		rows, err := all(r.Context(), a.db, "SELECT id, protocol, ip_address, port FROM modbus_devices WHERE is_enabled")
		if err != nil {
			return nil, err
		}
		out, mu, group := M{}, sync.Mutex{}, sync.WaitGroup{}
		for _, d := range rows {
			group.Go(func() { // all at once: one device that is off does not delay the answer about the others
				connected := false
				if host := str(d["ip_address"]); host != "" && d["protocol"] == "tcp" {
					port, _ := d["port"].(int)
					conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, strconv.Itoa(port)), 500*time.Millisecond)
					if connected = err == nil; connected {
						_ = conn.Close()
					}
				}
				mu.Lock()
				out[strconv.Itoa(d["id"].(int))] = M{"connected": connected}
				mu.Unlock()
			})
		}
		group.Wait()
		return out, nil
	})
}
