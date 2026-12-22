# DrillBit Twin — developer guide (rig E-1400-7)

A self-contained, **offline** drilling-rig monitoring application for Windows x64.
It reads a DAQ-10 PLC over Modbus TCP, stores the samples in TimescaleDB, and serves a React
web UI (HMI twin, EDR strip charts, cameras, Rig Analytics, WITSML export) on
`http://<pc>:8081`. No Docker, no internet, no installed Python/Node — everything ships inside
the folder under `runtime/`.

---

## 1. Project structure

```
DrillbitTwin_Windows_Offline/
│
├── DrillbitTwin start.exe / .bat        Start the whole stack (run as a NORMAL user)
├── DrillbitTwin stop.exe  / .bat        Stop it, keep data
├── launcher.py                          ★ Process supervisor: starts & watches every service
├── recovery.py                          When a stopped service is started again (used by launcher.py)
├── backend_bootstrap.py                 Entry point the launcher uses for the API (uvicorn)
├── analytics_bridge.py                  Hot-patch analytics on port 18002 without a restart
├── modbus_optimize.py                   Optional: fewer Modbus requests per poll (read-only)
├── config.env                           Credentials & switches (DB, MQTT, JWT, WITSML…)
├── nginx.conf.template                  Web-server template (@WEBPORT@/@APIPORT@/@WEBROOT@); used only without the Go server
├── native/                              Rust calculation engine and history library (see native/README.md)
├── server/                              Go server: screens, sign-in, wells, readings, equipment (see native/README.md)
├── package_zip.py / verify_*.py         Packaging and post-install self-checks
├── README.txt / PACKAGE_CONTENTS.txt    End-user install notes (not for developers)
│
├── backend/                             ── FastAPI application ──
│   ├── main.py                          App factory, CORS, router wiring, /rig/* endpoints
│   ├── database.py                      SQLAlchemy engine/session, TimescaleDB schema check
│   ├── db_models.py                     ORM tables (users, wells, well_gto*, modbus_*, …)
│   ├── models.py                        Pydantic request/response schemas
│   ├── auth/                            JWT login, password hashing, role checks
│   │   ├── router.py                    /auth/login, /auth/me …
│   │   └── utils.py                     Token creation/verification, get_current_user
│   ├── services/                        ★ All business logic (see §3 for the map)
│   ├── tests/                           pytest suites + WITSML trial scripts and notes
│   ├── scripts/                         One-off admin/debug scripts (create_admin, check_*)
│   ├── patch_*.py, seed_*.py            Historic DB migrations for the DAQ-10 register map
│   ├── poller.py, scanner.py            Legacy/standalone Modbus helpers (not in the hot path)
│   ├── data/                            Edge-sync buffer and sync state
│   └── requirements.txt                 Python dependencies (already installed in runtime/)
│
├── frontend/                            ── React 18 + TypeScript + Vite + MUI ──
│   ├── src/
│   │   ├── main.tsx / App.tsx           Bootstrap + all routes and the role-based menu
│   │   ├── api.ts                       ★ Axios client, token handling, shared /rig/latest poll
│   │   ├── liveSocket.ts                One shared /ws/realtime WebSocket per browser tab
│   │   ├── telemetry.ts                 Field quality (LIVE/STALE/MISSING), activity & slips codes
│   │   ├── clock.ts                     Rig-server clock offset (freshness judged on rig time)
│   │   ├── auth.ts, demoMode.ts         Session helpers, demo/live switch
│   │   ├── hooks/useRealtimeData.ts     ★ Single poller + socket merge, per-field freshness
│   │   ├── pages/                       One file per screen (see §4)
│   │   ├── components/
│   │   │   ├── Analytics/               Rig Analytics shell, widgets, theme
│   │   │   │   └── rig/                 ★ The analytics screens: rigApi.ts, RigShell, RigConfig,
│   │   │   │                              charts, per-tab files, QuickSetup, AskPanel
│   │   │   ├── Common/                  Shared UI atoms
│   │   │   ├── TimeChart.tsx            Canvas chart (uPlot) for every long or live trend
│   │   │   └── *.tsx                    Gauges, modals, well manager, visualizer
│   │   └── assets/, index.css           Images and global styles
│   ├── tests/                           Vitest: every page without a rig, charts, telemetry rules
│   ├── dist/                            ★ Built site actually served by nginx
│   ├── public/, static/                 Static assets copied into the build
│   ├── vite.config.js                   Dev server :3001, proxy /api + /ws, chunk splitting
│   └── package.json                     Scripts: dev / build / lint / preview
│
├── runtime/                             Bundled third-party binaries (never edit by hand)
│   ├── python/                          CPython + all site-packages
│   ├── pgsql/                           PostgreSQL + TimescaleDB extension
│   ├── telegraf/                        Modbus collector (telegraf.exe)
│   ├── nginx/                           Web server (also writes logs/access.log)
│   ├── mosquitto/                       MQTT broker
│   ├── node/                            Node.js, only needed to rebuild the frontend
│   ├── native/                          Built from server/ and native/: drillbit_server.exe, drillbit_engine.exe, drillbit_history.dll
│   ├── go2rtc/                          Optional RTSP→browser camera converter
│   └── influx/, llm/                    Legacy history migration, local AI model
│
├── data/                                ★ Runtime state — never delete
│   ├── postgres/                        The database itself (telemetry + app tables)
│   ├── telegraf.conf                    GENERATED from the DB; do not hand-edit
│   ├── launcher.json / launcher.lock    Which processes are running (pid, token)
│   ├── analytics_cache/, witsml/, ai/   Caches and service state
│   └── go2rtc.yaml, mosquitto.conf      Generated service configs
│
├── logs/                                launcher, backend, telegraf, postgres, nginx, cameras
│
├── _backups/                            Timestamped copies made before each change
├── _staging_*/ , _transfer/ , Claude outputs/
                                         Working folders: update zips, staging, scratch.
                                         NOT part of the running application.
└── DEVELOPER_GUIDE.md                   This file
```

