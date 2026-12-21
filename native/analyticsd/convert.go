package main

import "math"

// Same numeric rules as backend/services/telemetry_contract.convert_units_to_metric.
// Acquisition scales are not applied here; the Python contract does not apply them either.

var aliasGroups = [][]string{
	{"ROP"},
	{"RPM", "TopDriveRPM", "RotaryRPM"},
	{"TORQUE", "Torque", "ROTARY TORQUE"},
	{"TONG_TRQ", "Pipe Torque", "TongTorque", "TONG TORQUE"},
	{"WOB", "WeightOnBit"},
	{"WOH", "HookLoad", "WOHLoad"},
	{"BH", "BlockPosition", "BLOCK_HEIGHT", "BLOCK_POS", "BlockHeight"},
	{"Depth", "DEPTH"},
	{"BitDepth", "BITDEPTH"},
	{"STP_PRS", "StandpipePressure", "PUMPPRESSURE", "PUMP_PRESSURE"},
	{"FLOW_IN", "FlowRate", "FLOW_RT"},
	{"FLOW_OUT", "FlowOutPercent"},
	{"TOTAL_VOL", "TotalVolume"},
	{"GAIN_LSS", "GainLoss"},
	{"TANK_1", "PitVolume1"},
	{"TANK_2", "PitVolume2"},
	{"TANK_3", "PitVolume3"},
	{"TRIP_TNK", "TripTank1"},
	{"PUMP1", "SPM1"},
	{"PUMP2", "SPM2"},
	{"TOT_SPM", "TotalSPM", "SPM"},
	{"STROKES1", "Strokes1", "PumpStrokes1"},
	{"STROKES2", "Strokes2", "PumpStrokes2"},
	{"TOT_STRK", "TotalStrokes"},
	{"activity", "RigActivity", "RIG_ACTIVITY", "Rig_Activity", "RIG ACTIVITY", "OperationMode"},
	{"SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus"},
}

var edrAliases = map[string]string{
	"drilling.wob": "WeightOnBit", "drilling.rop": "ROP", "drilling.rpm": "RPM", "drilling.torque": "Torque",
	"drilling.tong_torque": "Pipe Torque", "drawworks.hook_load": "HookLoad", "drawworks.block_position": "BlockPosition",
	"htd.rpm": "RPM", "htd.torque": "Torque", "mudpump.pressure": "StandpipePressure", "mudpump.spm": "TotalSPM",
	"mudpump.total_spm": "TotalSPM", "mudpump.pump_1_spm": "SPM1", "mudpump.pump_2_spm": "SPM2",
	"mudpump.flow_in": "FlowRate", "mudpump.flow_out_percentage": "FlowOutPercent",
	"drilling.hole_depth": "Depth", "drilling.bit_depth": "BitDepth",
	"WOB": "WeightOnBit", "WOH": "HookLoad", "PUMP1": "SPM1", "MP1_SPM": "SPM1", "PUMP2": "SPM2", "MP2_SPM": "SPM2",
	"STROKES1": "PumpStrokes1", "STROKES2": "PumpStrokes2", "STP_PRS": "StandpipePressure", "TOT_STRK": "TotalStrokes",
	"TOT_SPM": "TotalSPM", "RPM": "RPM", "TORQUE": "Torque", "TONG_TRQ": "Pipe Torque", "ROP": "ROP",
	"Depth": "Depth", "BitDepth": "BitDepth", "BH": "BlockPosition", "FLOW_IN": "FlowRate", "FLOW_RT": "FlowRate",
	"FLOW_OUT": "FlowOutPercent", "TANK_1": "PitVolume1", "TANK_2": "PitVolume2", "TANK_3": "PitVolume3",
	"TRIP_TNK": "TripTank1", "TOTAL_VOL": "TotalVolume", "GAIN_LSS": "GainLoss", "RAP": "rap",
	"AIR_PRESSURE": "rap", "activity": "RigActivity", "SLIPS_STAT": "SLIPS_STAT",
}

