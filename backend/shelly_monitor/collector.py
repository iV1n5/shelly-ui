"""Collector: polls the Shelly for live readings and downloads its minute history.

Run with:  python -m shelly_monitor.collector
"""

from __future__ import annotations

import logging
import signal
import sqlite3
import time
from dataclasses import dataclass

from . import db
from .config import Settings, load_settings
from .shelly_client import (
    ShellyAuthError,
    ShellyClient,
    ShellyError,
    ShellyRateLimitError,
    parse_status,
    record_to_minute_row,
)

log = logging.getLogger("collector")

# When resuming the history sync, re-read a few minutes to cover a record that
# was still being written during the previous sync.
HISTORY_OVERLAP_S = 300
# Do not ask for the minute that is still in progress.
HISTORY_SAFETY_MARGIN_S = 90

# After a 401 or 429 every request is paused: retrying a wrong password every
# few seconds only keeps the device's lockout going. The pause starts here and
# doubles on each consecutive failure, up to the maximum.
BACKOFF_INITIAL_S = 60.0
BACKOFF_MAX_S = 15 * 60.0


def _history_key(channel: int) -> str:
    return f"history_synced_until:{channel}"


@dataclass
class SyncResult:
    channel: int
    stored: int
    synced_until: int | None


def history_start_ts(client: ShellyClient, conn: sqlite3.Connection, channel: int, settings: Settings) -> int | None:
    """Where the next history download for a channel should start."""
    synced_until = db.get_state(conn, _history_key(channel))
    if synced_until is not None:
        return max(settings.min_valid_ts, int(synced_until) - HISTORY_OVERLAP_S)
    # First run: start at the oldest block with a sane timestamp.
    valid_blocks = [
        int(block["ts"]) for block in client.get_record_blocks(channel)
        if int(block["ts"]) >= settings.min_valid_ts
    ]
    return min(valid_blocks) if valid_blocks else None


def sync_history(client: ShellyClient, conn: sqlite3.Connection, settings: Settings, now: int) -> list[SyncResult]:
    results = []
    end_ts = now - HISTORY_SAFETY_MARGIN_S
    for channel in settings.channels:
        start_ts = history_start_ts(client, conn, channel, settings)
        if start_ts is None or start_ts > end_ts:
            results.append(SyncResult(channel, 0, None))
            continue
        batch: list[dict] = []
        stored = 0
        last_ts: int | None = None
        for record in client.iter_minute_records(channel, start_ts, end_ts):
            if record["ts"] < settings.min_valid_ts or record["ts"] > end_ts:
                continue
            row = record_to_minute_row(record, channel, db.local_day(record["ts"], settings.tz))
            if row is None:
                continue
            batch.append(row)
            last_ts = record["ts"] if last_ts is None else max(last_ts, record["ts"])
            if len(batch) >= 1000:
                stored += db.insert_minutes(conn, batch)
                batch.clear()
        if batch:
            stored += db.insert_minutes(conn, batch)
        if last_ts is not None:
            db.set_state(conn, **{_history_key(channel): last_ts})
        results.append(SyncResult(channel, stored, last_ts))
    return results


