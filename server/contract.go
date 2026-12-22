package main

import (
	"math"
	"time"
)

// The engineering contract for DAQ-10 readings: which names mean the same reading, its unit, and what may be averaged.
// The collector's configuration is not changed by anything here.
const (
	contractVersion   = "daq10-v1"
	legacyTongFactor  = 2000 // existing user calibration; its physical basis is unverified
	staleAfterSeconds = 10.0
)

type fieldSpec struct {
	Name       string   `json:"canonical_name"`
	Sources    []string `json:"source_tags"`
	Device     string   `json:"device"`
	Quantity   string   `json:"physical_quantity"`
	SourceUnit string   `json:"source_unit"`
	Scale      float64  `json:"acquisition_scale"`
	Unit       string   `json:"api_unit"`
	Display    string   `json:"display_unit"`
	Kind       string   `json:"data_type"`
	Aggregate  string   `json:"aggregation"`
	Total      any      `json:"total_aggregation"`
	Confirmed  string   `json:"confirmation"`
}

var (
	registry  []*fieldSpec
	aliasOf   = map[string]*fieldSpec{}
	discrete  = map[string]bool{}
	codeNames []string
)

func field(name string, sources []string, quantity, sourceUnit, unit string, scale float64, kind string, confirmed bool) {
	f := &fieldSpec{Name: name, Sources: sources, Device: "DAQ-10", Quantity: quantity, SourceUnit: sourceUnit, Scale: scale, Unit: unit, Display: unit, Kind: kind,
		Aggregate: "last", Confirmed: "ENGINEERING CONFIRMATION REQUIRED"}
	if kind == "analog" {
		f.Aggregate = "mean"
	}
	if kind == "counter" {
		f.Total = "reset_aware_delta"
	}
	if confirmed {
		f.Confirmed = "CONFIGURED"
	}
	registry = append(registry, f)
	for _, s := range sources {
		aliasOf[s] = f
		if kind != "analog" {
			discrete[s] = true
			codeNames = append(codeNames, s)
		}
	}
}

func init() {
	list := func(s ...string) []string { return s }
	field("ROP", list("ROP"), "penetration_rate", "ft/hr", "m/hr", 1, "analog", true)
	field("RPM", list("RPM", "TopDriveRPM", "RotaryRPM"), "rotation_speed", "rpm", "rpm", 1, "analog", false)
	field("Torque", list("TORQUE", "Torque", "ROTARY TORQUE"), "rotary_quantity_unverified", "unverified", "unverified", 1, "analog", false)
	field("TongTorque", list("TONG_TRQ", "Pipe Torque", "TongTorque", "TONG TORQUE"), "tong_torque_legacy_calibration", "unverified", "ft-lbf", 1, "analog", false)
	field("WOB", list("WOB", "WeightOnBit"), "force", "klbf", "ton", .453592, "analog", false)
	field("HookLoad", list("WOH", "HookLoad", "WOHLoad"), "force", "klbf", "ton", .453592, "analog", true)
	field("BlockPosition", list("BH", "BlockPosition", "BLOCK_HEIGHT", "BLOCK_POS", "BlockHeight"), "height", "ft", "m", .305, "analog", true)
	field("Depth", list("Depth", "DEPTH"), "hole_depth", "ft", "m", .3048, "analog", true)
	field("BitDepth", list("BitDepth", "BITDEPTH"), "bit_depth", "ft", "m", .3048, "analog", true)
	field("StandpipePressure", list("STP_PRS", "StandpipePressure", "PUMPPRESSURE", "PUMP_PRESSURE"), "pressure", "psi", "psi", 1, "analog", true)
	field("FlowRate", list("FLOW_IN", "FlowRate", "FLOW_RT"), "volumetric_flow", "gpm", "gpm", 1, "analog", true)
	field("FlowOutPercent", list("FLOW_OUT", "FlowOutPercent"), "return_indicator", "%", "%", 1, "analog", true)
	field("TotalVolume", list("TOTAL_VOL", "TotalVolume"), "reported_total_volume", "configured", "m3", 1.008987, "analog", false)
	field("GainLoss", list("GAIN_LSS", "GainLoss"), "volume_change_unverified", "unverified", "unverified", .158987, "analog", false)
	field("PitVolume1", list("TANK_1", "PitVolume1"), "volume", "m3", "m3", 1, "analog", true)
	field("PitVolume2", list("TANK_2", "PitVolume2"), "volume", "m3", "m3", 1, "analog", true)
	field("PitVolume3", list("TANK_3", "PitVolume3"), "volume", "m3", "m3", 1, "analog", true)
	field("TripTank1", list("TRIP_TNK", "TripTank1"), "trip_tank_volume", "m3", "m3", 1, "analog", true)
	field("PUMP1", list("PUMP1", "SPM1"), "pump_speed", "spm", "spm", 1, "analog", true)
	field("PUMP2", list("PUMP2", "SPM2"), "pump_speed", "spm", "spm", 1, "analog", true)
	field("TotalSPM", list("TOT_SPM", "TotalSPM", "SPM"), "pump_speed", "spm", "spm", 1, "analog", true)
	field("STROKES1", list("STROKES1", "Strokes1", "PumpStrokes1"), "cumulative_strokes", "strokes", "strokes", 1, "counter", true)
	field("STROKES2", list("STROKES2", "Strokes2", "PumpStrokes2"), "cumulative_strokes", "strokes", "strokes", 1, "counter", true)
	field("TotalStrokes", list("TOT_STRK", "TotalStrokes"), "cumulative_strokes", "strokes", "strokes", 1, "counter", true)
	field("activity", list("activity", "RigActivity", "RIG_ACTIVITY", "Rig_Activity", "RIG ACTIVITY", "OperationMode"), "rig_activity_code", "code", "code", 1, "state", true)
	field("SLIPS_STAT", list("SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus"), "slips_status_code", "code", "code", 1, "state", true)
}

