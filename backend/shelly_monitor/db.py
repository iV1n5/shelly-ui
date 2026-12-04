"""SQLite storage.

Tables:
- samples: live readings every few seconds (kept for a limited number of days)
- minutes: one-minute records downloaded from the device history (kept forever)
- state:   small key/value store for collector bookkeeping
"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterable, Iterator
from zoneinfo import ZoneInfo

SCHEMA = """
CREATE TABLE IF NOT EXISTS samples (
    channel INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    act_power REAL,
    aprt_power REAL,
    voltage REAL,
    current REAL,
    pf REAL,
    freq REAL,
    total_act_energy REAL,
    PRIMARY KEY (channel, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS minutes (
    channel INTEGER NOT NULL,
    ts INTEGER NOT NULL,
    local_day TEXT NOT NULL,
    energy_wh REAL,
    ret_energy_wh REAL,
    max_act_power REAL,
    min_act_power REAL,
    avg_voltage REAL,
    min_voltage REAL,
    max_voltage REAL,
    avg_current REAL,
    min_current REAL,
    max_current REAL,
    PRIMARY KEY (channel, ts)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS minutes_by_day ON minutes (channel, local_day);

CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY,
    value TEXT
);
"""

SAMPLE_COLUMNS = (
    "channel", "ts", "act_power", "aprt_power", "voltage",
    "current", "pf", "freq", "total_act_energy",
)

MINUTE_COLUMNS = (
    "channel", "ts", "local_day", "energy_wh", "ret_energy_wh",
    "max_act_power", "min_act_power", "avg_voltage", "min_voltage", "max_voltage",
    "avg_current", "min_current", "max_current",
)


def connect(db_path: str, read_only: bool = False) -> sqlite3.Connection:
    if not read_only:
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=10, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 10000")
    if not read_only:
        # WAL lets the API read while the collector writes.
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        conn.executescript(SCHEMA)
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def local_day(ts: int, tz: ZoneInfo) -> str:
    return datetime.fromtimestamp(ts, tz).strftime("%Y-%m-%d")


def insert_samples(conn: sqlite3.Connection, rows: Iterable[dict]) -> int:
    placeholders = ", ".join("?" for _ in SAMPLE_COLUMNS)
    values = [tuple(row.get(col) for col in SAMPLE_COLUMNS) for row in rows]
    with transaction(conn):
        conn.executemany(
            f"INSERT OR REPLACE INTO samples ({', '.join(SAMPLE_COLUMNS)}) VALUES ({placeholders})",
            values,
        )
    return len(values)


def insert_minutes(conn: sqlite3.Connection, rows: Iterable[dict]) -> int:
    placeholders = ", ".join("?" for _ in MINUTE_COLUMNS)
    values = [tuple(row.get(col) for col in MINUTE_COLUMNS) for row in rows]
    with transaction(conn):
        conn.executemany(
            f"INSERT OR REPLACE INTO minutes ({', '.join(MINUTE_COLUMNS)}) VALUES ({placeholders})",
            values,
        )
    return len(values)


def purge_samples(conn: sqlite3.Connection, older_than_ts: int) -> int:
    with transaction(conn):
        cursor = conn.execute("DELETE FROM samples WHERE ts < ?", (older_than_ts,))
    return cursor.rowcount


def get_state(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM state WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None


def set_state(conn: sqlite3.Connection, **items: object) -> None:
    with transaction(conn):
        conn.executemany(
            "INSERT OR REPLACE INTO state (key, value) VALUES (?, ?)",
            [(key, None if value is None else str(value)) for key, value in items.items()],
        )
