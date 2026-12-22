"""Runs the same readings through the Rust calculations and the Python originals and lists every difference.

    python native/engine/tests/against_python.py <drillbit_engine> [hours of simulated drilling]

Needs only the backend's Python packages; no database, rig or network. The readings are simulated, with faults added.
Every set of readings runs in a process of its own.
"""
import copy
import json
import math
import os
import random
import struct
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "backend"))
from services import demo_source, drilling_analytics as da, drillstring, programme_schema, well_mgmt, wellbore  # noqa: E402

KEYS = list(da.SIGNALS)
T0 = 1_760_000_000.0


class Engine:
    def __init__(self, path):
        self.p = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.n = 0

    def call(self, name, value):
        self.n += 1
        body = name.encode() + b"\n" + json.dumps(value).encode()
        self.p.stdin.write(struct.pack("<IIB", len(body) + 5, self.n, 1) + body)
        self.p.stdin.flush()
        size, _id, kind = struct.unpack("<IIB", self.p.stdout.read(9))
        answer = self.p.stdout.read(size - 5)
        if kind:
            raise RuntimeError(answer.decode())
        return json.loads(answer)


def differences(a, b, path="", out=None):
    out = [] if out is None else out
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b), key=str):
            if k not in a or k not in b:
                out.append(f"{path}.{k}: only in {'python' if k in a else 'rust'}")
            else:
                differences(a[k], b[k], f"{path}.{k}", out)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append(f"{path}: {len(a)} entries, rust {len(b)}")
        for i, (x, y) in enumerate(zip(a, b)):
            differences(x, y, f"{path}[{i}]", out)
    elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and isinstance(a, bool) == isinstance(b, bool):
        if not math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9):
            out.append(f"{path}: {a!r}, rust {b!r}")
    elif a != b:
        out.append(f"{path}: {a!r}, rust {b!r}")
    return out


def columns(rows, keys=KEYS):
    return {"t": [r["t"] for r in rows], **{k: [r.get(k) for r in rows] for k in keys}}


def spoil(rows, seed):
    """Dropouts, gaps, depth jumps, a frozen bit depth, tank steps, slips codes and a bit below the hole."""
    rnd = random.Random(seed)
    rows = copy.deepcopy(rows)
    n = len(rows)
    for _ in range(12):
        i, size, key = rnd.randrange(n), rnd.choice([1, 2, 8, 60]), rnd.choice(KEYS[:21])
        for r in rows[i:i + size]:
            r[key] = None
    for _ in range(4):
        i = rnd.randrange(n)
        rows[i]["depth"] = (rows[i].get("depth") or 0) + rnd.choice([-40, -0.6, 0.4, 30])
    i = rnd.randrange(n)
    for r in rows[i:i + 40]:
        r["bit_depth"] = (r.get("depth") or 0) + 3
    i = rnd.randrange(n)
    for r in rows[i:i + 200]:
        r["bit_depth"] = 1234.5
        r["slips"] = 1.0
    i = rnd.randrange(n)
    for r in rows[i:]:
        if r.get("tank1") is not None:
            r["tank1"] += rnd.choice([-3, 2.5])
            if r.get("tank2") is not None and seed % 2:
                r["tank2"] -= 2
    for _ in range(3):
        i = rnd.randrange(n)
        del rows[i:i + rnd.choice([3, 30, 300])]
        n = len(rows)
    return rows


def restless(seed, n=6000):
    """Readings that wander across every on/off limit, with uneven sample times: rare in simulated drilling, decisive for the states."""
    rnd = random.Random(seed)
    limits = {"rpm": 10, "spm": 10, "flow_in": 50, "spp": 300, "wob": 1, "hookload": 60}
    now, rows, t, depth, off, block = {k: v * 1.0 for k, v in limits.items()}, [], T0 - n * 5, 1500.0, 1.0, 10.0
    for _ in range(n):
        t += rnd.choice([1, 5, 5, 5, 9, 29.5, 31]) if rnd.random() < .1 else 5
        for k, v in limits.items():
            now[k] = min(max(now[k] + rnd.gauss(0, v * .08), 0), v * 2.2)
        off = min(max(off + rnd.gauss(0, .12), -1), 4) if rnd.random() < .995 else rnd.choice([0, 30, 90])
        depth += rnd.choice([0, 0, .02, .05])
        block = min(max(block + rnd.gauss(0, .3), 0), 30)
        row = {"t": t, **{k: (None if rnd.random() < .01 else round(v, 3)) for k, v in now.items()}, "depth": round(depth, 3), "bit_depth": round(depth - off, 3), "block": round(block, 2),
               "slips": rnd.choice([0, 0.4, 0.5, 0.6, 1]), "torque": round(now["rpm"] * 1.3, 2), "rop": 12.0, "tank1": round(40 + now["wob"], 2), "tank2": 30.0, "tank3": 12.5, "trip_tank": round(8 - now["wob"], 2)}
        rows.append({**dict.fromkeys(KEYS), **row})
    return rows


