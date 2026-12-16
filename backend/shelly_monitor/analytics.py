"""Queries behind the API: time series at a sensible resolution, energy totals,
charging sessions and minimum power."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

# Spans up to this length are drawn from the 5-second live samples.
LIVE_SAMPLE_MAX_SPAN_S = 6 * 3600
# Aim for roughly this many points per series, whatever the span.
TARGET_POINTS = 1500
BUCKET_SIZES_S = (60, 300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 86400)
# Voltage barely moves: fewer, averaged points with a min-max band read better.
VOLTAGE_TARGET_POINTS = 300
SAMPLE_BUCKET_SIZES_S = (5, 15, 30, 60, 120)

# Watt-hours in one minute -> average watts over that minute.
WH_PER_MINUTE_TO_W = 60.0


def choose_bucket(span_s: int, target: int = TARGET_POINTS, sizes: tuple[int, ...] = BUCKET_SIZES_S) -> int:
    for bucket in sizes:
        if span_s / bucket <= target:
            return bucket
    return sizes[-1]


def _utc_offset_s(ts: int, tz: ZoneInfo) -> int:
    offset = datetime.fromtimestamp(ts, tz).utcoffset()
    return int(offset.total_seconds()) if offset else 0


# ---------------------------------------------------------------- time series

def power_series(conn: sqlite3.Connection, channel: int, start: int, end: int, tz: ZoneInfo) -> dict:
    """Active power for one channel. Points are {ts, avg, max} in watts."""
    span = end - start
    if span <= LIVE_SAMPLE_MAX_SPAN_S:
        samples = conn.execute(
            "SELECT ts, act_power FROM samples WHERE channel = ? AND ts >= ? AND ts < ? ORDER BY ts",
            (channel, start, end),
        ).fetchall()
        minutes = conn.execute(
            "SELECT ts, energy_wh, max_act_power FROM minutes WHERE channel = ? AND ts >= ? AND ts < ?",
            (channel, start - 60, end),
        ).fetchall()
        # Fill the minutes with no live sample (Wi-Fi drops) from the device history.
        covered = {row["ts"] // 60 * 60 for row in samples}
        points = [{"ts": row["ts"], "avg": row["act_power"], "max": row["act_power"]} for row in samples]
        points += [
            {"ts": row["ts"] + 30, "avg": _minute_power(row["energy_wh"]), "max": row["max_act_power"]}
            for row in minutes
            if row["ts"] not in covered and start <= row["ts"] + 30 < end
        ]
        points.sort(key=lambda point: point["ts"])
        return {"resolution_s": 5, "points": points}

    bucket = choose_bucket(span)
    offset = _utc_offset_s(start, tz)
    rows = conn.execute(
        """
        SELECT ((ts + :offset) / :bucket) * :bucket - :offset AS bucket_ts,
               AVG(energy_wh) * :factor AS avg_power,
               MAX(max_act_power) AS max_power
        FROM minutes
        WHERE channel = :channel AND ts >= :start AND ts < :end
        GROUP BY bucket_ts ORDER BY bucket_ts
        """,
        {"offset": offset, "bucket": bucket, "factor": WH_PER_MINUTE_TO_W,
         "channel": channel, "start": start, "end": end},
    ).fetchall()
    points = [
        {"ts": row["bucket_ts"] + bucket // 2, "avg": _round(row["avg_power"]), "max": _round(row["max_power"])}
        for row in rows
    ]
    return {"resolution_s": bucket, "points": points}


def voltage_series(conn: sqlite3.Connection, channel: int, start: int, end: int, tz: ZoneInfo) -> dict:
    """Mains voltage. Points are {ts, avg, min, max} in volts, about VOLTAGE_TARGET_POINTS of them."""
    span = end - start
    offset = _utc_offset_s(start, tz)
    if span <= LIVE_SAMPLE_MAX_SPAN_S:
        bucket = choose_bucket(span, VOLTAGE_TARGET_POINTS, SAMPLE_BUCKET_SIZES_S)
        query = """
            SELECT ((ts + :offset) / :bucket) * :bucket - :offset AS bucket_ts,
                   AVG(voltage) AS avg_v, MIN(voltage) AS min_v, MAX(voltage) AS max_v
            FROM samples
            WHERE channel = :channel AND ts >= :start AND ts < :end AND voltage > 0
            GROUP BY bucket_ts ORDER BY bucket_ts
        """
    else:
        bucket = choose_bucket(span, VOLTAGE_TARGET_POINTS)
        query = """
            SELECT ((ts + :offset) / :bucket) * :bucket - :offset AS bucket_ts,
                   AVG(avg_voltage) AS avg_v, MIN(min_voltage) AS min_v, MAX(max_voltage) AS max_v
            FROM minutes
            WHERE channel = :channel AND ts >= :start AND ts < :end AND avg_voltage > 0
            GROUP BY bucket_ts ORDER BY bucket_ts
        """
    rows = conn.execute(
        query, {"offset": offset, "bucket": bucket, "channel": channel, "start": start, "end": end}
    ).fetchall()
    points = [
        {"ts": r["bucket_ts"] + bucket // 2, "avg": _round(r["avg_v"], 1),
         "min": _round(r["min_v"], 1), "max": _round(r["max_v"], 1)}
        for r in rows
    ]
    return {"resolution_s": bucket, "points": points}


# ---------------------------------------------------------------- energy

def energy_by_period(
    conn: sqlite3.Connection, channels: list[int], period: str, first_day: str, last_day: str
) -> list[dict]:
    """kWh per day ("YYYY-MM-DD") or per month ("YYYY-MM"), split by channel."""
    placeholders = ", ".join("?" for _ in channels)
    # Naming the channels and summing by day, also for months, follows the
    # (channel, local_day) index: no scan of the whole history, no sorting.
    rows = conn.execute(
        f"""
        SELECT channel, local_day, SUM(energy_wh) AS wh
        FROM minutes
        WHERE channel IN ({placeholders}) AND local_day >= ? AND local_day <= ?
        GROUP BY channel, local_day
        """,
        (*channels, first_day, last_day),
    ).fetchall()
    by_period: dict[str, dict[str, float]] = {}
    for row in rows:
        wh = by_period.setdefault(row["local_day"] if period == "day" else row["local_day"][:7], {})
        channel = str(row["channel"])
        wh[channel] = wh.get(channel, 0.0) + (row["wh"] or 0)
    return [
        {"period": key, "kwh": {channel: round(value / 1000, 3) for channel, value in by_period[key].items()}}
        for key in sorted(by_period)
    ]


def local_hour_start(ts: int, tz: ZoneInfo) -> int:
    return ts - (ts + _utc_offset_s(ts, tz)) % 3600


def hour_label(ts: int, tz: ZoneInfo) -> str:
    return datetime.fromtimestamp(ts, tz).strftime("%Y-%m-%dT%H:00")


def energy_by_hour(
    conn: sqlite3.Connection, channels: list[int], start: int, end: int, tz: ZoneInfo
) -> list[dict]:
    """kWh per local hour ("YYYY-MM-DDTHH:00") in [start, end), split by channel.

    `start` and `end` must fall on hour boundaries. Every hour gets a row, empty if
    there is no data. The minute history lags up to an hour behind (it is downloaded
    hourly), so the time after a channel's last minute record comes from the device's
    cumulative counter in the live samples.
    """
    wh: dict[int, dict[str, float]] = {hour: {} for hour in range(start, end, 3600)}

    def add(ts: int, channel: int, value: float) -> None:
        hour = wh[local_hour_start(ts, tz)]
        hour[str(channel)] = hour.get(str(channel), 0.0) + value

    for channel in channels:
        covered_until = start
        for row in conn.execute(
            "SELECT ts, energy_wh FROM minutes WHERE channel = ? AND ts >= ? AND ts < ? "
            "AND energy_wh IS NOT NULL ORDER BY ts",
            (channel, start, end),
        ):
            add(row["ts"], channel, row["energy_wh"])
            covered_until = row["ts"] + 60
        previous = None
        for row in conn.execute(
            "SELECT ts, total_act_energy FROM samples WHERE channel = ? AND ts >= ? AND ts < ? "
            "AND total_act_energy IS NOT NULL ORDER BY ts",
            (channel, covered_until, end),
        ):
            counter = row["total_act_energy"]
            if previous is not None and counter >= previous:  # a drop is a counter reset
                add(row["ts"], channel, counter - previous)
            previous = counter

    return [
        {"period": hour_label(hour, tz), "kwh": {ch: round(value / 1000, 3) for ch, value in values.items()}}
        for hour, values in wh.items()
    ]


def energy_today_wh(conn: sqlite3.Connection, channel: int, now: int, tz: ZoneInfo) -> float:
    """Energy since local midnight.

    The minute history lags up to an hour behind (it is downloaded hourly), so the
    recent part comes from the device's cumulative counter in the live samples:
    minutes before the first live sample of today + counter delta since then.
    """
    midnight = int(datetime.fromtimestamp(now, tz).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    first = conn.execute(
        "SELECT ts, total_act_energy FROM samples WHERE channel = ? AND ts >= ? "
        "AND total_act_energy IS NOT NULL ORDER BY ts LIMIT 1",
        (channel, midnight),
    ).fetchone()
    last = conn.execute(
        "SELECT ts, total_act_energy FROM samples WHERE channel = ? AND ts >= ? "
        "AND total_act_energy IS NOT NULL ORDER BY ts DESC LIMIT 1",
        (channel, midnight),
    ).fetchone()
    minutes_sum = lambda until: conn.execute(  # noqa: E731
        "SELECT COALESCE(SUM(energy_wh), 0) AS wh FROM minutes WHERE channel = ? AND ts >= ? AND ts < ?",
        (channel, midnight, until),
    ).fetchone()["wh"]

    if first is None or last is None:
        return float(minutes_sum(now + 1))
    counter_delta = last["total_act_energy"] - first["total_act_energy"]
    if counter_delta < 0:  # counter reset on the device
        return float(minutes_sum(now + 1))
    return float(minutes_sum(first["ts"] // 60 * 60) + counter_delta)


# ---------------------------------------------------------------- charging sessions

@dataclass
class SessionRules:
    threshold_w: float = 300.0     # above this the car is charging
    max_gap_s: int = 15 * 60       # pauses shorter than this stay in the same session
    min_duration_s: int = 5 * 60   # ignore blips shorter than this


def charging_sessions(
    conn: sqlite3.Connection, channel: int, start: int, end: int, rules: SessionRules | None = None
) -> list[dict]:
    rules = rules or SessionRules()
    rows = conn.execute(
        "SELECT ts, energy_wh, max_act_power FROM minutes "
        "WHERE channel = ? AND ts >= ? AND ts < ? AND energy_wh * ? > ? ORDER BY ts",
        (channel, start, end, WH_PER_MINUTE_TO_W, rules.threshold_w),
    ).fetchall()
    sessions: list[dict] = []
    current: dict | None = None
    for row in rows:
        if current is not None and row["ts"] - current["last_minute"] <= rules.max_gap_s:
            current["last_minute"] = row["ts"]
            current["energy_wh"] += row["energy_wh"]
            current["max_power_w"] = max(current["max_power_w"], row["max_act_power"] or 0)
            continue
        if current is not None:
            sessions.append(current)
        current = {
            "start": row["ts"], "last_minute": row["ts"],
            "energy_wh": row["energy_wh"], "max_power_w": row["max_act_power"] or 0,
        }
    if current is not None:
        sessions.append(current)

    result = []
    for session in sessions:
        session_end = session["last_minute"] + 60
        duration = session_end - session["start"]
        if duration < rules.min_duration_s:
            continue
        result.append({
            "start": session["start"],
            "end": session_end,
            "duration_s": duration,
            "energy_kwh": round(session["energy_wh"] / 1000, 2),
            "avg_power_w": round(session["energy_wh"] * 3600 / duration),
            "max_power_w": round(session["max_power_w"]),
        })
    result.reverse()  # newest first
    return result


# ---------------------------------------------------------------- minimum power

def minimum_power(
    conn: sqlite3.Connection, channels: list[int], now: int, tz: ZoneInfo, days: int = 7, history_days: int = 30
) -> dict:
    """The floor of the house's consumption: the lowest total power seen.

    Uses each record's min_act_power (the device's own minimum within that
    minute), summed over all channels for the same minute. Returns the lowest
    value in the last `days`, plus the daily minimum for the last `history_days`,
    from local midnight: part of a day, say its evening, would miss the night's low.
    """
    oldest = datetime.fromtimestamp(now, tz) - timedelta(days=history_days)
    daily_start = int(oldest.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    placeholders = ", ".join("?" for _ in channels)
    per_minute = f"""
        SELECT ts, local_day, SUM(COALESCE(min_act_power, energy_wh * {WH_PER_MINUTE_TO_W})) AS watts
        FROM minutes
        WHERE ts >= ? AND channel IN ({placeholders})
        GROUP BY ts, local_day
        HAVING COUNT(*) = ?
    """
    lowest = conn.execute(
        f"SELECT ts, watts FROM ({per_minute}) ORDER BY watts ASC, ts DESC LIMIT 1",
        (now - days * 86400, *channels, len(channels)),
    ).fetchone()
    daily = conn.execute(
        f"SELECT local_day, MIN(watts) AS watts FROM ({per_minute}) GROUP BY local_day ORDER BY local_day",
        (daily_start, *channels, len(channels)),
    ).fetchall()

    watts = max(0.0, lowest["watts"]) if lowest else None
    return {
        "days": days,
        "watts": _round(watts, 1),
        "ts": lowest["ts"] if lowest else None,
        # Energy used in a year by a load that never switches off.
        "yearly_kwh": round(watts * 8760 / 1000) if watts is not None else None,
        "daily": [{"day": r["local_day"], "watts": _round(max(0.0, r["watts"]), 1)} for r in daily],
    }


def _minute_power(energy_wh: float | None) -> float | None:
    return None if energy_wh is None else round(energy_wh * WH_PER_MINUTE_TO_W, 1)


def _round(value: float | None, digits: int = 0) -> float | None:
    return None if value is None else round(value, digits)


def day_range(first_day: str, last_day: str) -> list[str]:
    start = datetime.strptime(first_day, "%Y-%m-%d")
    end = datetime.strptime(last_day, "%Y-%m-%d")
    return [(start + timedelta(days=i)).strftime("%Y-%m-%d") for i in range((end - start).days + 1)]
