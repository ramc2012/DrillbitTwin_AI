"""Runs the same readings through the Rust calculations and the Python originals and lists every difference.

    python native/engine/tests/against_python.py <drillbit_engine> [hours of simulated drilling]

Needs only the backend's Python packages; no database, rig or network. The readings are simulated, with faults added.
"""
import copy
import json
import math
import os
import random
import struct
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "backend"))
from services import demo_source, drilling_analytics as da  # noqa: E402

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
]
SAVED = {
    "flow_out_cal": [[50, 400], [10, "20"], ["x", 1]], "section_targets": {"8.500": {"av_min_mps": 0.5, "x": 1}, "12": {"cuttings_max_pct": 4}, "-1": {}}, "flow_out_cal_ref": "  cert 5 ",
    "risk_matrix": {"likelihood_bands": [10, 30, 60], "consequence": {"loss": "High", "x": "Low"}, "reference": " r "}, "torque_unit": "Nm", "cost_currency": " EUR ", "trip_pipe_fill": "x",
    "unit_verification": {"wob": {"by": "a", "reference": "b"}, "rpm": {"by": " "}}, "alert_rules": {"r": {"enabled": 1, "approved_by": "x" * 99, "escalate_after_s": "60"}, "q": 3},
    "targets": {"rop": 20, "bad": "x", "s": "7"}, "slips_in_codes": [], "gap_s": True, "ff_open": "0.3", "torque_limit_knm": "abc", "optimization_goal": 5, "active_tanks": ["tank9", "tank2"],
}
SECTIONS = [{"name": "12 1/4", "md_from": 0, "md_to": 1500, "wob": [5, 10]}, {"name": "8 1/2", "md_from": 1500, "md_to": 9000, "spp": "2000"}, {"name": "x"}]


def main():
    engine = Engine(sys.argv[1])
    hours = float(sys.argv[2]) if len(sys.argv) > 2 else 30
    checks = failed = 0

    def check(name, a, b):
        nonlocal checks, failed
        checks += 1
        diff = differences(json.loads(json.dumps(a)), b)
        if diff:
            failed += 1
            print(f"{name}: {len(diff)} differences")
            for d in diff[:8]:
                print("   ", d[:220])

    for i, saved in enumerate([None, SAVED, *CONFIGS]):
        check(f"settings {i}", da.merged_config(saved), engine.call("config", saved))
    clean, step = demo_source.demo_rows(T0 - 2 * 86400, T0 - hours * 3600, T0, 5.0)
    seen = {}
    for seed in range(12):
        rows = clean if seed == 0 else spoil(clean, seed) if seed < 9 else restless(seed)
        for c, saved in enumerate(CONFIGS):
            cfg = da.merged_config(saved)
            if c == 1:
                cfg["bit_sizes"] = [(T0 - 1e6, 12.25), (T0 - 40000, 8.5)]
            start, stop, sample = [(T0 - hours * 3600, T0, step), (T0 - 20000, T0 - 3000.5, None), (T0 - 90000, T0 - 60000, 5.0)][(seed + c) % 3]
            counts = None
            if seed % 3 == 1:
                rnd = random.Random(seed)
                counts = [{"_n": 5, **({"_dup": 1} if rnd.random() < .01 else {}), **{k: 0 if r.get(k) is None else rnd.choice([3, 5, 5, 5]) for k in KEYS}} for r in rows]
            ask = {"rows": columns(rows), "start": start, "stop": stop, "config": cfg, "configured": KEYS[:15], "sample_s": sample, "programme": {"sections": SECTIONS},
                   "counts": {k: [x.get(k) for x in counts] for k in ["_n", "_dup", *KEYS]} if counts else None}
            a = da.analyse(copy.deepcopy(rows), start, stop, cfg, counts=counts, configured=KEYS[:15], sample_s=sample)
            ops, win = a.pop("_ops"), a.pop("_rows")
            for s in a["segments"]:
                seen[s["op"]] = seen.get(s["op"], 0) + 1
            seen["mud events"] = seen.get("mud events", 0) + len((a["mud"] or {}).get("events", []))
            a.update(signals={k: {"label": v[0], "unit": v[1], "kind": v[2]} for k, v in da.SIGNALS.items()}, operation_labels=da.OPERATION_LABELS,
                     section_comparison=da.section_comparison(a["rop"]["by_depth"], SECTIONS) if win else [], equipment_usage=da.equipment_usage(win, a["config"]) if win else None,
                     stats=da.signal_stats(win) if win else {},
                     trend_deviations=da.trend_deviations(win, ops, ["rop", "wob", "rpm", "torque", "spp", "hookload", "flow_in", "spm"]) if win else [])
            check(f"drilling, readings {seed}, settings {c}", a, engine.call("drilling", ask))
            check(f"current, readings {seed}, settings {c}", da.current_operation(rows, start, stop, cfg, sample_s=sample), engine.call("current", ask))
        check(f"daily depth {seed}", da.daily_depth(rows, 19800), engine.call("daily_depth", {"rows": columns(rows), "offset_s": 19800}))
    empty = {"rows": columns([]), "start": T0, "stop": T0 + 600, "config": da.merged_config(), "configured": [], "sample_s": None}
    a = da.analyse([], T0, T0 + 600, da.merged_config())
    check("no readings", {k: v for k, v in a.items() if k[0] != "_"}, {k: v for k, v in engine.call("drilling", empty).items() if k in a})
    print("covered:", ", ".join(f"{k} {v}" for k, v in sorted(seen.items())))
    print(f"{checks - failed} of {checks} the same")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