class Collector:
    def __init__(self, settings: Settings, client: ShellyClient, conn: sqlite3.Connection) -> None:
        self.settings = settings
        self.client = client
        self.conn = conn
        self.device_online: bool | None = None
        self.next_history_sync = 0.0
        self.next_purge = 0.0
        self.paused_until = 0.0
        self.backoff_s = BACKOFF_INITIAL_S
        self._stopping = False

    def stop(self, *_args: object) -> None:
        self._stopping = True

    def _set_online(self, online: bool, error: str | None = None) -> None:
        """Log only transitions, so a flaky Wi-Fi does not flood the log."""
        if online != self.device_online:
            if online:
                log.info("Shelly reachable")
            else:
                log.warning("Shelly unreachable: %s", error)
        self.device_online = online

    @property
    def paused(self) -> bool:
        return time.monotonic() < self.paused_until

    def _pause(self, exc: ShellyAuthError | ShellyRateLimitError) -> None:
        """Stop all requests for a while after a 401 or 429."""
        delay = self.backoff_s
        if isinstance(exc, ShellyRateLimitError) and exc.retry_after_s:
            delay = max(delay, exc.retry_after_s)
        self.paused_until = time.monotonic() + delay
        self.backoff_s = min(self.backoff_s * 2, BACKOFF_MAX_S)
        if isinstance(exc, ShellyAuthError):
            log.error(
                "Shelly refused the password (HTTP 401): check SHELLY_PASSWORD in .env "
                "(put it in single quotes if it contains $). Next attempt in %d s", delay,
            )
        else:
            log.warning("Shelly is rate limiting requests (HTTP 429). Next attempt in %d s", delay)
        db.set_state(self.conn, last_error=str(exc), last_error_ts=int(time.time()))
        self.device_online = False

    def _record_failure(self, exc: ShellyError) -> None:
        if isinstance(exc, (ShellyAuthError, ShellyRateLimitError)):
            self._pause(exc)
            return
        # Network errors (timeouts, Wi-Fi drops): keep polling at the normal pace.
        self._set_online(False, str(exc))
        db.set_state(self.conn, last_error=str(exc), last_error_ts=int(time.time()))

    def poll_once(self) -> None:
        if self.paused:
            return
        now = int(time.time())
        try:
            status = self.client.get_status()
        except ShellyError as exc:
            self._record_failure(exc)
            return
        rows = parse_status(status, list(self.settings.channels), fallback_ts=now)
        db.insert_samples(self.conn, rows)
        db.set_state(self.conn, last_ok_ts=now)
        self.backoff_s = BACKOFF_INITIAL_S
        self._set_online(True)

    def maybe_sync_history(self) -> None:
        if self.paused or time.monotonic() < self.next_history_sync:
            return
        try:
            results = sync_history(self.client, self.conn, self.settings, int(time.time()))
        except (ShellyAuthError, ShellyRateLimitError) as exc:
            self._pause(exc)
            return
        except ShellyError as exc:
            log.warning("History sync failed, retrying later: %s", exc)
            self.next_history_sync = time.monotonic() + self.settings.history_retry_interval_s
            return
        for result in results:
            log.info("History channel %s: %d minute records stored", result.channel, result.stored)
        db.set_state(self.conn, last_history_sync_ts=int(time.time()))
        self.next_history_sync = time.monotonic() + self.settings.history_sync_interval_s

    def maybe_purge(self) -> None:
        if time.monotonic() < self.next_purge:
            return
        cutoff = int(time.time()) - self.settings.sample_retention_days * 86400
        removed = db.purge_samples(self.conn, cutoff)
        if removed:
            log.info("Purged %d old live samples", removed)
        self.next_purge = time.monotonic() + 86400

    def run(self) -> None:
        log.info(
            "Collector started: host=%s channels=%s poll=%ss",
            self.settings.shelly_host, self.settings.channels, self.settings.poll_interval_s,
        )
        while not self._stopping:
            started = time.monotonic()
            self.poll_once()
            self.maybe_sync_history()
            self.maybe_purge()
            elapsed = time.monotonic() - started
            # Sleep in small steps so SIGTERM stops the container quickly.
            remaining = max(0.0, self.settings.poll_interval_s - elapsed)
            while remaining > 0 and not self._stopping:
                time.sleep(min(remaining, 0.5))
                remaining -= 0.5
        log.info("Collector stopped")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = load_settings()
    if not settings.shelly_host:
        raise SystemExit("SHELLY_HOST is not set: add it to .env (see .env.example)")
    if not settings.shelly_password:
        log.warning("SHELLY_PASSWORD is empty: requests will be sent without authentication")
    client = ShellyClient(
        settings.shelly_host, settings.shelly_user, settings.shelly_password, settings.request_timeout_s
    )
    conn = db.connect(settings.db_path)
    collector = Collector(settings, client, conn)
    signal.signal(signal.SIGTERM, collector.stop)
    signal.signal(signal.SIGINT, collector.stop)
    try:
        collector.run()
    finally:
        client.close()
        conn.close()


if __name__ == "__main__":
    main()