CONFIGS = [
    {},
    {"slips_in_codes": [0], "torque_unit": "kNm", "bit_diameter_in": 12.25, "connection_target_min": 6, "classify_lookback_s": 1800, "active_tanks": ["tank1", "trip_tank"]},
    {"slips_hookload_t": 60, "min_state_s": 40, "connection_max_offbottom_m": 12, "connection_circ_split_s": 60, "trip_min_s": 300, "volume_change_m3": 0.4, "rop_bin_m": 5},
    {"connection_max_s": 200, "spm_on": None, "gap_s": "45", "active_tanks": [], "wob_on": -1, "bit_stuck_s": 0, "trip_offbottom_m": 20.5, "unknown": 1},
    demo_source.DEMO_CONFIG,
    {**demo_source.DEMO_CONFIG, "ff_cased": None, "torque_unit": "ft-lbf", "torque_limit_knm": 0.012, "drag_max_t": 2, "torque_change_max_pct": 3, "trip_speed_limit_mps": 0.2, "connection_max_offbottom_m": 15},
    {**demo_source.DEMO_CONFIG, "ff_open": 0.6, "ff_cased": 0.5, "block_weight_t": None, "slips_in_codes": None, "slips_hookload_t": 40, "spp_change_max_pct": 1, "drag_max_t": None},
]
SAVED = {
    "flow_out_cal": [[50, 400], [10, "20"], ["x", 1]], "section_targets": {"8.500": {"av_min_mps": 0.5, "x": 1}, "12": {"cuttings_max_pct": 4}, "-1": {}}, "flow_out_cal_ref": "  cert 5 ",
    "risk_matrix": {"likelihood_bands": [10, 30, 60], "consequence": {"loss": "High", "x": "Low"}, "reference": " r "}, "torque_unit": "Nm", "cost_currency": " EUR ", "trip_pipe_fill": "x",
    "unit_verification": {"wob": {"by": "a", "reference": "b"}, "rpm": {"by": " "}}, "alert_rules": {"r": {"enabled": 1, "approved_by": "x" * 99, "escalate_after_s": "60"}, "q": 3},
    "targets": {"rop": 20, "bad": "x", "s": "7"}, "slips_in_codes": [], "gap_s": True, "ff_open": "0.3", "torque_limit_knm": "abc", "optimization_goal": 5, "active_tanks": ["tank9", "tank2"],
}
SECTIONS = [{"name": "12 1/4", "md_from": 0, "md_to": 1500, "wob": [5, 10]}, {"name": "8 1/2", "md_from": 1500, "md_to": 9000, "spp": "2000"}, {"name": "x"}]
EPOCH = T0 - 2 * 86400


def well_records():
    """Simulated records as the API hands them over, newest first."""
    out = [(a["kind"], a["t"], a.get("md"), {k: v for k, v in a.items() if k not in ("kind", "t", "md")}) for a in demo_source.demo_annotations(EPOCH, 0, T0)]
    out += [(a["kind"], a["t"], a.get("md"), {k: v for k, v in a.items() if k not in ("kind", "t", "md")}) for a in demo_source.demo_wellbore_records(EPOCH, T0)]
    out += [("mud_check", a["t"], a.get("md"), {k: v for k, v in a.items() if k not in ("t", "md")}) for a in demo_source.demo_mud_checks(EPOCH, 0, T0)]
    recs = [{"id": None, "kind": k, "event_time": t, "md": md, "source": "demo", "payload": p} for k, t, md, p in out]
    return sorted(recs, key=lambda r: r["event_time"] or 0, reverse=True)


