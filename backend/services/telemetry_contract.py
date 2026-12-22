"""Read-only DAQ-10 engineering contract. Acquisition configuration is not modified."""
import math
from datetime import datetime, timezone

CONTRACT_VERSION = "daq10-v1"
LEGACY_TONG_FACTOR = 2000  # Existing user calibration; physical basis UNVERIFIED.
STALE_AFTER_SECONDS = 10
# Declared units are acquisition configuration, not an engineering certification.
FIELD_REGISTRY = {}
def field(name, sources, quantity, source_unit, unit, scale=1, kind="analog", confirmed=True):
    FIELD_REGISTRY[name] = dict(canonical_name=name, source_tags=sources, device="DAQ-10",
        physical_quantity=quantity, source_unit=source_unit, acquisition_scale=scale,
        api_unit=unit, display_unit=unit, data_type=kind,
        aggregation="mean" if kind == "analog" else "last",
        total_aggregation="reset_aware_delta" if kind == "counter" else None,
        confirmation="CONFIGURED" if confirmed else "ENGINEERING CONFIRMATION REQUIRED")

field("ROP", ["ROP"], "penetration_rate", "ft/hr", "m/hr")
field("RPM", ["RPM", "TopDriveRPM", "RotaryRPM"], "rotation_speed", "rpm", "rpm", confirmed=False)
field("Torque", ["TORQUE", "Torque", "ROTARY TORQUE"], "rotary_quantity_unverified", "unverified", "unverified", confirmed=False)
field("TongTorque", ["TONG_TRQ", "Pipe Torque", "TongTorque", "TONG TORQUE"], "tong_torque_legacy_calibration", "unverified", "ft-lbf", confirmed=False)
field("WOB", ["WOB", "WeightOnBit"], "force", "klbf", "ton", .453592, confirmed=False)
field("HookLoad", ["WOH", "HookLoad", "WOHLoad"], "force", "klbf", "ton", .453592)
field("BlockPosition", ["BH", "BlockPosition", "BLOCK_HEIGHT", "BLOCK_POS", "BlockHeight"], "height", "ft", "m", .305)
field("Depth", ["Depth", "DEPTH"], "hole_depth", "ft", "m", .3048)
field("BitDepth", ["BitDepth", "BITDEPTH"], "bit_depth", "ft", "m", .3048)
field("StandpipePressure", ["STP_PRS", "StandpipePressure", "PUMPPRESSURE", "PUMP_PRESSURE"], "pressure", "psi", "psi")
field("FlowRate", ["FLOW_IN", "FlowRate", "FLOW_RT"], "volumetric_flow", "gpm", "gpm")
field("FlowOutPercent", ["FLOW_OUT", "FlowOutPercent"], "return_indicator", "%", "%")
field("TotalVolume", ["TOTAL_VOL", "TotalVolume"], "reported_total_volume", "configured", "m3", 1.008987, confirmed=False)
field("GainLoss", ["GAIN_LSS", "GainLoss"], "volume_change_unverified", "unverified", "unverified", .158987, confirmed=False)
for n in (1, 2, 3):
    field(f"PitVolume{n}", [f"TANK_{n}", f"PitVolume{n}"], "volume", "m3", "m3")
field("TripTank1", ["TRIP_TNK", "TripTank1"], "trip_tank_volume", "m3", "m3")
for name, aliases in [("PUMP1", ["PUMP1", "SPM1"]), ("PUMP2", ["PUMP2", "SPM2"]), ("TotalSPM", ["TOT_SPM", "TotalSPM", "SPM"])]:
    field(name, aliases, "pump_speed", "spm", "spm")
for name, aliases in [("STROKES1", ["STROKES1", "Strokes1", "PumpStrokes1"]), ("STROKES2", ["STROKES2", "Strokes2", "PumpStrokes2"]), ("TotalStrokes", ["TOT_STRK", "TotalStrokes"])]:
    field(name, aliases, "cumulative_strokes", "strokes", "strokes", kind="counter")
field("activity", ["activity", "RigActivity", "RIG_ACTIVITY", "Rig_Activity", "RIG ACTIVITY", "OperationMode"], "rig_activity_code", "code", "code", kind="state")
field("SLIPS_STAT", ["SLIPS_STAT", "SLIPS_STAT_RAW", "SlipsStatus"], "slips_status_code", "code", "code", kind="state")

