import time

from dev.fake_shelly import FakeShelly
from shelly_monitor import analytics, db
from shelly_monitor.collector import Collector, sync_history
from shelly_monitor.config import Settings
from shelly_monitor.shelly_client import ShellyClient, parse_status, record_to_minute_row

NOW = 1796329200  # fixed "now" so tests are reproducible


def make(tmp_path, days=3):
    fake = FakeShelly(days=days, now=NOW)
    client = ShellyClient("fake", transport=fake.transport())
    conn = db.connect(str(tmp_path / "test.db"))
    return fake, client, conn, Settings(db_path=str(tmp_path / "test.db"))


def test_parse_status_reads_both_channels():
    status = FakeShelly(days=1, now=NOW).get_status()
    rows = parse_status(status, [0, 1], fallback_ts=0)
    assert [r["channel"] for r in rows] == [0, 1]
    assert rows[0]["ts"] == NOW
    assert rows[0]["act_power"] > 0
    assert rows[0]["total_act_energy"] > 0


def test_history_sync_is_complete_and_skips_factory_block(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=3)
    results = sync_history(client, conn, settings, NOW)
    expected = (NOW - 90 - fake.start_ts) // 60 + 1
    for result in results:
        assert result.stored == expected  # chunked responses were all followed
    oldest = conn.execute("SELECT MIN(ts) FROM minutes").fetchone()[0]
    assert oldest == fake.start_ts  # 2022 factory records ignored


def test_history_sync_resumes_without_duplicates(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=1)
    sync_history(client, conn, settings, NOW - 3600)
    sync_history(client, conn, settings, NOW)
    count = conn.execute("SELECT COUNT(*) FROM minutes WHERE channel = 0").fetchone()[0]
    assert count == (NOW - 90 - fake.start_ts) // 60 + 1


def test_daily_energy_matches_device_counter(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=2)
    sync_history(client, conn, settings, NOW + 120)
    stored_wh = conn.execute("SELECT SUM(energy_wh) FROM minutes WHERE channel = 0").fetchone()[0]
    assert abs(stored_wh - fake.counter_wh(0, NOW)) < 1


def test_energy_by_day_and_month(tmp_path):
    _, _, conn, settings = make(tmp_path)
    days = {"2026-10-31": (100, None), "2026-11-01": (200, 50), "2026-11-30": (300, 60), "2026-10-30": (None, 7)}
    db.insert_minutes(conn, [
        {"channel": channel, "ts": NOW + i * 60, "local_day": day, "energy_wh": wh}
        for i, (day, values) in enumerate(days.items()) for channel, wh in enumerate(values) if wh is not None
    ])
    by_day = analytics.energy_by_period(conn, [0, 1], "day", "2026-10-30", "2026-11-29")
    assert by_day == [
        {"period": "2026-10-30", "kwh": {"1": 0.007}},
        {"period": "2026-10-31", "kwh": {"0": 0.1}},
        {"period": "2026-11-01", "kwh": {"0": 0.2, "1": 0.05}},
    ]
    by_month = analytics.energy_by_period(conn, [0, 1], "month", "2026-10-30", "2026-11-30")
    assert by_month == [
        {"period": "2026-10", "kwh": {"0": 0.1, "1": 0.007}},
        {"period": "2026-11", "kwh": {"0": 0.5, "1": 0.11}},
    ]


def test_implausible_record_is_rejected():
    assert record_to_minute_row({"ts": NOW, "period": 60, "total_act_energy": 62945.7}, 0, "x") is None
    assert record_to_minute_row({"ts": NOW, "period": 60, "total_act_energy": 2.5}, 0, "x") is not None


def test_poll_failure_is_recorded_not_raised(tmp_path):
    import httpx

    def broken(_request):
        raise httpx.ConnectTimeout("timeout")

    client = ShellyClient("fake", transport=httpx.MockTransport(broken))
    conn = db.connect(str(tmp_path / "t.db"))
    collector = Collector(Settings(), client, conn)
    collector.poll_once()
    assert collector.device_online is False
    assert "ConnectTimeout" in db.get_state(conn, "last_error")


def test_charging_sessions_detected(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=7)
    sync_history(client, conn, settings, NOW)
    sessions = analytics.charging_sessions(conn, 1, NOW - 7 * 86400, NOW)
    assert sessions, "expected some charging sessions"
    for session in sessions:
        assert 2000 < session["avg_power_w"] < 2500
        assert session["energy_kwh"] > 1