def record_sets():
    """Records and programme in several states of completeness."""
    full, plan = well_records(), programme_schema.sample_programme()
    surveys = [{"id": i, "kind": "survey", "event_time": EPOCH + i, "md": md, "source": "manual", "payload": {"inc": inc, "azi": azi}}
               for i, (md, inc, azi) in enumerate([(0, 0, 10), (600, 1, 350), (900, 18, 5), (900, 20, 8), (1500, 45, 60), (2400, 62.5, 170), (2500, "x", 3), (2600, 200, 3)])]
    flat = {"bit_run": 3, "serial": "S1", "bit_size_in": 8.5, "bit_type": "PDC", "dp_od_in": "5", "dp_id_in": 4.276, "dc_od_in": 6.5, "dc_id_in": 2.81, "bha_length_m": 150, "liner_in": 6, "stroke_in": 12, "pump_eff_pct": 97}
    mud = {"mud_weight_ppg": 10.4, "pv_cp": 18, "yp_lb100ft2": 21}

    def rec(kind, t, payload, md=None):
        return {"id": 1, "kind": kind, "event_time": t, "md": md, "source": "manual", "payload": payload}
    bare = [rec("equipment", T0 - 80000, flat, 1400.0), rec("mud_check", T0 - 70000, mud)]
    pulled = [rec("equipment", T0 - 9000, {**flat, "dull_grade": "1-2-WT"}), *bare]
    rig = [rec("rig_equipment", T0 - 90000, {"liner_in": 5.5, "block_weight_t": 14, "surface_lines": [{"length_m": 40, "id_in": 3.5}, {"name": "x"}]}),
           rec("casing", T0 - 90000, {"od_in": 9.625, "id_in": 8.68, "shoe_md": 1300}), rec("casing", T0 - 5000, {"id_in": 6.2, "status": "planned"}, 1400.0), *surveys, *bare]
    return [(full, plan), ([], None), (bare, {"sections": SECTIONS}), (rig, plan), (pulled, plan), ([*surveys, *full], {"sections": plan["sections"], "deviation_plan": [{"md": 500}]})]


def readings(engine, seed, hours):
    """Every configuration for one set of readings. Returns the result of each check and what the readings covered."""
    checks, seen, wells = [], {}, record_sets()
    rows, step = demo_source.demo_rows(EPOCH, T0 - hours * 3600, T0, 5.0)
    rows = rows if seed == 0 else spoil(rows, seed) if seed < 9 else restless(seed)

    def check(name, a, b):
        checks.append((name, differences(json.loads(json.dumps(a)), b)))

    for c, saved in enumerate(CONFIGS):
        cfg = da.merged_config(saved)
        if c == 1:
            cfg["bit_sizes"] = [(T0 - 1e6, 12.25), (T0 - 40000, 8.5)]
        start, stop, sample = [(T0 - hours * 3600, T0, step), (T0 - 20000, T0 - 3000.5, None), (T0 - 90000, T0 - 60000, 5.0)][(seed + c) % 3]
        recs, plan = wells[(seed * len(CONFIGS) + c) % len(wells)]
        counts = None
        if seed % 3 == 1:
            rnd = random.Random(seed)
            counts = [{"_n": 5, **({"_dup": 1} if rnd.random() < .01 else {}), **{k: 0 if r.get(k) is None else rnd.choice([3, 5, 5, 5]) for k in KEYS}} for r in rows]
        ask = {"rows": columns(rows), "start": start, "stop": stop, "config": cfg, "configured": KEYS[:15], "sample_s": sample, "programme": plan, "records": recs,
               "counts": {k: [x.get(k) for x in counts] for k in ["_n", "_dup", *KEYS]} if counts else None}
        a = da.analyse(copy.deepcopy(rows), start, stop, cfg, counts=counts, configured=KEYS[:15], sample_s=sample)
        ops, win = a.pop("_ops"), a.pop("_rows")
        for s in a["segments"]:
            seen[s["op"]] = seen.get(s["op"], 0) + 1
        a.update(signals={k: {"label": v[0], "unit": v[1], "kind": v[2]} for k, v in da.SIGNALS.items()}, operation_labels=da.OPERATION_LABELS,
                 section_comparison=da.section_comparison(a["rop"]["by_depth"], plan.get("sections")) if win and plan else [], equipment_usage=da.equipment_usage(win, a["config"]) if win else None,
                 stats=da.signal_stats(win) if win else {},
                 trend_deviations=da.trend_deviations(win, ops, ["rop", "wob", "rpm", "torque", "spp", "hookload", "flow_in", "spm"]) if win else [],
                 wellbore=wellbore.build(win, ops, recs, plan, a["config"], a), drillstring=drillstring.build(win, ops, recs, plan, a["config"], a))
        b = engine.call("drilling", ask)
        if win:
            td, wells_now = a["drillstring"]["torque_drag"], a["wellbore"]
            for name, there in (("torque model", td["model"]["available"]), ("bit torque", td["downhole_est"]), ("measured drag", td["drag_series"]), ("torque and drag events", td["events"]),
                                ("ECD", wells_now["current"].get("ecd_sg")), ("cuttings", wells_now["current"].get("cuttings_conc_pct")), ("planned pressures", wells_now["window"]["pp_sg"]),
                                ("connection phases", any(x["breakdown"] for x in a["drillstring"]["connections"]["items"])), ("connection under way", (a["drillstring"]["connections"]["steps"] or {}).get("in_progress"))):
                seen[name] = seen.get(name, 0) + bool(there)
        for part in ("wellbore", "drillstring"):
            check(f"{part}, readings {seed}, settings {c}, records {(seed * len(CONFIGS) + c) % len(wells)}", a.pop(part), b.pop(part))
            seen[part] = seen.get(part, 0) + bool(win)
        for name, there in (("mud events", (a["mud"] or {}).get("events")), ("connections", a["connections"]["items"])):
            seen[name] = seen.get(name, 0) + len(there or [])
        check(f"drilling, readings {seed}, settings {c}", a, b)
        check(f"current, readings {seed}, settings {c}", da.current_operation(rows, start, stop, cfg, sample_s=sample), engine.call("current", ask))
    check(f"daily depth {seed}", da.daily_depth(rows, 19800), engine.call("daily_depth", {"rows": columns(rows), "offset_s": 19800}))
    return checks, seen