ALIASES = {alias: spec for spec in FIELD_REGISTRY.values() for alias in spec["source_tags"]}
DISCRETE_FIELDS = sorted(alias for alias, spec in ALIASES.items() if spec["data_type"] != "analog")

def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

def record_quality(value, timestamp, now=None):
    now = now or datetime.now(timezone.utc)
    try:
        stamp = timestamp if isinstance(timestamp, datetime) else datetime.fromisoformat(str(timestamp).replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        age = (now - stamp).total_seconds()
    except (ValueError, TypeError):
        return {"quality": "MISSING", "timestamp": None}
    quality = "INVALID" if not finite(value) else "STALE" if age > STALE_AFTER_SECONDS or age < -5 else "LIVE"
    return {"quality": quality, "timestamp": stamp.isoformat()}

def normalize_quality(row):
    quality = row.get("_quality", {})
    for key, value in list(row.items()):
        if key.startswith("_") or key.endswith("_UNIT") or key in ("time", "timestamp"):
            continue
        if (key in ALIASES and value is not None and not finite(value)) or (isinstance(value, float) and not math.isfinite(value)):
            row[key] = None
            quality[key] = {"quality": "INVALID", "timestamp": row.get("_source_time")}
        elif key in quality and quality[key]["quality"] != "LIVE":
            # Keep stale last values in metadata; flat values are unavailable to legacy readers.
            if value is not None:
                quality[key]["last_value"] = value
            row[key] = None
    if quality:
        row["_quality"] = quality

def propagate_alias_quality(row):
    quality = row.setdefault("_quality", {})
    if not quality:                               # recorded history has none
        return
    for spec in FIELD_REGISTRY.values():
        aliases = spec["source_tags"]
        source = next((key for key in aliases if key in quality), None)
        if source:
            for alias in aliases:
                if alias in row:
                    quality[alias] = dict(quality[source])
    # Last values remain explicitly in acquisition units; never present them as live API values.
    for key, status in quality.items():
        if key in ALIASES:
            status["api_unit"] = ALIASES[key]["api_unit"]
            spec = ALIASES[key]
            status["last_value_unit"] = spec["source_unit"] if spec["canonical_name"] in ("ROP", "TongTorque") else spec["api_unit"]

def apply_dashboard_mapping(row, mappings):
    quality = row.setdefault("_quality", {})
    for source, target in mappings.items():
        if source in row:
            row[target] = row[source]
            if source in quality:
                quality[target] = dict(quality[source])
    return row

def typed_window(every):
    """Selectors preserve codes/counter snapshots. Deltas are calculated separately."""
    import json
    fields = json.dumps(DISCRETE_FIELDS)
    return f'|> aggregateWindow(every: {every}, fn: (column, tables=<-) => tables |> reduce(identity: {{count: 0.0, sum: 0.0, last: 0.0}}, fn: (r, accumulator) => ({{count: accumulator.count + 1.0, sum: accumulator.sum + r._value, last: r._value}})) |> map(fn: (r) => ({{r with _value: if contains(value: r._field, set: {fields}) then r.last else r.sum / r.count}})), createEmpty: false)'

def reset_aware_delta(values):
    """Known resets restart from the new counter value; missing samples invalidate totals."""
    if len(values) < 2 or any(not finite(v) or v < 0 for v in values):
        return None
    return sum(current - previous if current >= previous else current for previous, current in zip(values, values[1:]))

def convert_units_to_metric(data):
    def map_and_convert(row):
        if row.get('_normalized_contract') == 'daq10-v1':
            return
        for spec in FIELD_REGISTRY.values():
            source = next((key for key in spec['source_tags'] if key in row and row[key] is not None), None)
            if source:
                for alias in spec['source_tags']:
                    row.setdefault(alias, row[source])
        propagate_alias_quality(row)
        normalize_quality(row)
        if "BitDepth" in row and row["BitDepth"] is not None:
            row["BitDepth"] = round(row["BitDepth"], 2)
        if "Depth" in row and row["Depth"] is not None:
            row["Depth"] = round(row["Depth"], 2)
        if "ROP" in row and row["ROP"] is not None:
            row["ROP"] = round(row["ROP"] * 0.3048, 2)
        if "BlockPosition" in row and row["BlockPosition"] is not None:
            row["BlockPosition"] = round(row["BlockPosition"], 2)
            row["BLOCK_HEIGHT"] = row["BlockPosition"]
            row["BLOCK_POS"] = row["BlockPosition"]

        # Preserve the existing user-requested legacy calibration, not a force-to-torque
        # conversion. Engineering confirmation remains required; never use it as rotary torque.
        torque_aliases = ("TONG_TRQ", "Pipe Torque", "TongTorque", "TONG TORQUE")
        source_torque = next((row[key] for key in torque_aliases if row.get(key) is not None), None)
        if source_torque is not None:
            try:
                converted_torque = round(float(source_torque) * LEGACY_TONG_FACTOR, 0)
                for key in torque_aliases:
                    if key in row:
                        row[key] = converted_torque
                row["Pipe Torque_UNIT"] = "ft-lbf"
            except (TypeError, ValueError):
                pass
            
        bbl_fields = ["PitVolume1", "PitVolume2", "PitVolume3", "PitVolume4", 
                      "TripTank1", "TripTank2", "TripTankGL", "TT_VOL"]
        for field in bbl_fields:
            if field in row and row[field] is not None:
                row[field] = round(row[field], 2)

        # Twinstop mapping for frontend compatibility
        if "BH" in row and row["BH"] is not None:
            row["BLOCK_HEIGHT"] = round(row["BH"], 2)
            row["BLOCK_POS"] = round(row["BH"], 2)
            row["BlockPosition"] = round(row["BH"], 2)
        if "LiveEncounterCount" in row and row["LiveEncounterCount"] is not None:
            row["EDMSCOUNT"] = round(row["LiveEncounterCount"], 0)
        elif "EDMS COUNT" in row and row["EDMS COUNT"] is not None:
            row["EDMSCOUNT"] = round(row["EDMS COUNT"], 0)
        elif "EDMSCOUNT" in row and row["EDMSCOUNT"] is not None:
            row["EDMSCOUNT"] = round(row["EDMSCOUNT"], 0)
        for i in range(1, 6):
            src_cap = f"Point{i}Capture"
            if src_cap in row and row[src_cap] is not None:
                row[f"C{i}"] = round(row[src_cap], 2)

        # DAQ-10 Twinstop setpoint mappings
        if "CROWNOMATIC" in row and row["CROWNOMATIC"] is not None:
            row["Crownomatic"] = round(row["CROWNOMATIC"], 2)
        elif "Crownomatic" in row and row["Crownomatic"] is not None:
            row["Crownomatic"] = round(row["Crownomatic"], 2)
        if "FLOOROMATIC" in row and row["FLOOROMATIC"] is not None:
            row["Flooromatic"] = round(row["FLOOROMATIC"], 2)
        elif "FLOROMATIC" in row and row["FLOROMATIC"] is not None:
            row["Flooromatic"] = round(row["FLOROMATIC"], 2)
        elif "Flooromatic" in row and row["Flooromatic"] is not None:
            row["Flooromatic"] = round(row["Flooromatic"], 2)
        if "ALARAMOFFSET" in row and row["ALARAMOFFSET"] is not None:
            row["AlarmOffset"] = round(row["ALARAMOFFSET"], 2)
        elif "AlarmOffset" in row and row["AlarmOffset"] is not None:
            row["AlarmOffset"] = round(row["AlarmOffset"], 2)
        if " AIR PRESSURE SET POINT" in row and row[" AIR PRESSURE SET POINT"] is not None:
            row["AirPressureSetPoint"] = round(row[" AIR PRESSURE SET POINT"], 2)
        elif "AIR PRESSURE SET POINT" in row and row["AIR PRESSURE SET POINT"] is not None:
            row["AirPressureSetPoint"] = round(row["AIR PRESSURE SET POINT"], 2)
                
        propagate_alias_quality(row)
        row["_normalized_contract"] = "daq10-v1"

    if isinstance(data, dict):
        map_and_convert(data)
    elif isinstance(data, list):
        for row in data:
            map_and_convert(row)
    return data