---

## 2. How the data flows

```
DAQ-10 PLC (Modbus TCP 10.1.0.191:502)
      │  read-only, every 500 ms          ← telegraf.exe, config generated by telegraf_sync.py
      ▼
TimescaleDB  telemetry.modbus   (time, tags JSONB, fields JSONB)
      │
      ├─► services/timescale.py  ── newest value per field + quality ──┐
      │                                                               │
      ├─► services/analytics.py  ── 1 s broadcast ──► /ws/realtime ────┤
      │                                                               ▼
      └─► services/drilling_analytics*.py ── bucketed history,   React UI
          classification, KPIs, alerts ──► /analytics/*            (nginx :8081)
```

**Ports** (all bound to the PC, nothing public): PostgreSQL `15432`, MQTT `11883`,
Python backend `18000`, Go server `8081` (nginx without it), launcher control `18091`, temporary analytics bridge `18002`.

**Freshness rule.** A value is `LIVE` only while its own sample is younger than 10 s
(`telemetry_contract.record_quality`, mirrored in `frontend/src/telemetry.ts`). Anything else is
`STALE` / `MISSING` / `INVALID` and the UI must render `—`, never `0`.

---

## 3. backend/services — what lives where

| Area | Files | What it does |
|---|---|---|
| Telemetry core | `timescale.py`, `telemetry_contract.py`, `analytics.py`, `websocket_server.py` | Reads TimescaleDB, field registry + unit conversion + quality, 1 s WebSocket broadcast |
| Collector config | `telegraf_sync.py`, `modbus_config.py` | Generates `data/telegraf.conf` from the DB register map; DAQ-10 CRUD |
| PLC commands (off by default) | `server/commands.go`; without the Go server `plc_write_policy.py`, `modbus_router.py`, `modbus_control.py` | The only path that can send a value to a PLC |
| Rig Analytics | `drilling_analytics.py` (classifier, KPIs), `drilling_analytics_api.py` (★ 3 100 lines, every `/analytics/*` endpoint, caching, alert engine thread) | Operation classification, ROP/connections/NPT, caching, CSV export. For the real rig `/analytics/drilling` and `/analytics/current` are answered by `server/analytics.go` with the Rust engine |
| Alerts | `alerts.py` (pure rules + lifecycle), `alerts_store.py` (DB events) | Operational alerts; **off until approved values are entered** |
| Analytics pages | `drilling_perf.py`, `rig_performance.py`, `overview.py`, `predictive.py`, `drillstring.py`, `wellbore_intel.py`, `hydraulics.py`, `sheets.py`, `analytics_health.py`, `data_status.py` | One module per analytics screen |
| Wells & programme | `wells.py`, `well_mgmt.py`, `well_gto.py`, `wellbore.py`, `programme_schema.py` | Well records, sections, targets, GTO programme |
| Assistant (local AI) | `assistant*.py`, `requirements_catalog.py` | "Ask DrillBit Twin" panel, evidence-backed answers |
| WITSML / ETP | `witsml_*.py`, `etp*.py` (~25 files, dev + prod split) | 1.4.1.1 SOAP and 2.1/ETP export, grants, change feed |
| Platform | `preferences.py`, `messages.py`, `cameras.py`, `edge_sync.py`, `sync_agent.py`, `export.py`, `isolated_app_mode.py`, `demo_source.py` | Settings, central messaging, cameras, edge→central sync, demo data. With the Go server, `server/uplink.go` does the sync and `sync_agent.py` rests |

