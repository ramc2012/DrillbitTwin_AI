package main

import (
	"context"
	"time"
)

// Dynamic gas blending skid, read only. A valve between positions or with contradicting contacts is reported as such;
// a missing reading is missing, not zero; no alarm, cost or emission figure is given, because none has been agreed.

var skidAnalogue = []string{"gas_inlet_pressure_psi", "gas_inlet_temperature_c", "cascade_inlet_pressure_psi", "skid_outlet_pressure_psi", "skid_outlet_temperature_c",
	"heater_outlet_temperature_c", "heater_control_temperature_c", "skid_outlet_mass_flow_m3h", "cumulative_gas_flow_m3"}

var skidValves = []pair{{"esd_101_inlet", "Gas inlet shut-off ESD-101"}, {"esd_101a_cascade_inlet", "Cascade inlet ESD-101A"}, {"esd_102_skid_outlet", "Skid outlet shut-off ESD-102"},
	{"bdv_101_blowdown", "Blowdown BDV-101"}, {"bdv_102_outlet_blowdown", "Skid outlet blowdown BDV-102"}, {"lcv_101_kod_drain", "KOD-101 drain LCV-101"},
	{"lcv_102_filter_drain", "Filter CF-101A drain LCV-102"}, {"lcv_103_condensate_drain", "Condensate tank drain LCV-103"}}

// Calorific values as the DGB Savings dashboard has them. Each can be overridden; the value in use is always reported.
var dieselConstants = map[string]float64{"diesel_density_kg_per_l": 0.832, "diesel_cv_kj_per_kg": 42700, "gas_cv_kj_per_m3": 48000}

const (
	skidFreshSeconds = 15.0
	noSkid           = "No gas blending skid device is configured in Modbus Configuration."
	skidNote         = "Use by_counter as the figure of record. The skid's own totaliser accumulates continuously at the meter's sample rate, while the integrated flow can only see polled samples and " +
		"credits nothing across a gap, so it reads low whenever telemetry is interrupted. Both are reported because a persistent difference between them points at a metering or collection problem worth investigating."
)

func valveState(open, closed any) string {
	if open == nil || closed == nil {
		return "unknown"
	}
	switch o, c := truthy(open), truthy(closed); {
	case o && c:
		return "contact_fault"
	case o:
		return "open"
	case c:
		return "closed"
	}
	return "travelling"
}

// skidDevice is the configured skid and the names of its registers; nil without one.
func (a *app) skidDevice(ctx context.Context) (M, map[string]bool, error) {
	device, err := one(ctx, a.db, "SELECT * FROM modbus_devices WHERE device_type='dgb' ORDER BY id LIMIT 1")
	if device == nil || err != nil {
		return nil, nil, err
	}
	rows, err := all(ctx, a.db, "SELECT field_name FROM modbus_registers WHERE device_id=$1", device["id"])
	names := map[string]bool{}
	for _, row := range rows {
		names[str(row["field_name"])] = true
	}
	return device, names, err
}

func (a *app) skidWindow(r *request, fallback float64) (device M, hours float64, rows []M, err error) {
	if hours, err = r.number("hours", fallback); err != nil {
		return
	}
	if !(hours > 0 && hours <= 744) {
		return nil, 0, nil, fail(422, "hours must be greater than 0 and at most 744")
	}
	if device, _, err = a.skidDevice(r.Context()); device == nil || err != nil {
		return
	}
	at := now()
	rows, err = a.store.rows(r.Context(), window{measurement: "modbus", device: str(device["name"]), start: at.Add(-hoursLong(hours)), stop: at})
	return
}

// counterVolume adds up the skid's own counter. A counter that falls was reset: nothing is subtracted.
func counterVolume(rows []M) M {
	total, resets, samples, previous := 0.0, 0, 0, 0.0
	for _, row := range rows {
		v, ok := number(row["cumulative_gas_flow_m3"])
		if !ok {
			continue
		}
		if samples++; samples > 1 {
			if v >= previous {
				total += v - previous
			} else {
				resets++
			}
		}
		previous = v
	}
	return M{"volume_m3": someVolume(total, samples), "samples": samples, "counter_resets": resets}
}

func someVolume(total float64, samples int) any {
	if samples == 0 {
		return nil
	}
	return round(total, 4)
}

// flowVolume holds the flow between samples and leaves out gaps. Averages of a longer window are no gaps.
func flowVolume(rows []M) M {
	total, skipped, samples := 0.0, 0.0, 0
	var before time.Time
	flow := 0.0
	for _, row := range rows {
		at, err := parseTime(str(row["time"]))
		v, ok := number(row["skid_outlet_mass_flow_m3h"])
		if err != nil || !ok {
			continue
		}
		step, _ := float(row["_interval_ms"])
		if samples++; samples > 1 {
			if elapsed := at.Sub(before).Seconds(); elapsed > max(maxCreditedGap, 1.5*step/1000) {
				skipped += elapsed
			} else if elapsed > 0 {
				total += flow * elapsed / 3600
			}
		}
		before, flow = at, v
	}
	return M{"volume_m3": someVolume(total, samples), "samples": samples, "uncounted_gap_s": round(skipped, 1)}
}

