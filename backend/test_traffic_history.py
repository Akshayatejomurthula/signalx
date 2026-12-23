import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .traffic_history import TrafficHistory


def snapshot(second, first_passages, second_passages, queues=(3, 2)):
    return {
        "time": second,
        "smart": {"nodes": [
            {"queues": {"N": queues[0], "S": 0, "E": 0, "W": 0},
             "wait": {"N": 10, "S": 0, "E": 0, "W": 0},
             "congestion": {d: {"score": 40} for d in ("N", "S", "E", "W")},
             "throughput": first_passages, "stage": "green",
             "decision": {"phaseName": "North / South through"}},
            {"queues": {"N": 0, "S": queues[1], "E": 0, "W": 0},
             "wait": {"N": 0, "S": 20, "E": 0, "W": 0},
             "congestion": {d: {"score": 60} for d in ("N", "S", "E", "W")},
             "throughput": second_passages, "stage": "yellow",
             "decision": {"phaseName": "East / West through"}},
        ]},
    }


class TrafficHistoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "history.sqlite3"
        self.previous_interval = os.environ.get("SIGNALX_HISTORY_INTERVAL_SECONDS")
        os.environ["SIGNALX_HISTORY_INTERVAL_SECONDS"] = "10"
        self.store = TrafficHistory(self.path)

    def tearDown(self):
        if self.previous_interval is None:
            os.environ.pop("SIGNALX_HISTORY_INTERVAL_SECONDS", None)
        else:
            os.environ["SIGNALX_HISTORY_INTERVAL_SECONDS"] = self.previous_interval
        self.temp.cleanup()

    def test_interval_and_duplicate_records(self):
        self.assertEqual(0, self.store.record_snapshot(snapshot(9, 6, 4), "run-a"))
        self.assertEqual(2, self.store.record_snapshot(snapshot(10, 6, 4), "run-a"))
        self.assertEqual(0, self.store.record_snapshot(snapshot(10, 6, 4), "run-a"))
        self.assertEqual(2, len(self.store.records()))

    def test_passage_deltas_are_per_junction(self):
        self.store.record_snapshot(snapshot(10, 6, 4), "run-a")
        self.store.record_snapshot(snapshot(20, 11, 9), "run-a")
        rows = self.store.records()
        self.assertEqual([6, 4, 5, 5], [row["vehicle_count"] for row in rows])

    def test_data_survives_store_restart_and_run_reset_keeps_history(self):
        self.store.record_snapshot(snapshot(10, 6, 4), "old-run")
        restarted = TrafficHistory(self.path)
        restarted.record_snapshot(snapshot(10, 2, 1), "new-run")
        self.assertEqual(4, len(restarted.records()))
        self.assertEqual({"old-run", "new-run"}, {r["session_id"] for r in restarted.records()})

    def test_junction_date_hour_and_daily_aggregations(self):
        self.store.record_snapshot(snapshot(10, 6, 4), "run-a")
        self.store.record_snapshot(snapshot(20, 11, 9), "run-a")
        report = self.store.report(junction_id=0)
        self.assertEqual(11, report["summary"]["total_vehicles_recorded"])
        self.assertEqual(1, len(report["junctions"]))
        self.assertEqual("Junction 01", report["junctions"][0]["junction_name"])
        self.assertEqual(40, report["summary"]["average_congestion"])
        self.assertEqual("Moderate", report["records"][0]["congestion_level"])
        self.assertEqual(1, len(report["daily"]))
        self.assertEqual(1, len(report["hourly"]))
        self.assertEqual(2, report["summary"]["record_count"])

    def test_date_filter_and_invalid_range(self):
        self.store.record_snapshot(snapshot(10, 6, 4), "run-a")
        today = datetime.now(timezone.utc).date().isoformat()
        self.assertEqual(2, len(self.store.records(start=today, end=today)))
        with self.assertRaises(ValueError):
            self.store.records(start=(datetime.now(timezone.utc)+timedelta(days=1)).isoformat(),
                               end=datetime.now(timezone.utc).isoformat())

    def test_empty_history_is_explicit_and_not_fabricated(self):
        report = self.store.report()
        self.assertEqual([], report["daily"])
        self.assertEqual([], report["hourly"])
        self.assertEqual([], report["records"])
        self.assertIsNone(report["last_updated"])
        self.assertIsNone(report["summary"]["average_waiting_time"])

    def test_legacy_timestamp_and_congestion_values_are_normalized_once(self):
        with self.store.connect() as db:
            db.execute("DELETE FROM history_migrations")
            db.execute(
                """INSERT INTO traffic_history (
                    timestamp_utc,session_id,simulation_second,junction_id,junction_name,
                    vehicle_count,throughput,average_waiting_time,average_queue_length,
                    average_congestion,congestion_level,signal_phase
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                ("2026-12-23T06:00:00+05:30", "legacy", 10, 0, "Junction 01",
                 1, 1, 1, 1, 4200, "Severe", "green"),
            )
            db.execute("DELETE FROM history_migrations")
        migrated = TrafficHistory(self.path).records(
            start="2026-12-23", end="2026-12-24", session_id="legacy"
        )[0]
        self.assertEqual("2026-12-23T00:30:00.000000+00:00", migrated["timestamp_utc"])
        self.assertEqual(42, migrated["average_congestion"])
        self.assertEqual("Moderate", migrated["congestion_level"])


if __name__ == "__main__":
    unittest.main()