// number is a real, finite number; true and false are not numbers.
func number(v any) (float64, bool) {
	f, ok := float(v)
	return f, ok && !math.IsNaN(f) && !math.IsInf(f, 0)
}

func qualityOf(v any, at, now time.Time) M {
	state, age := "LIVE", now.Sub(at).Seconds()
	if _, ok := number(v); !ok {
		state = "INVALID"
	} else if age > staleAfterSeconds || age < -5 {
		state = "STALE"
	}
	return M{"quality": state, "timestamp": iso(at)}
}

func qualities(row M) M {
	q, ok := row["_quality"].(M)
	if !ok {
		q = M{}
		row["_quality"] = q
	}
	return q
}

func copied(m M) M {
	out := make(M, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

func spreadQuality(row M) {
	q := qualities(row)
	if len(q) == 0 {
		return
	}
	for _, spec := range registry {
		for _, source := range spec.Sources {
			from, ok := q[source].(M)
			if !ok {
				continue
			}
			for _, alias := range spec.Sources {
				if _, there := row[alias]; there {
					q[alias] = copied(from)
				}
			}
			break
		}
	}
	// Last values stay in acquisition units and say so; they are never presented as live values.
	for key, state := range q {
		if spec := aliasOf[key]; spec != nil {
			s := state.(M)
			s["api_unit"], s["last_value_unit"] = spec.Unit, spec.Unit
			if spec.Name == "ROP" || spec.Name == "TongTorque" {
				s["last_value_unit"] = spec.SourceUnit
			}
		}
	}
}

func dropUnusable(row M) {
	q := qualities(row)
	for key, v := range row {
		if key[0:min(1, len(key))] == "_" || key == "time" || key == "timestamp" || len(key) > 5 && key[len(key)-5:] == "_UNIT" {
			continue
		}
		f, isFloat := v.(float64)
		_, usable := number(v)
		if aliasOf[key] != nil && v != nil && !usable || isFloat && (math.IsNaN(f) || math.IsInf(f, 0)) {
			row[key] = nil
			q[key] = M{"quality": "INVALID", "timestamp": row["_source_time"]}
		} else if state, ok := q[key].(M); ok && state["quality"] != "LIVE" {
			if v != nil {
				state["last_value"] = v
			}
			row[key] = nil
		}
	}
}

type pair struct{ source, target string }

func applyMapping(row M, mappings []pair) {
	q := qualities(row)
	for _, m := range mappings {
		if v, there := row[m.source]; there {
			row[m.target] = v
			if state, ok := q[m.source].(M); ok {
				q[m.target] = copied(state)
			}
		}
	}
}

func rounded(row M, from, to string, digits int) bool {
	v := row[from]
	if v == nil {
		return false
	}
	if f, ok := float(v); ok {
		v = round(f, digits)
	}
	row[to] = v
	return true
}

// convert puts a row into the units and names the pages read. It is applied once; a converted row is left as it is.
func convert(row M) {
	if row["_normalized_contract"] == contractVersion {
		return
	}
	for _, spec := range registry {
		for _, source := range spec.Sources {
			v := row[source]
			if v == nil {
				continue
			}
			for _, alias := range spec.Sources {
				if _, there := row[alias]; !there {
					row[alias] = v
				}
			}
			break
		}
	}
	spreadQuality(row)
	dropUnusable(row)
	rounded(row, "BitDepth", "BitDepth", 2)
	rounded(row, "Depth", "Depth", 2)
	if f, ok := float(row["ROP"]); ok {
		row["ROP"] = round(f*0.3048, 2)
	}
	if rounded(row, "BlockPosition", "BlockPosition", 2) {
		row["BLOCK_HEIGHT"], row["BLOCK_POS"] = row["BlockPosition"], row["BlockPosition"]
	}
	// The existing user-requested calibration, not a force-to-torque conversion. Never use it as rotary torque.
	tong := aliasOf["TONG_TRQ"].Sources
	for _, key := range tong {
		if f, ok := float(row[key]); ok {
			for _, alias := range tong {
				if _, there := row[alias]; there {
					row[alias] = round(f*legacyTongFactor, 0)
				}
			}
			row["Pipe Torque_UNIT"] = "ft-lbf"
			break
		}
	}
	for _, key := range []string{"PitVolume1", "PitVolume2", "PitVolume3", "PitVolume4", "TripTank1", "TripTank2", "TripTankGL", "TT_VOL"} {
		rounded(row, key, key, 2)
	}
	if rounded(row, "BH", "BLOCK_HEIGHT", 2) {
		row["BLOCK_POS"], row["BlockPosition"] = row["BLOCK_HEIGHT"], row["BLOCK_HEIGHT"]
	}
	first := func(target string, digits int, sources ...string) {
		for _, s := range sources {
			if rounded(row, s, target, digits) {
				return
			}
		}
	}
	first("EDMSCOUNT", 0, "LiveEncounterCount", "EDMS COUNT", "EDMSCOUNT")
	for _, n := range []string{"1", "2", "3", "4", "5"} {
		first("C"+n, 2, "Point"+n+"Capture")
	}
	first("Crownomatic", 2, "CROWNOMATIC", "Crownomatic")
	first("Flooromatic", 2, "FLOOROMATIC", "FLOROMATIC", "Flooromatic")
	first("AlarmOffset", 2, "ALARAMOFFSET", "AlarmOffset")
	first("AirPressureSetPoint", 2, " AIR PRESSURE SET POINT", "AIR PRESSURE SET POINT")
	spreadQuality(row)
	row["_normalized_contract"] = contractVersion
}