func (a *app) skid() {
	a.handle("GET /gas-skid/status", anyUser, func(r *request) (any, error) {
		device, configured, err := a.skidDevice(r.Context())
		if err != nil {
			return nil, err
		}
		if device == nil {
			return M{"configured": false, "detail": noSkid}, nil
		}
		expected := len(skidAnalogue) + 2*len(skidValves)
		if str(device["ip_address"]) == "" {
			return M{"configured": true, "device": device["name"], "status": "not_connected", "detail": "'" + str(device["name"]) + "' has no IP address, so the collector skips it.",
				"channels_configured": len(configured), "channels_expected": expected}, nil
		}
		row, err := a.store.latestRow(r.Context(), "modbus", str(device["name"]))
		if err != nil {
			return nil, err
		}
		status, sampled, age := "no_data", any(nil), any(nil)
		if at, err := parseTime(str(row["_time"])); err == nil {
			seconds := max(0, time.Since(at).Seconds())
			if sampled, age, status = isoNaive(at), seconds, "live"; seconds > skidFreshSeconds {
				status = "stale"
			}
		}
		analogue, valves := M{}, []M{}
		for _, name := range skidAnalogue {
			analogue[name] = M{"value": nil, "configured": configured[name]}
			if v, ok := number(row[name]); ok {
				analogue[name] = M{"value": v, "configured": configured[name]}
			}
		}
		made := func(v any) any {
			if v == nil {
				return nil
			}
			return truthy(v)
		}
		for _, v := range skidValves {
			open, closed := row[v.source+"_open_fb"], row[v.source+"_closed_fb"]
			valves = append(valves, M{"key": v.source, "description": v.target, "state": valveState(open, closed), "open_contact": made(open), "closed_contact": made(closed),
				"configured": configured[v.source+"_open_fb"] && configured[v.source+"_closed_fb"]})
		}
		return M{"configured": true, "device": device["name"], "status": status, "sample_at": sampled, "age_s": age, "analogue": analogue, "valves": valves,
			"channels_configured": len(configured), "channels_expected": expected}, nil
	})
	a.handle("GET /gas-skid/totals", anyUser, func(r *request) (any, error) {
		device, hours, rows, err := a.skidWindow(r, 24)
		if err != nil {
			return nil, err
		}
		if device == nil {
			return M{"configured": false, "detail": noSkid}, nil
		}
		constants, inUse := M{}, map[string]float64{}
		for name, usual := range dieselConstants {
			stored, err := preference(r.Context(), a.db, "gas_skid."+name)
			if err != nil {
				return nil, err
			}
			v, ok := loose(stored)
			if !ok {
				v = usual
			}
			source := "configured"
			if v == usual {
				source = "DGB Savings dashboard default"
			}
			inUse[name], constants[name] = v, M{"value": v, "source": source}
		}
		// Diesel holding the same energy: gas m3 x gas CV / (diesel density x diesel CV).
		litres := func(m M) M {
			m["diesel_equivalent_l"] = nil
			perLitre := inUse["diesel_density_kg_per_l"] * inUse["diesel_cv_kj_per_kg"]
			if v, ok := float(m["volume_m3"]); ok && perLitre > 0 {
				m["diesel_equivalent_l"] = round(v*inUse["gas_cv_kj_per_m3"]/perLitre, 3)
			}
			return m
		}
		return M{"configured": true, "device": device["name"], "hours": hours, "by_counter": litres(counterVolume(rows)), "by_flow_integral": litres(flowVolume(rows)),
			"constants": constants, "primary": "by_counter", "note": skidNote}, nil
	})
	a.handle("GET /gas-skid/series", anyUser, func(r *request) (any, error) {
		device, hours, rows, err := a.skidWindow(r, 6)
		if err != nil {
			return nil, err
		}
		if device == nil {
			return M{"configured": false, "points": []M{}}, nil
		}
		points := make([]M, 0, len(rows))
		for _, row := range rows {
			at, err := parseTime(str(row["time"]))
			if err != nil {
				continue
			}
			p := M{"time": isoNaive(at)}
			for _, name := range skidAnalogue {
				p[name] = nil
				if v, ok := number(row[name]); ok {
					p[name] = v
				}
			}
			points = append(points, p)
		}
		return M{"configured": true, "device": device["name"], "hours": hours, "fields": skidAnalogue, "points": points}, nil
	})
}