def one(job):
    path, part, hours = job
    engine = Engine(path)
    if part != "settings":
        return readings(engine, part, hours)
    checks = [(f"settings {i}", differences(json.loads(json.dumps(da.merged_config(saved))), engine.call("config", saved))) for i, saved in enumerate([None, SAVED, *CONFIGS])]
    empty = {"rows": columns([]), "start": T0, "stop": T0 + 600, "config": da.merged_config(), "configured": [], "sample_s": None}
    a = {k: v for k, v in da.analyse([], T0, T0 + 600, da.merged_config()).items() if k[0] != "_"}
    checks.append(("no readings", differences(json.loads(json.dumps(a)), {k: v for k, v in engine.call("drilling", empty).items() if k in a})))

    def benchmark(t, **p):
        return {"kind": "benchmark", "event_time": t, "md": None, "payload": {"approval": "approved", **p}}
    own = [benchmark(1, metric="w2w_s", value=600, source="A"), benchmark(2, metric="connection_s", value=500, hole="open"), benchmark(3, metric="trip_in_mph", value="400", source="B"),
           benchmark(4, metric="trip_in_mph", value=300, hole="cased"), benchmark(5, metric="trip_in_mph", value=200.5, hole="open", source=""), benchmark(6, metric="stand_time_s", value=1, approval="draft"),
           benchmark(7, metric="w2w_s", value=660, source="C"), benchmark(8, metric="pre_connection_s", value=90, hole_size_in=8.5), benchmark(9e9, metric="w2w_s", value=1)]
    for i, recs in enumerate([[], own, *(r[0] for r in record_sets())]):
        cfg = da.merged_config({})
        want = well_mgmt.apply_benchmarks(cfg, well_mgmt.benchmarks_at(recs, T0))
        shoes = [c["shoe_md"] for c in well_mgmt.casing_strings(recs, T0)["installed"] if c["shoe_md"]]
        if shoes:
            want["_shoe_md"] = max(shoes)
        checks.append((f"targets {i}", differences(json.loads(json.dumps(want)), engine.call("targets", {"config": cfg, "records": recs, "t": T0}))))
    return checks, {}


def main():
    hours = float(sys.argv[2]) if len(sys.argv) > 2 else 30
    failed = total = 0
    seen = {}
    with ProcessPoolExecutor(max_workers=max(1, (os.cpu_count() or 2) // 2)) as pool:
        for checks, part in pool.map(one, [(sys.argv[1], p, hours) for p in ["settings", *range(12)]]):
            total += len(checks)
            for k, v in part.items():
                seen[k] = seen.get(k, 0) + v
            for name, diff in checks:
                if diff:
                    failed += 1
                    print(f"{name}: {len(diff)} differences")
                    for d in diff[:8]:
                        print("   ", d[:220])
    print("covered:", ", ".join(f"{k} {v}" for k, v in sorted(seen.items())))
    print(f"{total - failed} of {total} the same")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
