# CLAUDE.md

Context for Claude Code when working on this repository.

## What this is

A self-hosted dashboard for a **Shelly Pro EM-50** energy meter (single phase,
two clamps). Channel 0 measures the apartment, channel 1 the EV wallbox; the two
are separate lines, so the house total is their sum. It runs with Docker on a
small home server behind nginx and is also used on an iPhone as a home-screen
web app.

```
Shelly ──HTTP digest──▶ collector (Python) ──writes──▶ SQLite (./data)
                                                          │ reads
Browser ◀── web: nginx + React ──/api──▶ api (FastAPI) ◀──┘
```

## Conventions

- **Everything in English**: code, comments, docs, commit messages and UI
  copy (en-GB formats: 24-hour clock, day before month).
- The UI is for its owner: **no explanatory text**, no card descriptions or
  helper sentences. Titles, numbers, units and controls only.
- SI units only.
- Never commit secrets or home-network details: `.env` is git-ignored, and
  `.env.example` must only contain placeholders. Use example IPs such as
  `192.168.1.50` in docs. The README screenshots in `docs/` show simulated
  data, never the owner's: real charts tell when the house is empty.
- Licensed under the AGPL-3.0 or later; `src/components/ui/` stays under shadcn's MIT.
- Commit author email is the GitHub noreply address already set in the repo's
  git config.

## Backend (`backend/`, Python 3.10+)

- `shelly_monitor/shelly_client.py`: RPC over HTTP with digest auth (user is
  always `admin`). Uses `Shelly.GetStatus`, `EM1Data.GetRecords`,
  `EM1Data.GetData` (chunked: follow `next_record_ts`).
- `collector.py`: polls `Shelly.GetStatus` every 5 s into `samples`; every hour
  downloads the device's 1-minute history into `minutes`, resuming from
  `state.history_synced_until:<channel>` minus 5 min overlap. The Wi-Fi link
  to the device is weak and drops often: this is expected, the history sync
  fills the gaps. Only online/offline transitions are logged. Network errors
  keep the normal 5 s pace; a 401 (wrong password) or 429 (device lockout,
  typically after failed logins) pauses every request for 60 s, doubling up to
  15 min and honouring `Retry-After`, then resets on the next success.
  Docker Compose expands `$` in `.env`: passwords go in single quotes.
- The device has two 2022 "factory test" record blocks: ignored via
  `Settings.min_valid_ts`.
- `analytics.py`: resolution choice (5 s samples up to 6 h, then minute buckets,
  ~1500 points max), hourly/daily/monthly kWh from `minutes.energy_wh` (the
  last hours not yet synced come from the cumulative counter in `samples`),
  today's kWh from the cumulative counter, charging sessions (> 300 W, gaps ≤ 15 min),
  minimum power (lowest total of the per-minute `min_act_power` over 7 days,
  plus daily minima): the always-on floor of the house.
- `api.py`: `/api/config`, `/api/live`, `/api/power`, `/api/voltage`,
  `/api/energy`, `/api/sessions`, `/api/minimum`. OpenAPI docs at `/api/docs`.
  The supply limit is dynamic: `/api/live` returns `SUPPLY_LIMIT_A` (25 A)
  times the voltage measured now (230 V nominal without a reading), because
  the breaker trips on current, not power; `/api/power` also returns it over
  time (`limit`), the red dashed line of the power chart, which only enters the
  chart's y range once the load reaches 75% of it. Voltage charts use ~300 averaged
  points with a min-max band, also from the 5 s samples for spans up to 6 h.
- `dev/fake_shelly.py`: fake device with plausible data, used by tests and for
  local development without the real meter.

