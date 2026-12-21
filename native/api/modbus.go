package main

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func (s *server) modbusConfig(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/modbus-config"), "/")
	if r.Method == http.MethodGet && path == "" {
		s.listModbusDevices(w, r)
		return
	}
	if r.Method == http.MethodGet && path == "status" {
		s.modbusStatus(w, r)
		return
	}
	s.proxyPython(w, r)
}

func (s *server) listModbusDevices(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.requireUser(w, r); !ok {
		return
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT id, name, device_type, is_enabled, created_at, ip_address, port, slave_id, protocol,
		       baud_rate, timeout, measurement_name, poll_interval, generator_slot
		FROM modbus_devices ORDER BY created_at DESC NULLS LAST, id DESC`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	defer rows.Close()
	devices := []map[string]any{}
	ids := []int{}
	for rows.Next() {
		var id, port, slave, baud int
		var name, deviceType, protocol, timeout, measurement string
		var enabled bool
		var created *time.Time
		var ip, poll, slot *string
		if err := rows.Scan(&id, &name, &deviceType, &enabled, &created, &ip, &port, &slave, &protocol, &baud, &timeout, &measurement, &poll, &slot); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		devices = append(devices, map[string]any{
			"id": id, "name": name, "device_type": deviceType, "is_enabled": enabled, "created_at": isoUTC(created),
			"ip_address": ip, "port": port, "slave_id": slave, "protocol": protocol, "baud_rate": baud,
			"timeout": timeout, "measurement_name": measurement, "poll_interval": poll, "generator_slot": slot,
			"registers": []any{},
		})
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	registers, err := s.db.Query(r.Context(), `
		SELECT id, device_id, field_name, register_type, function_code, address, data_type, byte_order,
		       scale, COALESCE("offset", 0), unit, min_value, max_value, raw_min, raw_max
		FROM modbus_registers ORDER BY id`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	defer registers.Close()
	byDevice := map[int][]map[string]any{}
	for registers.Next() {
		var id, deviceID, address int
		var field, registerType, dataType, byteOrder string
		var functionCode *int
		var scale, offset float64
		var unit *string
		var minValue, maxValue, rawMin, rawMax *float64
		if err := registers.Scan(&id, &deviceID, &field, &registerType, &functionCode, &address, &dataType, &byteOrder, &scale, &offset, &unit, &minValue, &maxValue, &rawMin, &rawMax); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		byDevice[deviceID] = append(byDevice[deviceID], map[string]any{
			"id": id, "device_id": deviceID, "field_name": field, "register_type": registerType,
			"function_code": functionCode, "address": address, "data_type": dataType, "byte_order": byteOrder,
			"scale": scale, "offset": offset, "unit": unit, "min_value": minValue, "max_value": maxValue,
			"raw_min": rawMin, "raw_max": rawMax,
		})
	}
	for i, id := range ids {
		if regs, ok := byDevice[id]; ok {
			devices[i]["registers"] = regs
		}
	}
	writeJSON(w, http.StatusOK, devices)
}

func (s *server) modbusStatus(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(r.Context(), `
		SELECT id, COALESCE(protocol, ''), COALESCE(ip_address, ''), COALESCE(port, 502), is_enabled
		FROM modbus_devices WHERE is_enabled = true`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
		return
	}
	defer rows.Close()
	status := map[string]any{}
	for rows.Next() {
		var id, port int
		var protocol, ip string
		var enabled bool
		if err := rows.Scan(&id, &protocol, &ip, &port, &enabled); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"detail": err.Error()})
			return
		}
		connected := false
		if protocol == "tcp" && ip != "" {
			conn, err := net.DialTimeout("tcp", net.JoinHostPort(ip, strconv.Itoa(port)), 500*time.Millisecond)
			if err == nil {
				connected = true
				_ = conn.Close()
			}
		}
		status[strconv.Itoa(id)] = map[string]any{"connected": connected}
	}
	writeJSON(w, http.StatusOK, status)
}
