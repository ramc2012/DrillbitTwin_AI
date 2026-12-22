"""Connects the Rust history engine (native/history) to the chart queries.

PostgreSQL only streams the recorded samples; parsing and bucketing happen in the library, outside Python's lock. The
library is optional: when it is missing, switched off (DRILLBIT_NATIVE_HISTORY=0) or reports anything unexpected, `run`
returns None and services/timescale.py uses its SQL, which gives the same answer more slowly.
"""
import ctypes
import json
import logging
import os
import sys
import threading

logger = logging.getLogger(__name__)
ABI = 2
MODES = {"average": 0, "envelope": 1, "counted": 2}
BATCH = 1 << 20
_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
_NAME = {"win32": "drillbit_history.dll", "darwin": "libdrillbit_history.dylib"}.get(sys.platform, "libdrillbit_history.so")
_lock = threading.Lock()
_lib = None
_state = "not loaded"


def _load():
    """The library, or None. Tried once per process."""
    global _lib, _state
    with _lock:
        if _state != "not loaded":
            return _lib
        if os.getenv("DRILLBIT_NATIVE_HISTORY", "1") == "0":
            _state = "sql (switched off)"
            return None
        path = os.getenv("DRILLBIT_NATIVE_HISTORY_PATH") or os.path.join(_ROOT, "runtime", "native", _NAME)
        if not os.path.exists(path):
            _state = "sql (library not installed)"
            return None
        try:
            lib = ctypes.CDLL(path)
            lib.dbh_abi.restype = ctypes.c_int
            if lib.dbh_abi() != ABI:
                raise OSError(f"interface {lib.dbh_abi()}, expected {ABI}")
            lib.dbh_new.restype = ctypes.c_void_p
            lib.dbh_new.argtypes = [ctypes.c_int, ctypes.c_int64, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p, ctypes.c_size_t]
            lib.dbh_feed.restype = ctypes.c_int
            lib.dbh_feed.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t]
            lib.dbh_finish.restype = ctypes.c_int64
            lib.dbh_finish.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
            lib.dbh_free.restype = None
            lib.dbh_free.argtypes = [ctypes.c_void_p]
        except (OSError, AttributeError) as exc:
            _state = f"sql (library refused: {exc})"
            logger.warning("History engine: %s", _state)
            return None
        _lib, _state = lib, "rust"
        return lib


def status() -> str:
    """Which engine answers history requests, for /health."""
    _load()
    return _state


class _Sink:
    """File-like target for COPY: hands the stream to the library in large pieces."""

    def __init__(self, lib, handle):
        self.lib, self.handle, self.parts, self.size = lib, handle, [], 0

    def write(self, data):
        self.parts.append(bytes(data))
        self.size += len(data)
        if self.size >= BATCH:
            self.flush()
        return len(data)

    def flush(self):
        if self.parts:
            data = b"".join(self.parts)
            self.parts, self.size = [], 0
            code = self.lib.dbh_feed(self.handle, data, len(data))
            if code:
                raise RuntimeError(f"history engine error {code}")


def run(engine, table, start, stop, bucket, fields=None, device_name=None, discrete=(), mode="average"):
    """List of result rows [bucket epoch seconds, field, ...numbers], ordered by bucket, or None to use the SQL."""
    lib = _load()
    if lib is None or engine.dialect.name != "postgresql":
        return None
    names = list(fields) if fields else None
    if any("\n" in name for name in (names or [])):
        return None
    only = "\n".join(names).encode() if names else None
    codes = "\n".join(discrete).encode()
    handle = lib.dbh_new(MODES[mode], int(bucket), only, len(only or b""), codes, len(codes))
    try:
        sink = _Sink(lib, handle)
        where, params = "time >= %s AND time <= %s", [start, stop]
        if device_name is not None:
            where += " AND tags->>'device_name' = %s"
            params.append(str(device_name))
        if mode == "counted":                      # its sample count is of the samples that hold one of the fields
            where += " AND fields ?| %s"
            params.append(names)
        with engine.connect() as connection:
            with connection.connection.cursor() as cursor:
                inner = cursor.mogrify(f"SELECT time, fields::jsonb FROM telemetry.{table} WHERE {where}", params).decode()
                cursor.copy_expert(f"COPY ({inner}) TO STDOUT (FORMAT binary)", sink)
        sink.flush()
        out = ctypes.c_void_p()
        size = lib.dbh_finish(handle, ctypes.byref(out))
        if size < 0:
            raise RuntimeError(f"history engine error {size}")
        text = ctypes.string_at(out, size).decode() if size else ""
    except Exception as exc:
        logger.warning("History engine failed, using SQL for this request: %s", exc)
        return None
    finally:
        lib.dbh_free(handle)
    names = {}
    rows = []
    for line in text.splitlines():
        epoch, name, *numbers = line.split("\t")
        if name not in names:
            names[name] = json.loads(name)
        rows.append([int(epoch), names[name], *map(float, numbers)])
    return rows
