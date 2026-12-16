# Shelly UI

A self-hosted dashboard for the **Shelly Pro EM-50** energy meter: live power,
power history against the supply limit, hourly, daily and monthly energy, minimum
power over the last 7 days, car charging sessions and mains voltage. It works in a
desktop browser and, added to the home screen, as an iPhone app.

![Dashboard in a desktop browser](docs/desktop.png)

<p>
  <img src="docs/mobile-light.png" width="300" alt="Live power on a phone, light mode">
  <img src="docs/mobile-dark.png" width="300" alt="Power and energy charts on a phone, dark mode">
</p>

The screenshots show simulated data.

## How it works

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
stays exact even when live readings have gaps. With two clamps, a year of minutes
takes roughly 150 MB, and the 5 s samples level off at about 80 MB.

Backup: `sqlite3 data/shelly.db ".backup data/backup.db"` (safe while running).

## Deploy with Docker

```bash
git clone https://github.com/iV1n5/shelly-ui.git && cd shelly-ui
cp .env.example .env
nano .env                                     # SHELLY_HOST, SHELLY_PASSWORD, ...
mkdir -p data && sudo chown 1000:1000 data    # containers run as uid 1000
docker compose up -d --build
docker compose logs -f collector              # should log "Shelly reachable"
```

The dashboard is then at `http://<host>:8090`, plain http (see [HTTPS](#https)
to change that), with no reverse proxy needed: the `web` container serves the
UI and proxies `/api` itself. Change the port with `WEB_PORT` in `.env`.

There is no login: keep it reachable only from your LAN or VPN.

Update after a change:

```bash
./update.sh
```

It pulls the latest code, rebuilds and restarts every container, then checks
each API endpoint through the web container and says if something failed. It
also points out settings in `.env` that the code no longer reads.

### HTTPS

With a certificate from a CA your devices trust (your own CA, for a LAN), the
dashboard can be served over https on the same port. nginx never requests a
certificate itself.

1. Put two PEM files in `certs/` (or in the directory named by `WEB_CERTS`,
   which can be shared with other apps using the same certificate). `certs/`
   is in `.gitignore`.
   - `cert.pem`: the certificate, followed by its intermediate CA
     certificates, if any.
   - `key.pem`: its private key, unencrypted (`chmod 600 certs/key.pem`).
2. Set `WEB_SCHEME=https` in `.env`, then run `./update.sh`.
3. Open `https://<name>:8090`, with a name the certificate covers: a
   certificate does not cover an IP address unless it lists it. Plain http
   requests on the port are redirected to https.

The certificate must meet Apple's rules, also for a private CA, or Safari
rejects it: the name in the Subject Alternative Name, Extended Key Usage with
server authentication, an RSA key of at least 2048 bits or an ECDSA key, a
SHA-2 signature, and a validity of at most 825 days (398 days only applies to
publicly trusted CAs). On an iPhone, the root CA also needs full trust in
Settings → General → About → Certificate Trust Settings.

The https address is a different site for the browser: add the iPhone app to
the home screen again from it, and remove the old one.

On renewal, replace the two files and run `docker compose restart web`.

## iPhone

Open the address in Safari, then **Share → Add to Home Screen**. It opens full
screen with its own icon.

## Development

Requires Python 3.10+ and Node 22.12+. A fake Shelly (`backend/dev/fake_shelly.py`)
generates plausible data, so you can work without the device.

```bash
# backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e '.[dev]'
pytest

# terminals 1 to 3: in backend/, with the virtual environment active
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
| `TZ`                      | `Europe/Rome`        | time zone for daily and hourly totals   |
| `POLL_INTERVAL_S`         | `5`                  | seconds between live readings           |
| `HISTORY_SYNC_INTERVAL_S` | `3600`               | seconds between history downloads       |
| `SAMPLE_RETENTION_DAYS`   | `30`                 | how many days to keep 5 s samples       |
| `WEB_PORT`                | `8090`               | port of the dashboard on the host       |
| `WEB_SCHEME`              | `http`               | `https` to serve it over https          |
| `WEB_CERTS`               | `./certs`            | directory with `cert.pem` and `key.pem` |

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
  nginx/            web server: the site, over http or https
certs/              certificate and key for https (not in git)
docs/               screenshots for this README
docker-compose.yml
CLAUDE.md           context for Claude Code
```

## License

Copyright (C) 2026 iV1n5. Free software under the
[GNU Affero General Public License v3.0](LICENSE) or, at your option, any later
version: use, change and share it as you like, as long as the source of what you
distribute, or offer to others over a network, stays open under the same license.

The components in `frontend/src/components/ui/` come from
[shadcn/ui](https://github.com/shadcn-ui/ui), under the
[MIT License](frontend/src/components/ui/LICENSE).
