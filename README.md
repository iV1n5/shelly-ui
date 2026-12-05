# Shelly UI

A self-hosted dashboard for the **Shelly Pro EM-50** energy meter: live power,
power history, hourly, daily and monthly energy, minimum power over the last 7 days and
car charging sessions. It works in a desktop browser and, added to the home screen, as an iPhone
app.

```
Shelly ──HTTP digest──▶ collector (Python) ──writes──▶ SQLite (./data)
                                                          │ reads
Browser ◀── web: nginx + React ──/api──▶ api (FastAPI) ◀──┘
```

- **collector** reads the Shelly every 5 s (`Shelly.GetStatus`) and every hour
  downloads the device's one-minute history (`EM1Data.GetData`). If the Wi-Fi
  link drops, the missing minutes are fetched on the next run, so the history
  stays complete.
- **api** reads SQLite and picks the resolution from the requested range
  (5 s samples up to 6 h, then aggregated minutes, about 1500 points per series).
- **web** is nginx serving the React build (Vite, TypeScript, Tailwind,
  shadcn/ui, Recharts through shadcn's `chart` component) and proxying `/api`.

## Stored data

| Table     | Content                                        | Kept      |
|-----------|------------------------------------------------|-----------|
| `samples` | power, voltage, current, power factor every 5 s | 30 days   |
| `minutes` | one-minute history downloaded from the Shelly  | forever   |
| `state`   | last contact, last error, sync progress        | –         |

Energy comes from the Shelly's own counters, not from integrating power, so it
stays exact even when live readings have gaps. A year is roughly 60 MB.

Backup: `sqlite3 data/shelly.db ".backup data/backup.db"` (safe while running).

## Deploy with Docker

```bash
git clone git@github.com:iV1n5/shelly-ui.git && cd shelly-ui
cp .env.example .env
nano .env                                     # SHELLY_HOST, SHELLY_PASSWORD, ...
mkdir -p data && sudo chown 1000:1000 data    # containers run as uid 1000
docker compose up -d --build
docker compose logs -f collector              # should log "Shelly reachable"
```

The dashboard is then at `http://<host>:8090`, plain http, with no reverse
proxy needed: the `web` container serves the UI and proxies `/api` itself.
Change the port with `WEB_PORT` in `.env`.

There is no login: keep it reachable only from your LAN or VPN.

Update after a change:

```bash
./update.sh
```

It pulls the latest code, rebuilds and restarts every container, then checks
each API endpoint through the web container and says if something failed. It
also points out settings in `.env` that the code no longer reads.

## iPhone

Open the address in Safari, then **Share → Add to Home Screen**. It opens full
screen with its own icon.

## Development

Requires Python 3.10+ and Node 22+. A fake Shelly (`backend/dev/fake_shelly.py`)
generates plausible data, so you can work without the device.

```bash
# backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e '.[dev]'
pytest

# terminal 1: fake Shelly with 10 days of history
python -m dev.fake_shelly --port 8099 --days 10
# terminal 2: collector
SHELLY_HOST=127.0.0.1:8099 DB_PATH=./data/dev.db python -m shelly_monitor.collector
# terminal 3: API
DB_PATH=./data/dev.db uvicorn shelly_monitor.api:app --reload --port 8000

# terminal 4: frontend with hot reload on http://localhost:5173
cd frontend && npm install && npm run dev
```

To use the real device, set `SHELLY_HOST` to its IP and `SHELLY_PASSWORD`.
API docs: `http://localhost:8000/api/docs`.

The components in `frontend/src/components/ui/` are stock shadcn/ui; add more
with `cd frontend && npx shadcn@latest add <name>`.

## Configuration (`.env`)

| Variable                  | Default              | Notes                                   |
|---------------------------|----------------------|-----------------------------------------|
| `SHELLY_HOST`             | required             | IP or `host:port` of the Shelly         |
| `SHELLY_PASSWORD`         | empty                | user is always `admin`                  |
| `CHANNELS`                | `0:Apartment,1:Car`  | clamp names                             |
| `CAR_CHANNEL`             | `1`                  | empty to disable charging sessions      |
| `SUPPLY_LIMIT_A`          | `25`                 | × measured voltage = power limit        |
| `POLL_INTERVAL_S`         | `5`                  |                                         |
| `HISTORY_SYNC_INTERVAL_S` | `3600`               | how often to download minute history    |
| `SAMPLE_RETENTION_DAYS`   | `30`                 | how long to keep 5 s samples            |
| `WEB_PORT`                | `8090`               | port of the dashboard on the host       |

## Layout

```
backend/
  shelly_monitor/   config, db, shelly_client, collector, analytics, api
  dev/              fake Shelly for development and tests
  tests/
frontend/
  src/components/   live panel, charts, tables (ui/ = shadcn)
  src/lib/          API client and formatting
  public/           icons and manifest for the iPhone
docker-compose.yml
CLAUDE.md           context for Claude Code
```
