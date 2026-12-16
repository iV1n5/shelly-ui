"""HTTP API for the dashboard.

Run with:  uvicorn shelly_monitor.api:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import sqlite3
import time
from datetime import datetime, timedelta
from typing import Iterator, Literal

from fastapi import Depends, FastAPI, HTTPException, Query

from . import analytics, db
from .config import load_settings

settings = load_settings()
app = FastAPI(title="Shelly energy monitor", docs_url="/api/docs", openapi_url="/api/openapi.json")

# Create the schema once, so the API also works before the collector's first write.
db.connect(settings.db_path).close()

# A live reading older than this means the device (or the collector) is offline.
ONLINE_MAX_AGE_S = 30


def get_conn() -> Iterator[sqlite3.Connection]:
    conn = db.connect(settings.db_path, read_only=True)
    try:
        yield conn
    finally:
        conn.close()


def _time_range(start: int | None, end: int | None, default_span_s: int = 86400) -> tuple[int, int]:
    end = end or int(time.time())
    start = start or end - default_span_s
    if start >= end:
        raise HTTPException(400, "'from' must be before 'to'")
    if end - start > 5 * 366 * 86400:
        raise HTTPException(400, "range too long")
    return start, end


def _check_channel(channel: int) -> None:
    if channel not in settings.channels:
        raise HTTPException(404, f"unknown channel {channel}")


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/config")
def config() -> dict:
    return {
        "channels": [{"id": cid, "name": name} for cid, name in settings.channels.items()],
        "car_channel": settings.car_channel,
        "timezone": settings.timezone,
        "poll_interval_s": settings.poll_interval_s,
        "supply_limit_a": settings.supply_limit_a,
        "nominal_voltage_v": settings.nominal_voltage_v,
    }


@app.get("/api/live")
def live(conn: sqlite3.Connection = Depends(get_conn)) -> dict:
    now = int(time.time())
    channels = []
    for channel_id, name in settings.channels.items():
        row = conn.execute(
            "SELECT * FROM samples WHERE channel = ? ORDER BY ts DESC LIMIT 1", (channel_id,)
        ).fetchone()
        channels.append({
            "id": channel_id,
            "name": name,
            "reading": dict(row) if row else None,
            "today_kwh": round(analytics.energy_today_wh(conn, channel_id, now, settings.tz) / 1000, 3),
        })
    state = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM state")}
    last_ok = int(state["last_ok_ts"]) if state.get("last_ok_ts") else None
    # Both clamps sit on the same phase: the first voltage reading stands for both.
    voltage = next((c["reading"]["voltage"] for c in channels if c["reading"] and c["reading"]["voltage"]), None)
    return {
        "now": now,
        "online": last_ok is not None and now - last_ok <= ONLINE_MAX_AGE_S,
        "last_ok_ts": last_ok,
        "last_error": state.get("last_error"),
        "last_error_ts": int(state["last_error_ts"]) if state.get("last_error_ts") else None,
        "last_history_sync_ts": int(state["last_history_sync_ts"]) if state.get("last_history_sync_ts") else None,
        "total_power_w": sum((c["reading"] or {}).get("act_power") or 0 for c in channels),
        "voltage": voltage,
        # The supply's rated current at the voltage measured now.
        "supply_limit_w": round(settings.supply_limit_a * (voltage or settings.nominal_voltage_v)),
        "channels": channels,
    }


def _voltage_channel() -> int:
    # Both clamps sit on the same phase, so the first channel's voltage is enough.
    return next(iter(settings.channels))


@app.get("/api/power")
def power(
    start: int | None = Query(None, alias="from"),
    end: int | None = Query(None, alias="to"),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    start, end = _time_range(start, end)
    series = {str(cid): analytics.power_series(conn, cid, start, end, settings.tz) for cid in settings.channels}
    resolution = max((s["resolution_s"] for s in series.values()), default=5)
    # The supply limit over time: the rated current at the (averaged) voltage of the moment.
    voltage = analytics.voltage_series(conn, _voltage_channel(), start, end, settings.tz)["points"]
    limit = [{"ts": p["ts"], "w": round(settings.supply_limit_a * p["avg"])} for p in voltage if p["avg"]]
    return {"from": start, "to": end, "resolution_s": resolution,
            "series": {cid: s["points"] for cid, s in series.items()}, "limit": limit}


@app.get("/api/voltage")
def voltage(
    start: int | None = Query(None, alias="from"),
    end: int | None = Query(None, alias="to"),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    start, end = _time_range(start, end)
    result = analytics.voltage_series(conn, _voltage_channel(), start, end, settings.tz)
    return {"from": start, "to": end, **result}


@app.get("/api/energy")
def energy(
    period: Literal["hour", "day", "month"] = "day",
    first_day: str | None = Query(None, alias="from", pattern=r"^\d{4}-\d{2}-\d{2}$"),
    last_day: str | None = Query(None, alias="to", pattern=r"^\d{4}-\d{2}-\d{2}$"),
    hours: int = Query(24, ge=1, le=31 * 24, description="period=hour: the last N hours, the current one included"),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    if period == "hour":
        end = analytics.local_hour_start(int(time.time()), settings.tz) + 3600
        start = end - hours * 3600
        rows = analytics.energy_by_hour(conn, list(settings.channels), start, end, settings.tz)
        return {"period": period, "from": rows[0]["period"], "to": rows[-1]["period"], "rows": rows}
    today = datetime.now(settings.tz).date()
    last_day = last_day or today.isoformat()
    default_days = 30 if period == "day" else 365
    first_day = first_day or (today - timedelta(days=default_days - 1)).isoformat()
    rows = analytics.energy_by_period(conn, list(settings.channels), period, first_day, last_day)
    return {"period": period, "from": first_day, "to": last_day, "rows": rows}


@app.get("/api/sessions")
def sessions(
    days: int = Query(90, ge=1, le=3660),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    if settings.car_channel is None:
        return {"sessions": []}
    _check_channel(settings.car_channel)
    now = int(time.time())
    found = analytics.charging_sessions(conn, settings.car_channel, now - days * 86400, now)
    latest = conn.execute(
        "SELECT act_power, ts FROM samples WHERE channel = ? ORDER BY ts DESC LIMIT 1",
        (settings.car_channel,),
    ).fetchone()
    charging_now = bool(
        latest and now - latest["ts"] <= ONLINE_MAX_AGE_S
        and (latest["act_power"] or 0) > analytics.SessionRules().threshold_w
    )
    return {"charging_now": charging_now, "sessions": found}


@app.get("/api/minimum")
def minimum(
    days: int = Query(7, ge=1, le=365),
    history_days: int = Query(30, ge=1, le=365),
    conn: sqlite3.Connection = Depends(get_conn),
) -> dict:
    """Lowest total power seen in the last `days` (the always-on floor)."""
    return analytics.minimum_power(
        conn, list(settings.channels), int(time.time()), settings.tz, days, history_days
    )