`demo_source.py` is kept **completely separate** from live data: demo alerts and history never mix
with real operational ones.

---

## 4. frontend/src/pages — screen map

| Route | File | Purpose |
|---|---|---|
| `/twin`, `/viewer-twin` | `DrillingTwin.tsx`, `ViewerTwin.tsx` | The HMI mimic of the driller's screen |
| `/drilling-overview` | `DrillingOverview.tsx` + `…Scene.tsx` + `drillingOverviewModel.ts` | Rig schematic: block follows HEIGHT, bit follows Bit Depth, alert card beside the bit (`DrillingAlerts.tsx`) |
| `/edr` | `EDR.tsx` + `edr/` | Electronic Drilling Recorder strip charts, time/depth mode, export |
| `/cameras` | `Cameras.tsx`, `cameraTrend.ts` | Camera wall + the shared trend panel used by other pages |
| `/analytics/*` | `components/Analytics/**` | 12 Rig Analytics screens + Configure |
| `/mud-pump/:id`, `/genset`, `/energy`, `/engine/:id` | `MudPump.tsx`, `GenSetHub.tsx`, `EnergyDashboard.tsx`, `EngineDetails.tsx` | Equipment pages |
| `/well`, `/operation`, `/sync`, `/users`, `/login` | `WellPage.tsx`, `Operation.tsx`, `EdgeSyncPage.tsx`, `Users.tsx`, `Login.tsx` | Well data, BOP/ops, edge sync, admin |

Pure logic is deliberately split out of the JSX (`drillingOverviewModel.ts`, `telemetry.ts`,
`powerPlant.js`, `cameraTrend.ts`) so it can be unit-tested without a browser.

---

## 5. Running and testing it

**Start the whole stack (Windows):** double-click `DrillbitTwin start.exe` as a *normal* user,
then open `http://127.0.0.1:8081`. First start restores the packaged databases.
Watch `logs/launcher.log` if the browser does not open.

**Backend tests** (fast, synthetic data, no PLC and no PostgreSQL needed):

```bat
cd backend
..\runtime\python\python.exe -m pytest -q tests\test_alerts.py tests\test_drilling_analytics.py
```

`pytest` on its own, from `backend/`, runs everything; `tests/conftest.py` supplies a throw-away database.
WITSML `check_*.py` files are manual trial scripts, not pytest suites.

**Rebuilding the UI:**

```bat
cd frontend
..\runtime\node\npm.cmd run build     :: writes frontend/dist, which the web server serves
..\runtime\node\npm.cmd test          :: type check is part of the build; the tests open every page without a rig
```

A UI-only change therefore needs just a new `dist` + `Ctrl+F5` — no restart.
Backend changes need the app restarted (or `analytics_bridge.py install` for analytics only).

---

## 6. House rules you must keep

1. **The PLC is read-only unless the rig switches writing on.** Modbus function codes 3/4 only. Any command must go through
   `services/plc_write_policy.py`; never add a second path or an exemption.
2. **Never invent a number.** No fallback zeros, no estimated KPIs. Missing data renders `—`
   with the reason in the tooltip.
3. **No unapproved thresholds.** Alert limits stay empty until the rig signs them off; a rule
   without its settings reports "missing", it does not guess.
4. **Don't name a diagnosis.** Indicators may say what the sensors show, never "confirmed kick",
   "pack-off" or "stuck pipe".
5. **Demo stays isolated** from real alerts and history, and is always labelled.
6. **Synthetic tests ≠ operational validation.** Validation means a comparison against recorded
   rig data, and it has not been done yet.
7. `data/telegraf.conf` is generated — change the register map in the UI/DB and let
   `telegraf_sync.py` rewrite it.
8. Credentials never go into code or logs (camera passwords, `config.env`).

---

## 7. Where to start reading

1. `launcher.py` — see every process the product is made of.
2. `backend/main.py` → `/rig/latest` — the shortest path from PLC to screen.
3. `frontend/src/hooks/useRealtimeData.ts` + `telemetry.ts` — how the UI decides a value is live.
4. `backend/services/drilling_analytics.py` → `classify_operations` — the heart of the analytics.
5. `backend/tests/test_phase1_integrity.py` — the data-integrity rules, written as tests.