def test_power_series_resolution(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=7)
    sync_history(client, conn, settings, NOW)
    week = analytics.power_series(conn, 0, NOW - 7 * 86400, NOW, settings.tz)
    assert week["resolution_s"] == 900
    assert len(week["points"]) <= analytics.TARGET_POINTS
    # Short range with no live samples falls back to minute history.
    hour = analytics.power_series(conn, 0, NOW - 3600, NOW - 600, settings.tz)
    assert len(hour["points"]) >= 45


def test_minimum_power_is_the_lowest_total(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=8)
    sync_history(client, conn, settings, NOW)
    result = analytics.minimum_power(conn, [0, 1], NOW, settings.tz, days=7)
    rows = conn.execute(
        "SELECT ts, SUM(min_act_power) AS w FROM minutes WHERE ts >= ? GROUP BY ts HAVING COUNT(*) = 2",
        (NOW - 7 * 86400,),
    ).fetchall()
    assert result["watts"] == round(min(r["w"] for r in rows), 1)
    assert result["ts"] is not None
    assert len(result["daily"]) >= 7


def test_daily_minimum_covers_whole_days(tmp_path):
    _, client, conn, settings = make(tmp_path, days=8)
    sync_history(client, conn, settings, NOW)
    first = analytics.minimum_power(conn, [0, 1], NOW, settings.tz, history_days=3)["daily"][0]
    assert first["day"] == db.local_day(NOW - 3 * 86400, settings.tz)
    # The whole day counts, also the hours before NOW's time of day.
    lowest = conn.execute(
        "SELECT MIN(w) FROM (SELECT SUM(min_act_power) AS w FROM minutes WHERE local_day = ? "
        "GROUP BY ts HAVING COUNT(*) = 2)",
        (first["day"],),
    ).fetchone()[0]
    assert first["watts"] == round(lowest, 1)


def _counting_transport(status_code, headers=None):
    import httpx

    calls = []

    def handler(request):
        calls.append(request.url.path)
        return httpx.Response(status_code, headers=headers or {}, json={})

    return httpx.MockTransport(handler), calls


def test_auth_failure_pauses_all_requests(tmp_path):
    from shelly_monitor import collector as collector_module

    transport, calls = _counting_transport(401)
    collector = Collector(Settings(), ShellyClient("fake", transport=transport), db.connect(str(tmp_path / "t.db")))
    collector.poll_once()
    collector.maybe_sync_history()
    assert len(calls) == 1, "history sync must not run while paused"
    for _ in range(5):
        collector.poll_once()
    assert len(calls) == 1, "no polling while paused"
    assert collector.paused
    assert collector.backoff_s == 2 * collector_module.BACKOFF_INITIAL_S
    assert "authentication failed" in db.get_state(collector.conn, "last_error")


def test_rate_limit_honours_retry_after(tmp_path):
    import time as time_module

    transport, _calls = _counting_transport(429, {"Retry-After": "300"})
    collector = Collector(Settings(), ShellyClient("fake", transport=transport), db.connect(str(tmp_path / "t.db")))
    collector.poll_once()
    assert collector.paused_until - time_module.monotonic() > 290


def test_backoff_resets_after_success(tmp_path):
    fake, client, conn, settings = make(tmp_path, days=1)
    collector = Collector(settings, client, conn)
    collector.backoff_s = 480.0
    collector.poll_once()
    assert collector.device_online is True
    assert collector.backoff_s == 60.0


def test_hourly_energy_fills_the_unsynced_tail_from_the_counter(tmp_path):
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Europe/Rome")
    conn = db.connect(str(tmp_path / "test.db"))
    start = analytics.local_hour_start(NOW, tz) - 2 * 3600
    end = start + 3 * 3600
    # Minute history: 1 Wh per minute for the first hour and a half.
    db.insert_minutes(conn, [
        {"channel": 0, "ts": ts, "local_day": db.local_day(ts, tz), "energy_wh": 1.0}
        for ts in range(start, start + 5400, 60)
    ])
    # Live samples after that: the counter grows by 1 Wh every 5 s, with one reset.
    counter, samples = 1000.0, []
    for ts in range(start + 5400, end, 5):
        counter = 0.0 if ts == start + 9000 else counter + 1
        samples.append({"channel": 0, "ts": ts, "total_act_energy": counter})
    db.insert_samples(conn, samples)

    rows = analytics.energy_by_hour(conn, [0, 1], start, end, tz)
    assert [r["period"] for r in rows] == [analytics.hour_label(h, tz) for h in range(start, end, 3600)]
    assert [r["kwh"].get("0") for r in rows] == [0.06, 0.389, 0.719]
    assert all("1" not in r["kwh"] for r in rows)
