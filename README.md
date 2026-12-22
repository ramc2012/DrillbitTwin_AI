# DrillBit Twin (offline Windows edition) with Rig Analytics and Ask DrillBit Twin

Source of the DrillBit Twin rig-monitoring application as installed on the E-1400-7 Windows PC (offline, no Docker).

* `backend/` – FastAPI backend (TimescaleDB/PostgreSQL), Modbus read-only acquisition, Rig Analytics API,
  Ask DrillBit Twin (`services/assistant*.py`, local model only, read-only tools, PDF/CSV reports).
* `frontend/` – React/Vite dashboard (`npm ci && npm run build`), served by nginx from `frontend/dist`.
* `launcher.py`, `DrillbitTwin start/stop.bat`, `local_ai.py` – Windows launcher, optional local AI (llama.cpp on 127.0.0.1).
* `Claude outputs/DrillbitTwin_LocalAI_Bundle_v1.0.0/` – offline installer for the local AI (scripts and manifest only).

Not in this repository (by design): `config.env` and all passwords, databases (`data/`), logs, the bundled runtimes
(`runtime/`: Python, PostgreSQL, nginx, Telegraf, llama.cpp) and AI model files. Seed passwords must be supplied through
`config.env` (`ADMIN_PASSWORD`, `OPERATOR_PASSWORD`). Model files are obtained through the approved transfer process
listed in `Claude outputs/DrillbitTwin_LocalAI_Bundle_v1.0.0/TO_TRANSFER.txt`.

## Sending values to the PLC

Off by default: DrillBit Twin monitors, it does not command. Analytics and the assistant can never write.
Depth setting, zeroing, calibration and set points work only when `config.env` contains both

    PLC_WRITES_ENABLED=1
    MANAGER_PIN=<at least 4 digits>

and then every write needs a signed-in operator, the PIN, a register in the saved map with an approved minimum and
maximum, and an entry in the `plc_write_audit` table made before anything is sent. Generator controllers and the gas skid
are never written. The rules live in one file, `backend/services/plc_write_policy.py`.

Optional, also off by default:

* `TWINSTOP_HOOTER_HOST=<PLC address>` lets the rig hooter follow the on-screen alarm (needs `PLC_WRITES_ENABLED=1`).
* `KIOSK_USERNAME=<operator account>` lets the rig PC's own screen sign in without a password at `/operator-autologin`.
  Other computers are refused, and an administrator account is never accepted.
