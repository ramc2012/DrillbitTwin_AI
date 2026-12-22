package main

import (
	"context"
	"strings"
)

// Mud pumps: both use the same names; each is read by its own device.
var pumpDevices = map[string]string{"MP1": "Mud Pump 1", "MP2": "Mud Pump 2"}

var pumpFields = map[string][]string{"run_status": {"RunStatus", "Status", "PumpStatus"}, "standpipe_pressure": {"StandpipePressure", "DischargePressure"}, "suction_pressure": {"SuctionPressure"},
	"discharge_pressure": {"DischargePressure"}, "spm": {"SPM"}, "flow_rate": {"FlowRate", "Flow"}, "stroke_count": {"StrokeCount", "Strokes", "TotalStrokes"}, "motor_current": {"MotorCurrent"},
	"motor_voltage": {"MotorVoltage"}, "motor_power": {"MotorPower", "Power"}, "motor_rpm": {"MotorRPM"}, "power_factor": {"PowerFactor"}, "winding_temp_r": {"WindingTempR"},
	"winding_temp_y": {"WindingTempY"}, "winding_temp_b": {"WindingTempB"}, "bearing_temp_de": {"BearingTempDE"}, "bearing_temp_nde": {"BearingTempNDE"},
	"motor_vibration_de": {"MotorVibrationDE", "Vibration"}, "motor_vibration_nde": {"MotorVibrationNDE"}, "lube_oil_pressure": {"LubeOilPressure"}, "lube_oil_temp": {"LubeOilTemperature"},
	"lube_pump_status": {"LubePumpStatus"}, "filter_dp": {"FilterDP"}, "gearbox_temp": {"GearboxTemperature"}, "gearbox_vibration": {"GearboxVibration", "Vibration"},
	"fluid_end_temp": {"FluidEndTemperature"}, "liner_size": {"LinerSize"}, "valve_status": {"ValveStatus"}, "run_hours": {"RunHours"}}

type pumpConfig struct {
	Maintenance  M `json:"maintenance,omit"`
	Life         M `json:"life,omit"`
	Limits       M `json:"limits,omit"`
	Inventory    M `json:"inventory,omit"`
	Displacement M `json:"displacement,omit"`
}

func pumpView(row M) M {
	out := M{}
	for name, sources := range pumpFields {
		out[name] = nil
		for _, s := range sources {
			if row[s] != nil {
				out[name] = row[s]
				break
			}
		}
	}
	return out
}

func (r *request) pump() (id, device string, err error) {
	id = strings.ToUpper(r.PathValue("pump"))
	if device = pumpDevices[id]; device == "" {
		err = fail(404, "Unknown mud pump")
	}
	return
}

func (a *app) pumpConfig(ctx context.Context, id string) (any, error) {
	v, err := preference(ctx, a.db, "mud_pump_config_"+id)
	if _, ok := v.(M); !ok {
		v = M{"maintenance": M{}, "life": M{}, "limits": M{}, "inventory": M{}, "displacement": M{}}
	}
	return v, err
}

func (a *app) pumps() {
	a.handle("GET /mud-pumps/{pump}/live", anyUser, func(r *request) (any, error) {
		id, device, err := r.pump()
		if err != nil {
			return nil, err
		}
		row, err := a.store.latestRow(r.Context(), "modbus", device)
		if err != nil {
			return nil, err
		}
		cfg, err := a.pumpConfig(r.Context(), id)
		row["fields"] = pumpView(row)
		return M{"pump_id": id, "display_name": strings.Replace(device, "Pump ", "Pump-", 1), "data": row, "configuration": cfg}, err
	})
	a.handle("GET /mud-pumps/{pump}/history", anyUser, func(r *request) (any, error) {
		_, device, err := r.pump()
		if err != nil {
			return nil, err
		}
		stop := now()
		rows, err := a.store.rows(r.Context(), window{measurement: "modbus", device: device, start: rangeStart(r.text("range", "-1h"), stop), stop: stop})
		for _, row := range rows {
			for k, v := range pumpView(row) {
				row[k] = v
			}
		}
		return rows, err
	})
	a.handle("GET /mud-pumps/{pump}/configuration", anyUser, func(r *request) (any, error) {
		id, _, err := r.pump()
		if err != nil {
			return nil, err
		}
		return a.pumpConfig(r.Context(), id)
	})
	a.handle("PUT /mud-pumps/{pump}/configuration", operator, func(r *request) (any, error) {
		id, _, err := r.pump()
		if err != nil {
			return nil, err
		}
		in := pumpConfig{M{}, M{}, M{}, M{}, M{}}
		if _, err := r.bind(&in); err != nil {
			return nil, err
		}
		out := columns(in)
		return out, savePreference(r.Context(), a.db, "mud_pump_config_"+id, out)
	})
}
