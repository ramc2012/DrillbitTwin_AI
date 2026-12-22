# Go and Rust parts

The application is being moved from Python to Go (server, API) and Rust (heavy calculations), one part at a time. What has
moved is answered by the Go server; it passes everything else on to the Python backend, so every page works at any time.

| Part | Language | Job | Without it |
|---|---|---|---|
| `server/` → `drillbit_server.exe` | Go, two vendored libraries | The web server on port 8081: pages, sign-in, settings, wells, readings, history, exports, generators, gas skid, mud pumps, cameras, messages, live feed, device setup, PLC commands, upload to the central server, drilling analysis of the real rig | nginx and the Python backend, as before (`DRILLBIT_GO_SERVER=0` in `config.env` does the same) |
| `native/engine/` → `drillbit_engine.exe` | Rust | Calculation process started by the server: chart history and the drilling analysis (operations, ROP, connections, trips, mud, wellbore, drillstring). No access to PLC, database or network | The server uses SQL and passes the drilling analysis on to Python; slower |
| `native/history/` → `drillbit_history.dll` | Rust, no dependencies | The same history code, for the Python backend: charts and all analysis pages | SQL in `backend/services/timescale.py` |

**Build for the rig PC** (Docker, from the project folder). The files go to `runtime/native/`, where the launcher finds them:

    docker build -f native/Dockerfile --output runtime/native .

**Test**

    cd native/history && cargo test
    cd native/engine && cargo build --release
    cd server && ENGINE=../native/engine/target/release/drillbit_engine go test -race .

**What is still Python**: the other analysis pages (Overview, Drilling Performance, Wellbore, Predictive, Rig Performance, Health,
reports) and what is entered for them, alerts, the assistant, demo mode with its simulator, WITSML, ETP, the message link to the
central server, EnerTwin, specialized services and the BOP display.

**Compare the calculations with Python** (needs no database; 366 cases):

    python native/engine/tests/against_python.py native/engine/target/release/drillbit_engine 12

**Compare with Python** (both running on the same development database; it writes test rows):

    python server/parity.py http://127.0.0.1:18100 http://127.0.0.1:18106/api accounts wells readings history5 equipment analytics

An answer counts as the same only if Go gave it itself. A new route belongs in `parity.py` before Python's copy is removed.

Groups `devices` and `commands` need more settings, named at their start; `commands` must be given stand-in PLCs, never a real one.

**Rules**
- The generator run-time ledger has one keeper: `GENERATOR_LEDGER` is `server` or `backend`, set by the launcher.
- The upload to the central server has one sender: `CENTRAL_SYNC` is `server` or `backend`, set by the launcher. Both use the files in
  `backend/data/sync_buffer`, so nothing is lost when it changes.
- A change to a drilling calculation is made in Python and in Rust: demo mode and the other pages use the Python one.
- Sending a value to a PLC: only `server/commands.go`, off unless the rig switches it on. The Python copy
  (`backend/services/plc_write_policy.py`) answers only when the Go server is not installed; keep the rules the same.

**Check on the rig**: `http://127.0.0.1:8081/health/server` shows the connected screens and which history engine is in use.
