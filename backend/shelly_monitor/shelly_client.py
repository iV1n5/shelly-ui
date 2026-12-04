"""Minimal client for the Shelly Gen2 RPC API over HTTP (digest auth)."""

from __future__ import annotations

import logging
from typing import Any, Iterator

import httpx

log = logging.getLogger(__name__)

# Physical upper bound for one minute of energy on a 50 A clamp at 260 V (~217 Wh).
# Anything above means the record is not per-minute energy and must not be stored.
MAX_PLAUSIBLE_WH_PER_MINUTE = 250.0


class ShellyError(RuntimeError):
    pass


class ShellyClient:
    def __init__(
        self,
        host: str,
        user: str = "admin",
        password: str = "",
        timeout_s: float = 4.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        auth = httpx.DigestAuth(user, password) if password else None
        self._http = httpx.Client(
            base_url=f"http://{host}",
            auth=auth,
            timeout=timeout_s,
            transport=transport,
        )

    def close(self) -> None:
        self._http.close()

    def rpc(self, method: str, **params: Any) -> dict:
        try:
            response = self._http.get(f"/rpc/{method}", params=params)
        except httpx.HTTPError as exc:
            raise ShellyError(f"{method}: {exc.__class__.__name__}: {exc}") from exc
        if response.status_code == 401:
            raise ShellyError(f"{method}: authentication failed (check SHELLY_PASSWORD)")
        if response.status_code != 200:
            raise ShellyError(f"{method}: HTTP {response.status_code}: {response.text[:200]}")
        return response.json()

    def get_status(self) -> dict:
        return self.rpc("Shelly.GetStatus")

    def get_record_blocks(self, channel: int) -> list[dict]:
        return self.rpc("EM1Data.GetRecords", id=channel, ts=0).get("data_blocks", [])

    def iter_minute_records(self, channel: int, start_ts: int, end_ts: int) -> Iterator[dict]:
        """Yield one dict per stored record between start_ts and end_ts.

        The device answers in chunks: when a response is truncated it includes
        next_record_ts, which is where the following request starts.
        """
        cursor = start_ts
        keys: list[str] | None = None
        while cursor <= end_ts:
            payload = self.rpc("EM1Data.GetData", id=channel, ts=cursor, end_ts=end_ts)
            keys = payload.get("keys") or keys
            if not keys:
                raise ShellyError("EM1Data.GetData returned no keys")
            for block in payload.get("data", []):
                block_ts = int(block["ts"])
                period = int(block.get("period", 60))
                for index, values in enumerate(block.get("values", [])):
                    record = dict(zip(keys, values))
                    record["ts"] = block_ts + index * period
                    record["period"] = period
                    yield record
            next_ts = payload.get("next_record_ts")
            if not next_ts or int(next_ts) <= cursor:
                break
            cursor = int(next_ts)


def parse_status(status: dict, channels: list[int], fallback_ts: int) -> list[dict]:
    """Turn a Shelly.GetStatus response into one sample row per channel."""
    ts = int(status.get("sys", {}).get("unixtime") or fallback_ts)
    rows = []
    for channel in channels:
        em = status.get(f"em1:{channel}")
        if em is None:
            continue
        energy = status.get(f"em1data:{channel}", {})
        rows.append(
            {
                "channel": channel,
                "ts": ts,
                "act_power": em.get("act_power"),
                "aprt_power": em.get("aprt_power"),
                "voltage": em.get("voltage"),
                "current": em.get("current"),
                "pf": em.get("pf"),
                "freq": em.get("freq"),
                "total_act_energy": energy.get("total_act_energy"),
            }
        )
    return rows


def record_to_minute_row(record: dict, channel: int, day: str) -> dict | None:
    """Map a raw EM1Data record onto the minutes table, or None if implausible."""
    energy = record.get("total_act_energy")
    if energy is not None and abs(energy) > MAX_PLAUSIBLE_WH_PER_MINUTE * record.get("period", 60) / 60:
        log.warning(
            "Skipping record at %s on channel %s: %.1f Wh is not per-interval energy",
            record.get("ts"), channel, energy,
        )
        return None
    return {
        "channel": channel,
        "ts": record["ts"],
        "local_day": day,
        "energy_wh": energy,
        "ret_energy_wh": record.get("total_act_ret_energy"),
        "max_act_power": record.get("max_act_power"),
        "min_act_power": record.get("min_act_power"),
        "avg_voltage": record.get("avg_voltage"),
        "min_voltage": record.get("min_voltage"),
        "max_voltage": record.get("max_voltage"),
        "avg_current": record.get("avg_current"),
        "min_current": record.get("min_current"),
        "max_current": record.get("max_current"),
    }