Commands:

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e '.[dev]'
pytest
python -m dev.fake_shelly --port 8099 --days 10
SHELLY_HOST=127.0.0.1:8099 DB_PATH=./data/dev.db python -m shelly_monitor.collector
DB_PATH=./data/dev.db uvicorn shelly_monitor.api:app --reload --port 8000
```

## Frontend (`frontend/`)

React 19, TypeScript, Vite, Tailwind CSS v4, **shadcn/ui** (new-york style,
neutral theme, Geist font), Recharts through shadcn's `ChartContainer`.

- `src/components/ui/` contains **unmodified shadcn components** (copied from
  the shadcn-ui/ui repository, new-york-v4) (button, badge, card, chart,
  table, toggle, toggle-group). Add more with the CLI:
  `npx shadcn@latest add <name>`; do not hand-write UI primitives.
- `src/index.css` holds the shadcn neutral theme verbatim. Only deviations:
  `--chart-1` (blue, apartment) and `--chart-2` (amber, car) carry meaning, and
  `--success` for the connection dot. Dark mode follows the system through
  `@custom-variant dark (@media (prefers-color-scheme: dark))`, so there is no
  `.dark` class toggle.
- Page structure: `App.tsx` → `StatusLine` (connection badge), `LivePanel`
  (total + per-channel cards and the bar against the 25 A supply limit, also
  marked at the 10 A and 16 A ratings of the house circuits),
  `SectionCard`s with a `ToggleGroup` for the range of `PowerChart` and
  `EnergyChart`, then `MinimumPower` and `ChargingSessions`, then one Voltage
  card (`VoltageChart`): the live voltage and the limit it allows on the left,
  the range's min and max in grey on the right, the history chart below.
- In `PowerChart` the car's outline is a separate line over the stacked areas,
  drawn only while the car draws power, so it never covers the apartment's.
- On touch screens `useTouchTooltip` decides when chart tooltips show: a tap
  or a sideways drag opens them, scrolling or a touch outside closes them
  (Recharts alone opens them on any touchmove and never closes them).
- Data fetching: `usePolling` (no external state library), paused while the
  page is hidden and refreshed on return when a load fell due meanwhile; chosen
  ranges are remembered in `localStorage` via `useStoredState`.
- iPhone home-screen app: `public/manifest.webmanifest`,
  `apple-touch-icon.png`, safe-area padding in `App.tsx`.

Commands:

```bash
cd frontend
npm install
npm run dev     # http://localhost:5173, proxies /api to http://127.0.0.1:8000
npm run build
```

## Deployment

Deployed on the owner's home server with Docker Compose, `.env` copied from
`.env.example` and `./data` owned by uid 1000. The owner updates it with
`./update.sh`: `git pull --ff-only`, `docker compose up -d --build`, then a
check of every API endpoint through nginx. Keep its endpoint list in step with
the API. The `web` container (nginx) serves the build and proxies `/api` to the
`api` container, re-resolving it through Docker's DNS because a rebuilt `api`
gets a new address; it is published directly on host port 8090 (`WEB_PORT`),
no reverse proxy on the host. Plain http by default; with `WEB_SCHEME=https`,
https on the same port with a certificate of the owner's own CA, mounted from
`certs/` (`WEB_CERTS`, never in git or in an image). In `frontend/nginx/`,
`scheme.sh` (run by the nginx image's entrypoint) puts `http.conf` or
`https.conf` in place at start; both include `app.conf`, the site itself. On
the https port a plain http request is redirected to https (nginx's 497), and
`update.sh` follows that redirect. See README.md.

## Open points

1. **Verify the minute-history format on the real device.** The code assumes
   each `EM1Data.GetData` record holds the Wh of that minute (not a cumulative
   total). Check with:
   `curl -s --digest -u admin "http://<shelly-ip>/rpc/EM1Data.GetData?id=0&ts=$(($(date +%s)-600))"`.
   Small values (a few Wh) = correct. Values near the device total (tens of
   thousands) = cumulative: then convert with differences in
   `shelly_client.record_to_minute_row` / `collector.sync_history`. Until then,
   implausible records are skipped with a warning.
2. Charts: the owner has used MUI X Charts before. Current choice is Recharts
   via shadcn `chart` to stay within the shadcn design system and avoid the
   MUI/Emotion dependency. Revisit only if a needed chart type is missing.
3. Possible next features: tariff/cost (deliberately postponed), load
   management using the device's relay when the total nears the supply limit.
