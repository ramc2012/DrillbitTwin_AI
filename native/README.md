# Go and Rust parts

The application is being moved from Python to Go (server, API) and Rust (heavy calculations), one part at a time. What has
moved is answered by the Go server; it passes everything else on to the Python backend, so every page works at any time.

| Part | Language | Job | Without it |
|---|---|---|---|
| `server/` → `drillbit_server.exe` | Go, two vendored libraries | The web server on port 8081: pages, sign-in, settings, wells, readings, history, exports, generators, gas skid, mud pumps, messages, live feed | nginx and the Python backend, as before (`DRILLBIT_GO_SERVER=0` in `config.env` does the same) |
| `native/engine/` → `drillbit_engine.exe` | Rust | Calculation process started by the server: chart history. No access to PLC, database or network | The server uses SQL; slower |
| `native/history/` → `drillbit_history.dll` | Rust, no dependencies | The same history code, for the Python backend | SQL in `backend/services/timescale.py` |

**Build for the rig PC** (Docker, from the project folder). The files go to `runtime/native/`, where the launcher finds them:

    docker build -f native/Dockerfile --output runtime/native .

**Test**

    cd native/history && cargo test
    cd native/engine && cargo build --release
    cd server && ENGINE=../native/engine/target/release/drillbit_engine go test -race .

**Compare with Python** (both running on the same development database; it writes test rows):

    python server/parity.py http://127.0.0.1:18100 http://127.0.0.1:18106/api accounts wells readings history5 equipment

An answer counts as the same only if Go gave it itself. A new route belongs in `parity.py` before Python's copy is removed.

**Rules**
- The generator run-time ledger has one keeper: `GENERATOR_LEDGER` is `server` or `backend`, set by the launcher.
- Writing to a PLC is still done only by `backend/services/plc_write_policy.py`.

**Check on the rig**: `http://127.0.0.1:8081/health/server` shows the connected screens and which history engine is in use.