func number(row map[string]any, key string) (float64, bool) {
	value, ok := row[key]
	if !ok || value == nil {
		return 0, false
	}
	switch typed := value.(type) {
	case float64:
		if math.IsNaN(typed) || math.IsInf(typed, 0) {
			return 0, false
		}
		return typed, true
	case int:
		return float64(typed), true
	default:
		return 0, false
	}
}

func setNumber(row map[string]any, key string, value float64) {
	row[key] = value
}

func roundTo(value float64, places int) float64 {
	scale := math.Pow(10, float64(places))
	return math.Round(value*scale) / scale
}

func applyMappings(row map[string]any, mappings map[string]string) {
	for source, target := range mappings {
		if value, ok := row[source]; ok && value != nil {
			row[target] = value
		}
	}
	for edrKey, dashboardKey := range edrAliases {
		if _, exists := row[edrKey]; !exists || row[edrKey] == nil {
			if value, ok := row[dashboardKey]; ok && value != nil {
				row[edrKey] = value
			}
		}
	}
}

func convertRow(row map[string]any) {
	if row["_normalized_contract"] == "daq10-v1" {
		return
	}
	for _, aliases := range aliasGroups {
		var source string
		for _, alias := range aliases {
			if _, ok := number(row, alias); ok {
				source = alias
				break
			}
		}
		if source == "" {
			continue
		}
		value, _ := number(row, source)
		for _, alias := range aliases {
			if _, exists := row[alias]; !exists {
				row[alias] = value
			}
		}
	}
	if value, ok := number(row, "BitDepth"); ok {
		setNumber(row, "BitDepth", roundTo(value, 2))
	}
	if value, ok := number(row, "Depth"); ok {
		setNumber(row, "Depth", roundTo(value, 2))
	}
	if value, ok := number(row, "ROP"); ok {
		setNumber(row, "ROP", roundTo(value*0.3048, 2))
	}
	if value, ok := number(row, "BlockPosition"); ok {
		rounded := roundTo(value, 2)
		setNumber(row, "BlockPosition", rounded)
		row["BLOCK_HEIGHT"] = rounded
		row["BLOCK_POS"] = rounded
	}
	torqueKeys := []string{"TONG_TRQ", "Pipe Torque", "TongTorque", "TONG TORQUE"}
	var torque float64
	foundTorque := false
	for _, key := range torqueKeys {
		if value, ok := number(row, key); ok {
			torque = value
			foundTorque = true
			break
		}
	}
	if foundTorque {
		converted := math.Round(torque * 2000)
		for _, key := range torqueKeys {
			if _, exists := row[key]; exists {
				row[key] = converted
			}
		}
		row["Pipe Torque_UNIT"] = "ft-lbf"
	}
	for _, key := range []string{"PitVolume1", "PitVolume2", "PitVolume3", "PitVolume4", "TripTank1", "TripTank2", "TripTankGL", "TT_VOL"} {
		if value, ok := number(row, key); ok {
			setNumber(row, key, roundTo(value, 2))
		}
	}
	if value, ok := number(row, "BH"); ok {
		rounded := roundTo(value, 2)
		row["BLOCK_HEIGHT"] = rounded
		row["BLOCK_POS"] = rounded
		row["BlockPosition"] = rounded
	}
	row["_normalized_contract"] = "daq10-v1"
}

func trimRow(row map[string]any, selected, queried []string) map[string]any {
	if len(selected) == 0 && len(queried) == 0 {
		return row
	}
	keep := map[string]bool{"time": true, "timestamp": true, "_time": true, "_quality": true, "_normalized_contract": true, "_sample_interval_ms": true}
	for _, key := range selected {
		keep[key] = true
	}
	for _, key := range queried {
		keep[key] = true
	}
	out := map[string]any{}
	for key, value := range row {
		if keep[key] {
			out[key] = value
		}
	}
	return out
}
