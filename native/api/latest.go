package main

import (
	"context"
	"encoding/json"
	"math"
	"strconv"
	"time"

)

var roleByField = map[string]string{
	"WOH": "HookLoad", "WOB": "WeightOnBit", "PUMP1": "SPM1", "MP1_SPM": "SPM1", "PUMP2": "SPM2", "MP2_SPM": "SPM2",
	"STROKES1": "PumpStrokes1", "STROKES2": "PumpStrokes2", "STP_PRS": "StandpipePressure", "TOT_STRK": "TotalStrokes",
	"TOT_SPM": "TotalSPM", "RPM": "RPM", "TORQUE": "Torque", "TONG_TRQ": "Pipe Torque", "ROP": "ROP",
	"Depth": "Depth", "DEPTH": "Depth", "BitDepth": "BitDepth", "BITDEPTH": "BitDepth", "BH": "BlockPosition",
	"FLOW_RT": "FlowRate", "FLOW_IN": "FlowRate", "FLOW_OUT": "FlowOutPercent", "TANK_1": "PitVolume1",
	"TANK_2": "PitVolume2", "TANK_3": "PitVolume3", "TRIP_TNK": "TripTank1", "TOTAL_VOL": "TotalVolume",
	"GAIN_LSS": "GainLoss", "SLIPS_STAT": "SLIPS_STAT", "RAP": "rap", "AIR_PRESSURE": "rap",
}

func finiteNumber(value any) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		if math.IsNaN(typed) || math.IsInf(typed, 0) {
			return 0, false
		}
		return typed, true
	case json.Number:
		parsed, err := typed.Float64()
		return parsed, err == nil
	case string:
		parsed, err := strconv.ParseFloat(typed, 64)
		return parsed, err == nil
	default:
		return 0, false
	}
}

