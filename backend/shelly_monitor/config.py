"""Configuration read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo


def _parse_channels(raw: str) -> dict[int, str]:
    """Parse "0:Apartment,1:Car" into {0: "Apartment", 1: "Car"}."""
    channels: dict[int, str] = {}
    for item in raw.split(","):
        item = item.strip()
        if not item:
            continue
        channel_id, _, name = item.partition(":")
        channels[int(channel_id)] = name.strip() or f"Channel {channel_id}"
    return channels


@dataclass(frozen=True)
class Settings:
    shelly_host: str = ""  # required: set SHELLY_HOST in .env
    shelly_user: str = "admin"
    shelly_password: str = ""
    db_path: str = "/data/shelly.db"
    timezone: str = "Europe/Rome"
    channels: dict[int, str] = field(default_factory=lambda: {0: "Apartment", 1: "Car"})
    car_channel: int | None = 1
    # Rated current of the supply. The usable power is this times the measured voltage.
    supply_limit_a: float = 25.0
    # Stands in for the measured voltage while there is no reading.
    nominal_voltage_v: float = 230.0
    poll_interval_s: float = 5.0
    history_sync_interval_s: float = 3600.0
    history_retry_interval_s: float = 300.0
    sample_retention_days: int = 30
    request_timeout_s: float = 4.0
    # Records older than this are ignored (factory test data has 2022 timestamps).
    min_valid_ts: int = 1704067200  # 2024-01-01

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)


def load_settings() -> Settings:
    env = os.environ
    car_raw = env.get("CAR_CHANNEL", "1").strip()
    return Settings(
        shelly_host=env.get("SHELLY_HOST", Settings.shelly_host),
        shelly_user=env.get("SHELLY_USER", Settings.shelly_user),
        shelly_password=env.get("SHELLY_PASSWORD", ""),
        db_path=env.get("DB_PATH", Settings.db_path),
        timezone=env.get("TZ", Settings.timezone),
        channels=_parse_channels(env.get("CHANNELS", "0:Apartment,1:Car")),
        car_channel=int(car_raw) if car_raw else None,
        supply_limit_a=float(env.get("SUPPLY_LIMIT_A", 25)),
        poll_interval_s=float(env.get("POLL_INTERVAL_S", 5)),
        history_sync_interval_s=float(env.get("HISTORY_SYNC_INTERVAL_S", 3600)),
        sample_retention_days=int(env.get("SAMPLE_RETENTION_DAYS", 30)),
    )
