import importlib

from fastapi.testclient import TestClient

from dev.fake_shelly import FakeShelly
from shelly_monitor import db
from shelly_monitor.collector import sync_history
from shelly_monitor.config import Settings
from shelly_monitor.shelly_client import ShellyClient, parse_status


def test_endpoints(tmp_path, monkeypatch):
    db_path = str(tmp_path / "api.db")
    monkeypatch.setenv("DB_PATH", db_path)
    import time
    now = int(time.time())
    fake = FakeShelly(days=8, now=now)
    conn = db.connect(db_path)
    client = ShellyClient("fake", transport=fake.transport())
    sync_history(client, conn, Settings(db_path=db_path), now)
    db.insert_samples(conn, parse_status(fake.get_status(), [0, 1], now))
    db.set_state(conn, last_ok_ts=now)

    from shelly_monitor import api
    importlib.reload(api)
    http = TestClient(api.app)

    live = http.get("/api/live").json()
    assert live["online"] is True
    assert len(live["channels"]) == 2
    assert live["channels"][0]["today_kwh"] >= 0
    assert live["voltage"] == live["channels"][0]["reading"]["voltage"] > 0
    assert live["supply_limit_w"] == round(25 * live["voltage"])

    power = http.get("/api/power", params={"from": now - 86400, "to": now}).json()
    assert power["resolution_s"] == 60
    assert set(power["series"]) == {"0", "1"}
    assert power["limit"] and all(5000 < p["w"] < 6500 for p in power["limit"])

    energy = http.get("/api/energy", params={"period": "day"}).json()
    assert energy["rows"] and "0" in energy["rows"][-1]["kwh"]
    hourly = http.get("/api/energy", params={"period": "hour"}).json()
    assert len(hourly["rows"]) == 24
    assert hourly["to"] == api.analytics.hour_label(now, api.settings.tz)
    assert sum(r["kwh"].get("0", 0) for r in hourly["rows"]) > 0

    voltage = http.get("/api/voltage", params={"from": now - 86400, "to": now}).json()
    assert voltage["resolution_s"] == 300 and voltage["points"][-1]["min"] <= voltage["points"][-1]["max"]
    recent = http.get("/api/voltage", params={"from": now - 3600, "to": now + 1}).json()
    assert recent["resolution_s"] == 15 and recent["points"][-1]["avg"] == live["voltage"]
    assert "sessions" in http.get("/api/sessions").json()
    minimum = http.get("/api/minimum").json()
    assert minimum["watts"] is not None and minimum["daily"]
    assert http.get("/api/power", params={"from": now, "to": now - 10}).status_code == 400