func (s *server) mappings(ctx context.Context) (map[string]string, map[string]any, error) {
	rows, err := s.db.Query(ctx, `
		SELECT r.field_name, r.unit, r.address, r.device_id
		FROM modbus_registers r
		JOIN modbus_devices d ON d.id = r.device_id
		WHERE d.device_type = 'daq10'
		ORDER BY r.id`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	mappings := map[string]string{}
	units := map[string]any{}
	for rows.Next() {
		var field string
		var unit *string
		var address, device int
		if err := rows.Scan(&field, &unit, &address, &device); err != nil {
			return nil, nil, err
		}
		role, ok := roleByField[field]
		if !ok {
			continue
		}
		mappings[field] = role
		units[role+"_LABEL"] = field
		units[role+"_ADDR"] = address
		units[role+"_DEV"] = device
		if unit != nil && *unit != "" {
			units[role+"_UNIT"] = *unit
		}
	}
	return mappings, units, rows.Err()
}

func (s *server) latestPayload(ctx context.Context) (map[string]any, error) {
	rows, err := s.db.Query(ctx, `
		SELECT DISTINCT ON (item.key) t.time, item.key, item.value
		FROM (
			SELECT time, fields FROM telemetry.modbus
			WHERE time >= now() - interval '365 days'
			ORDER BY time DESC LIMIT 5000
		) t
		CROSS JOIN LATERAL jsonb_each(t.fields) AS item
		ORDER BY item.key, t.time DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	now := time.Now().UTC()
	payload := map[string]any{}
	quality := map[string]any{}
	var freshest time.Time
	for rows.Next() {
		var stamp time.Time
		var field string
		var raw []byte
		if err := rows.Scan(&stamp, &field, &raw); err != nil {
			return nil, err
		}
		stamp = stamp.UTC()
		if stamp.After(freshest) {
			freshest = stamp
		}
		var decoded any
		if json.Unmarshal(raw, &decoded) != nil {
			decoded = string(raw)
		}
		age := now.Sub(stamp).Seconds()
		status := map[string]any{"quality": "LIVE", "timestamp": stamp.Format(time.RFC3339Nano)}
		number, numeric := finiteNumber(decoded)
		if !numeric && decoded != nil {
			// Non-numeric recorded values stay available; only non-finite numbers are invalid.
			if _, isNumber := decoded.(float64); isNumber {
				status["quality"] = "INVALID"
				payload[field] = nil
				quality[field] = status
				continue
			}
		}
		if age > 10 || age < -5 {
			status["quality"] = "STALE"
			if numeric {
				status["last_value"] = number
			} else if decoded != nil {
				status["last_value"] = decoded
			}
			payload[field] = nil
		} else if numeric {
			payload[field] = number
		} else {
			payload[field] = decoded
		}
		quality[field] = status
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	mappings, units, err := s.mappings(ctx)
	if err != nil {
		return nil, err
	}
	for source, target := range mappings {
		if value, ok := payload[source]; ok {
			payload[target] = value
		}
		if status, ok := quality[source]; ok {
			quality[target] = status
		}
	}
	for key, value := range units {
		payload[key] = value
	}
	applyLatestAliases(payload)
	convertLatest(payload, quality)
	payload["_quality"] = quality
	payload["_server_time"] = now.Format(time.RFC3339Nano)
	if !freshest.IsZero() {
		payload["_time"] = freshest.Format(time.RFC3339Nano)
		payload["_source_time"] = freshest.Format(time.RFC3339Nano)
	} else {
		payload["_source_time"] = nil
	}
	live := false
	anyStatus := false
	allLive := true
	for _, item := range quality {
		status, _ := item.(map[string]any)
		anyStatus = true
		if status["quality"] == "LIVE" {
			live = true
		} else {
			allLive = false
		}
	}
	payload["_stale"] = !live
	switch {
	case anyStatus && allLive:
		payload["_quality_state"] = "LIVE"
	case live:
		payload["_quality_state"] = "PARTIAL"
	case anyStatus:
		payload["_quality_state"] = "STALE"
	default:
		payload["_quality_state"] = "MISSING"
	}
	return payload, nil
}

func applyLatestAliases(row map[string]any) {
	groups := [][]string{
		{"ROP"}, {"RPM"}, {"TORQUE", "Torque"}, {"WOB", "WeightOnBit"}, {"WOH", "HookLoad"},
		{"Depth", "DEPTH"}, {"BitDepth", "BITDEPTH"}, {"STP_PRS", "StandpipePressure"},
		{"FLOW_RT", "FlowRate", "FLOW_IN"}, {"BH", "BlockPosition"},
	}
	for _, aliases := range groups {
		var source string
		for _, alias := range aliases {
			if row[alias] != nil {
				source = alias
				break
			}
		}
		if source == "" {
			continue
		}
		for _, alias := range aliases {
			if _, exists := row[alias]; !exists || row[alias] == nil {
				row[alias] = row[source]
			}
		}
	}
}

func convertLatest(row map[string]any, quality map[string]any) {
	convertOne := func(key string, factor float64, places int) {
		if value, ok := finiteNumber(row[key]); ok {
			scale := math.Pow(10, float64(places))
			row[key] = math.Round(value*factor*scale) / scale
		}
		if status, ok := quality[key].(map[string]any); ok {
			if last, ok := finiteNumber(status["last_value"]); ok && factor != 1 {
				scale := math.Pow(10, float64(places))
				status["last_value"] = math.Round(last*factor*scale) / scale
				status["last_value_unit"] = "m/hr"
			}
		}
	}
	convertOne("Depth", 1, 2)
	convertOne("BitDepth", 1, 2)
	convertOne("ROP", 0.3048, 2)
	if value, ok := finiteNumber(row["BlockPosition"]); ok {
		rounded := math.Round(value*100) / 100
		row["BlockPosition"] = rounded
		row["BLOCK_HEIGHT"] = rounded
		row["BLOCK_POS"] = rounded
	}
	row["_normalized_contract"] = "daq10-v1"
}

func (s *server) cachedLatest(ctx context.Context) (map[string]any, error) {
	s.latestMu.Lock()
	defer s.latestMu.Unlock()
	if s.latest != nil && time.Since(s.latestAt) < 800*time.Millisecond {
		return s.latest, nil
	}
	payload, err := s.latestPayload(ctx)
	if err != nil {
		return nil, err
	}
	s.latest = payload
	s.latestAt = time.Now()
	return payload, nil
}
