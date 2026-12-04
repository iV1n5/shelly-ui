"""A fake Shelly Pro EM for development and tests.

It answers the few RPC calls the collector uses, with a made-up but plausible
household profile (apartment + evening EV charging). Run it as a server:

    python -m dev.fake_shelly --port 8099 --days 10

then point the collector at it with SHELLY_HOST=127.0.0.1:8099.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import httpx

KEYS = [
    "total_act_energy", "total_act_ret_energy", "lag_react_energy", "lead_react_energy",
    "max_act_power", "min_act_power", "max_aprt_power", "min_aprt_power",
    "max_voltage", "min_voltage", "avg_voltage", "max_current", "min_current", "avg_current",
]
FACTORY_TEST_TS = 1654481820  # 2022, like the real device
CHUNK_RECORDS = 300


def apartment_power(ts: int) -> float:
    hour = (ts % 86400) / 3600 + 1  # rough local time (UTC+1)
    rng = random.Random(ts // 60)
    power = 140 + 20 * math.sin(ts / 900)
    if 7 <= hour % 24 < 8 or 19 <= hour % 24 < 21:
        power += 900 + rng.random() * 800   # cooking
    if rng.random() < 0.02:
        power += 1800                       # kettle / oven spikes
    return power


def car_power(ts: int) -> float:
    day = ts // 86400
    if day % 3 != 0:
        return 0.0
    hour = (ts % 86400) / 3600 + 1
    return 2300.0 if 22 <= hour % 24 or hour % 24 < 1.5 else 0.0


def voltage(ts: int) -> float:
    return 232 + 5 * math.sin(ts / 7000) + random.Random(ts).uniform(-1, 1)


class FakeShelly:
    def __init__(self, days: int = 10, now: int | None = None) -> None:
        self.start_ts = ((now or int(time.time())) - days * 86400) // 60 * 60
        self.fixed_now = now

    def now(self) -> int:
        return self.fixed_now or int(time.time())

    def channel_power(self, channel: int, ts: int) -> float:
        return apartment_power(ts) if channel == 0 else car_power(ts)

    def counter_wh(self, channel: int, ts: int) -> float:
        # Integrate minute by minute so the counter matches the history exactly.
        total = 0.0
        for minute_ts in range(self.start_ts, ts // 60 * 60, 60):
            total += self.channel_power(channel, minute_ts) / 60
        return round(total, 2)

    # --- RPC handlers

    def get_status(self) -> dict:
        now = self.now()
        status: dict = {"sys": {"unixtime": now}}
        for channel in (0, 1):
            power = self.channel_power(channel, now)
            volts = voltage(now)
            status[f"em1:{channel}"] = {
                "id": channel, "voltage": round(volts, 1),
                "current": round(power / volts, 3), "act_power": round(power, 1),
                "aprt_power": round(power / 0.9 + 5, 1), "pf": 0.9 if power else 0.0,
                "freq": 50.0, "calibration": "factory",
            }
            status[f"em1data:{channel}"] = {
                "id": channel, "total_act_energy": self.counter_wh(channel, now), "total_act_ret_energy": 0.0,
            }
        return status

    def get_records(self, channel: int) -> dict:
        records = (self.now() - self.start_ts) // 60
        return {"data_blocks": [
            {"ts": FACTORY_TEST_TS, "period": 60, "records": 26},
            {"ts": self.start_ts, "period": 60, "records": records},
        ]}

    def get_data(self, channel: int, ts: int, end_ts: int) -> dict:
        first = max(self.start_ts, (ts + 59) // 60 * 60)
        last = min(end_ts, self.now() - 60) // 60 * 60
        values = []
        minute = first
        while minute <= last and len(values) < CHUNK_RECORDS:
            power = self.channel_power(channel, minute)
            volts = voltage(minute)
            values.append([
                round(power / 60, 3), 0, 0, 0, round(power * 1.1, 1), round(power * 0.9, 1),
                round(power * 1.2, 1), round(power, 1), round(volts + 2, 1), round(volts - 2, 1),
                round(volts, 1), round(power * 1.1 / volts, 3), round(power * 0.9 / volts, 3),
                round(power / volts, 3),
            ])
            minute += 60
        payload: dict = {"keys": KEYS, "data": [{"ts": first, "period": 60, "values": values}] if values else []}
        if minute <= last:
            payload["next_record_ts"] = minute
        return payload

    def handle(self, method: str, params: dict[str, str]) -> tuple[int, dict]:
        channel = int(params.get("id", 0))
        if method == "Shelly.GetStatus":
            return 200, self.get_status()
        if method == "EM1Data.GetRecords":
            return 200, self.get_records(channel)
        if method == "EM1Data.GetData":
            return 200, self.get_data(channel, int(params.get("ts", 0)), int(params.get("end_ts", self.now())))
        return 404, {"code": 404, "message": f"No handler for {method}"}

    # --- adapters

    def transport(self) -> httpx.MockTransport:
        def handler(request: httpx.Request) -> httpx.Response:
            method = request.url.path.removeprefix("/rpc/")
            status, body = self.handle(method, dict(request.url.params))
            return httpx.Response(status, json=body)
        return httpx.MockTransport(handler)


def serve(port: int, days: int) -> None:
    fake = FakeShelly(days=days)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802
            url = urlparse(self.path)
            params = {k: v[0] for k, v in parse_qs(url.query).items()}
            status, body = fake.handle(url.path.removeprefix("/rpc/"), params)
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_args: object) -> None:
            pass

    print(f"Fake Shelly on http://127.0.0.1:{port} with {days} days of history")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument("--days", type=int, default=10)
    args = parser.parse_args()
    serve(args.port, args.days)
