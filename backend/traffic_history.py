"""Persistent, sampled history for the synthetic traffic simulation."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from contextlib import contextmanager
import os
from pathlib import Path
import sqlite3
import threading
import uuid

import pandas as pd

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # PostgreSQL is optional for SQLite-only local development.
    psycopg = None
    dict_row = None


JUNCTION_NAMES = {0: "Junction 01", 1: "Junction 02"}


class TrafficHistory:
    def __init__(self, database: str | Path | None = None):
        default = Path(__file__).resolve().parents[1] / "datasets" / "signalx-history.sqlite3"
        self.database_url = os.getenv("DATABASE_URL") if database is None else None
        if self.database_url and self.database_url.startswith("postgres://"):
            self.database_url = "postgresql://" + self.database_url[len("postgres://"):]
        if self.database_url and psycopg is None:
            raise RuntimeError("DATABASE_URL is set but psycopg is not installed")
        self.database = Path(database or os.getenv("SIGNALX_HISTORY_DB", str(default))).resolve() if not self.database_url else None
        self.interval = max(1, int(os.getenv("SIGNALX_HISTORY_INTERVAL_SECONDS", "60")))
        self._schema_lock = threading.Lock()
        if self.database:
            self.database.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connect(self):
        if self.database_url:
            connection = psycopg.connect(self.database_url, row_factory=dict_row)
            try:
                with connection:
                    yield connection
            finally:
                connection.close()
            return
        connection = sqlite3.connect(self.database, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA busy_timeout=10000")
        connection.execute("PRAGMA journal_mode=WAL")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self):
        with self._schema_lock, self.connect() as db:
            if self.database_url:
                db.execute("""
                    CREATE TABLE IF NOT EXISTS traffic_history (
                        id BIGSERIAL PRIMARY KEY, timestamp_utc TEXT NOT NULL,
                        session_id TEXT NOT NULL, simulation_second INTEGER NOT NULL,
                        junction_id INTEGER NOT NULL, junction_name TEXT NOT NULL,
                        vehicle_count INTEGER NOT NULL, throughput INTEGER NOT NULL,
                        average_waiting_time DOUBLE PRECISION NOT NULL,
                        average_queue_length DOUBLE PRECISION NOT NULL,
                        average_congestion DOUBLE PRECISION NOT NULL,
                        congestion_level TEXT NOT NULL, signal_phase TEXT NOT NULL,
                        UNIQUE(session_id, simulation_second, junction_id))
                """)
                db.execute("CREATE INDEX IF NOT EXISTS idx_history_timestamp ON traffic_history(timestamp_utc)")
                db.execute("CREATE INDEX IF NOT EXISTS idx_history_junction ON traffic_history(junction_id)")
                db.execute("CREATE INDEX IF NOT EXISTS idx_history_session ON traffic_history(session_id)")
                db.execute("CREATE TABLE IF NOT EXISTS history_migrations (migration_id TEXT PRIMARY KEY)")
                if not db.execute("SELECT 1 FROM history_migrations WHERE migration_id='utc-and-congestion-v1'").fetchone():
                    rows = db.execute("SELECT id, timestamp_utc, average_congestion FROM traffic_history").fetchall()
                    for row in rows:
                        stamp = datetime.fromisoformat(row["timestamp_utc"])
                        if stamp.tzinfo is None:
                            stamp = stamp.replace(tzinfo=timezone.utc)
                        utc_stamp = stamp.astimezone(timezone.utc).isoformat(timespec="microseconds")
                        old_score = float(row["average_congestion"])
                        score = old_score / 100 if old_score > 100 else old_score
                        level = "Severe" if score >= 75 else "High" if score >= 50 else "Moderate" if score >= 25 else "Low"
                        db.execute("UPDATE traffic_history SET timestamp_utc=%s, average_congestion=%s, congestion_level=%s WHERE id=%s",
                                   (utc_stamp, score, level, row["id"]))
                    db.execute("INSERT INTO history_migrations(migration_id) VALUES ('utc-and-congestion-v1') ON CONFLICT DO NOTHING")
                return
            db.execute("""
                CREATE TABLE IF NOT EXISTS traffic_history (
                    id INTEGER PRIMARY KEY,
                    timestamp_utc TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    simulation_second INTEGER NOT NULL,
                    junction_id INTEGER NOT NULL,
                    junction_name TEXT NOT NULL,
                    vehicle_count INTEGER NOT NULL,
                    throughput INTEGER NOT NULL,
                    average_waiting_time REAL NOT NULL,
                    average_queue_length REAL NOT NULL,
                    average_congestion REAL NOT NULL,
                    congestion_level TEXT NOT NULL,
                    signal_phase TEXT NOT NULL,
                    UNIQUE(session_id, simulation_second, junction_id)
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS idx_history_timestamp ON traffic_history(timestamp_utc)")
            db.execute("CREATE INDEX IF NOT EXISTS idx_history_junction ON traffic_history(junction_id)")
            db.execute("CREATE INDEX IF NOT EXISTS idx_history_session ON traffic_history(session_id)")
            db.execute("CREATE TABLE IF NOT EXISTS history_migrations (migration_id TEXT PRIMARY KEY)")
            if not db.execute("SELECT 1 FROM history_migrations WHERE migration_id='utc-and-congestion-v1'").fetchone():
                rows = db.execute("SELECT id, timestamp_utc, average_congestion FROM traffic_history").fetchall()
                for row in rows:
                    stamp = datetime.fromisoformat(row["timestamp_utc"])
                    if stamp.tzinfo is None:
                        stamp = stamp.replace(tzinfo=timezone.utc)
                    utc_stamp = stamp.astimezone(timezone.utc).isoformat(timespec="microseconds")
                    old_score = float(row["average_congestion"])
                    score = old_score / 100 if old_score > 100 else old_score
                    level = "Severe" if score >= 75 else "High" if score >= 50 else "Moderate" if score >= 25 else "Low"
                    if utc_stamp != row["timestamp_utc"] or score != old_score:
                        db.execute("UPDATE traffic_history SET timestamp_utc=?, average_congestion=?, congestion_level=? WHERE id=?",
                                   (utc_stamp, score, level, row["id"]))
                db.execute("INSERT INTO history_migrations(migration_id) VALUES ('utc-and-congestion-v1')")

    def record_snapshot(self, snapshot: dict, session_id: str):
        """Store two per-junction observations once per configured simulation interval."""
        simulation_second = int(snapshot.get("time", 0))
        if simulation_second <= 0 or simulation_second % self.interval:
            return 0
        timestamp = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        rows = []
        for junction_id, node in enumerate(snapshot.get("smart", {}).get("nodes", [])):
            queues = node.get("queues", {})
            waits = node.get("wait", {})
            congestion = node.get("congestion", {})
            queue_length = sum(int(value or 0) for value in queues.values())
            average_wait = sum(float(value or 0) for value in waits.values()) / max(1, len(waits))
            average_congestion = sum(float(value.get("score", 0) or 0) for value in congestion.values()) / max(1, len(congestion))
            congestion_level = (
                "Severe" if average_congestion >= 75 else
                "High" if average_congestion >= 50 else
                "Moderate" if average_congestion >= 25 else "Low"
            )
            phase = node.get("decision", {}).get("phaseName") or node.get("stage", "Unknown")
            throughput = int(node.get("throughput", 0) or 0)
            rows.append((timestamp, session_id, simulation_second, junction_id,
                         JUNCTION_NAMES.get(junction_id, f"Junction {junction_id + 1}"),
                         queue_length, throughput, average_wait, queue_length,
                         average_congestion, congestion_level, str(phase)))

        with self.connect() as db:
            inserted = 0
            for row in rows:
                placeholder = "%s" if self.database_url else "?"
                prior = db.execute(
                    f"""SELECT throughput FROM traffic_history
                       WHERE session_id={placeholder} AND junction_id={placeholder} ORDER BY simulation_second DESC LIMIT 1""",
                    (session_id, row[3]),
                ).fetchone()
                vehicle_count = max(0, row[6] - (int(prior["throughput"]) if prior else 0))
                result = db.execute(
                    ("""INSERT INTO traffic_history (
                        timestamp_utc, session_id, simulation_second, junction_id, junction_name,
                        vehicle_count, throughput, average_waiting_time, average_queue_length,
                        average_congestion, congestion_level, signal_phase
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING"""
                     if self.database_url else """INSERT OR IGNORE INTO traffic_history (
                        timestamp_utc, session_id, simulation_second, junction_id, junction_name,
                        vehicle_count, throughput, average_waiting_time, average_queue_length,
                        average_congestion, congestion_level, signal_phase
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"""),
                    (*row[:5], vehicle_count, *row[6:]),
                )
                inserted += result.rowcount
        return inserted

    @staticmethod
    def _bounds(start: str | None, end: str | None):
        now = datetime.now(timezone.utc)
        try:
            finish = datetime.fromisoformat(end.replace("Z", "+00:00")) if end else now
            begin = datetime.fromisoformat(start.replace("Z", "+00:00")) if start else finish - timedelta(days=7)
        except ValueError as exc:
            raise ValueError("Dates must be valid ISO 8601 dates or timestamps.") from exc
        if begin.tzinfo is None:
            begin = begin.replace(tzinfo=timezone.utc)
        if finish.tzinfo is None:
            finish = finish.replace(tzinfo=timezone.utc)
            if end and len(end) == 10:
                finish += timedelta(days=1) - timedelta(microseconds=1)
        begin, finish = begin.astimezone(timezone.utc), finish.astimezone(timezone.utc)
        if begin > finish:
            raise ValueError("Start date must be on or before end date.")
        if finish - begin > timedelta(days=31):
            raise ValueError("History date range cannot exceed 31 days.")
        return begin.isoformat(), finish.isoformat()

    def records(self, start=None, end=None, junction_id=None, session_id=None, limit=100000):
        lower, upper = self._bounds(start, end)
        placeholder = "%s" if self.database_url else "?"
        query = f"SELECT * FROM traffic_history WHERE timestamp_utc >= {placeholder} AND timestamp_utc <= {placeholder}"
        args: list[object] = [lower, upper]
        placeholder = "%s" if self.database_url else "?"
        if junction_id is not None:
            query += f" AND junction_id = {placeholder}"
            args.append(junction_id)
        if session_id:
            query += f" AND session_id = {placeholder}"
            args.append(session_id)
        query += f" ORDER BY timestamp_utc, junction_id LIMIT {placeholder}"
        args.append(limit)
        with self.connect() as db:
            return [dict(row) for row in db.execute(query, args).fetchall()]

    def report(self, start=None, end=None, junction_id=None, session_id=None, limit=2000):
        records = self.records(start, end, junction_id, session_id, limit)
        if not records:
            return {"records": [], "daily": [], "hourly": [], "junctions": [],
                    "summary": {"total_vehicles_recorded": 0, "average_waiting_time": None,
                                "average_queue_length": None, "average_congestion": None,
                                "busiest_day": None, "record_count": 0},
                    "last_updated": None}
        frame = pd.DataFrame(records)
        frame["timestamp_utc"] = pd.to_datetime(frame["timestamp_utc"], utc=True)
        frame["day"] = frame["timestamp_utc"].dt.strftime("%Y-%m-%d")
        frame["hour"] = frame["timestamp_utc"].dt.hour
        daily = frame.groupby("day", sort=True).agg(
            vehicle_count=("vehicle_count", "sum"),
            average_waiting_time=("average_waiting_time", "mean"),
            average_queue_length=("average_queue_length", "mean"),
            average_congestion=("average_congestion", "mean"),
        ).reset_index()
        hourly = frame.groupby("hour", sort=True).agg(
            vehicle_count=("vehicle_count", "sum"),
            average_waiting_time=("average_waiting_time", "mean"),
            average_queue_length=("average_queue_length", "mean"),
            average_congestion=("average_congestion", "mean"),
        ).reset_index()
        junctions = frame.groupby(["junction_id", "junction_name"], sort=True).agg(
            vehicle_count=("vehicle_count", "sum"),
            average_waiting_time=("average_waiting_time", "mean"),
            average_queue_length=("average_queue_length", "mean"),
            average_congestion=("average_congestion", "mean"),
        ).reset_index()
        busiest = daily.loc[daily["vehicle_count"].idxmax()]
        summary = {
            "total_vehicles_recorded": int(frame["vehicle_count"].sum()),
            "average_waiting_time": round(float(frame["average_waiting_time"].mean()), 2),
            "average_queue_length": round(float(frame["average_queue_length"].mean()), 2),
            "average_congestion": round(float(frame["average_congestion"].mean()), 2),
            "busiest_day": {"date": str(busiest["day"]), "vehicle_count": int(busiest["vehicle_count"])},
            "record_count": len(records),
        }
        daily_rows = [{**row, "average_waiting_time": round(float(row["average_waiting_time"]), 2),
                       "average_queue_length": round(float(row["average_queue_length"]), 2),
                       "average_congestion": round(float(row["average_congestion"]), 2)}
                      for row in daily.to_dict("records")]
        hourly_rows = [{**row, "average_waiting_time": round(float(row["average_waiting_time"]), 2),
                        "average_queue_length": round(float(row["average_queue_length"]), 2),
                        "average_congestion": round(float(row["average_congestion"]), 2)}
                       for row in hourly.to_dict("records")]
        junction_rows = [{**row, "average_waiting_time": round(float(row["average_waiting_time"]), 2),
                          "average_queue_length": round(float(row["average_queue_length"]), 2),
                          "average_congestion": round(float(row["average_congestion"]), 2)}
                         for row in junctions.to_dict("records")]
        return {"records": records, "daily": daily_rows, "hourly": hourly_rows,
                "junctions": junction_rows, "summary": summary,
                "last_updated": records[-1]["timestamp_utc"]}


def new_session_id():
    return str(uuid.uuid4())
