import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager, suppress
from typing import Literal
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from .simulation import PairedSimulation, SCENARIOS, Settings
from .map_service import router as map_router
from .regional_mobility import segment_geojson
from .recording import Recorder
from .reporting import pdf_report
from .sumo_service import SumoPair
from .traffic_history import TrafficHistory, new_session_id

simulation = PairedSimulation()
clients: set[WebSocket] = set()
recorder = Recorder()
broadcast_lock = asyncio.Lock()
logger = logging.getLogger('smartflow')
sumo = SumoPair()
sumo_lock = asyncio.Lock()
traffic_history = TrafficHistory()
history_session_id = new_session_id()
history_queue: asyncio.Queue[tuple[dict, str]] = asyncio.Queue()


async def broadcast():
    if not clients: return
    async with broadcast_lock:
        payload = json.dumps(simulation.snapshot(), separators=(',', ':'), ensure_ascii=False)
        async def send(client):
            try:
                await asyncio.wait_for(client.send_text(payload), timeout=1)
            except Exception:
                clients.discard(client)
                with suppress(Exception):
                    await asyncio.wait_for(client.close(), timeout=.25)
        await asyncio.gather(*(send(client) for client in list(clients)))


async def run_clock():
    while True:
        await asyncio.sleep(1 / simulation.speed)
        if not simulation.paused:
            try:
                simulation.tick()
                if simulation.time > 0 and simulation.time % traffic_history.interval == 0:
                    try:
                        history_queue.put_nowait((simulation.snapshot(), history_session_id))
                    except asyncio.QueueFull:  # Defensive for alternate bounded queue deployments.
                        logger.error("History queue is full; snapshot was not queued")
                async with sumo_lock:
                    if sumo.running:
                        try:
                            await asyncio.to_thread(sumo.step)
                        except Exception as exc:
                            logger.exception('SUMO stopped')
                            await asyncio.to_thread(sumo.close)
                            sumo.error = str(exc)
                if recorder.status(): recorder.capture(simulation.snapshot())
                await broadcast()
            except Exception:
                logger.exception('Simulation clock stopped after an error')
                simulation.paused = True
                simulation.runtime_error = 'Simulation stopped after an error. Reset to continue.'
                await broadcast()


async def collect_history():
    while True:
        snapshot, session_id = await history_queue.get()
        try:
            await asyncio.to_thread(traffic_history.record_snapshot, snapshot, session_id)
        except Exception:
            logger.exception("Could not persist simulated traffic history")
        finally:
            history_queue.task_done()


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(run_clock())
    history_task = asyncio.create_task(collect_history())
    yield
    task.cancel()
    history_task.cancel()
    async with sumo_lock:
        await asyncio.to_thread(sumo.close)
    recorder.stop()
    with suppress(asyncio.CancelledError):
        await task
    with suppress(asyncio.CancelledError):
        await history_task


app = FastAPI(title="SmartFlow AI", lifespan=lifespan)
app.include_router(map_router)
default_cors_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://signalx-blond.vercel.app",
]
configured_cors_origins = [origin.strip() for origin in os.getenv(
    "SIGNALX_CORS_ORIGINS", ""
).split(",") if origin.strip()]
cors_origins = list(dict.fromkeys(default_cors_origins + configured_cors_origins))
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
    allow_credentials=False,
)


class Control(BaseModel):
    action: Literal["pause", "resume", "reset", "volume", "speed", "lanes", "pedestrian", "scenario", "apply_scenario", "ambulance"]
    value: float = Field(default=1, ge=0, le=1000000)
    intersection: int = Field(default=0, ge=0, le=1)
    direction: Literal["N", "S", "E", "W"] = "N"
    scenario: Literal["morning", "evening", "surge", "blockage", "pedestrian", "emergency", "random", "normal", "heavy", "unequal", "accident", "multiple"] = "random"


@app.get("/api/state")
async def state():
    return simulation.snapshot()


def history_report(start, end, junction_id, session_id):
    try:
        return traffic_history.report(start, end, junction_id, session_id)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get("/api/history/summary")
def history_summary(start: str | None = None, end: str | None = None,
                    junction_id: int | None = Query(default=None, ge=0, le=1),
                    session_id: str | None = Query(default=None, min_length=1, max_length=64)):
    result = history_report(start, end, junction_id, session_id)
    return {"summary": result["summary"], "last_updated": result["last_updated"],
            "interval_seconds": traffic_history.interval}


@app.get("/api/history/daily")
def history_daily(start: str | None = None, end: str | None = None,
                  junction_id: int | None = Query(default=None, ge=0, le=1),
                  session_id: str | None = Query(default=None, min_length=1, max_length=64)):
    result = history_report(start, end, junction_id, session_id)
    return {"daily": result["daily"], "last_updated": result["last_updated"]}


@app.get("/api/history/hourly")
def history_hourly(start: str | None = None, end: str | None = None,
                   junction_id: int | None = Query(default=None, ge=0, le=1),
                   session_id: str | None = Query(default=None, min_length=1, max_length=64)):
    result = history_report(start, end, junction_id, session_id)
    return {"hourly": result["hourly"], "last_updated": result["last_updated"]}


@app.get("/api/history/junctions")
def history_junctions(start: str | None = None, end: str | None = None,
                      session_id: str | None = None):
    result = history_report(start, end, None, session_id)
    return {"junctions": result["junctions"]}


@app.get("/api/history/records")
def history_records(start: str | None = None, end: str | None = None,
                    junction_id: int | None = Query(default=None, ge=0, le=1),
                    session_id: str | None = Query(default=None, min_length=1, max_length=64),
                    limit: int = Query(default=500, ge=1, le=5000)):
    result = history_report(start, end, junction_id, session_id)
    return {"records": result["records"][-limit:], "last_updated": result["last_updated"]}


@app.get("/api/history/sessions")
def history_sessions(start: str | None = None, end: str | None = None):
    try:
        lower, upper = traffic_history._bounds(start, end)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    with traffic_history.connect() as db:
        placeholder = "%s" if traffic_history.database_url else "?"
        sessions = db.execute(
            f"""SELECT session_id, MIN(timestamp_utc) AS started_at, MAX(timestamp_utc) AS last_seen,
                      COUNT(*) AS records
               FROM traffic_history WHERE timestamp_utc >= {placeholder} AND timestamp_utc <= {placeholder}
               GROUP BY session_id ORDER BY last_seen DESC""", (lower, upper)
        ).fetchall()
    return {"sessions": [dict(row) for row in sessions]}


@app.get('/api/city/corridors')
async def city_corridors():
    return segment_geojson()


@app.post('/api/sumo/start')
async def start_sumo():
    async with sumo_lock:
        if not sumo.running:
            try:
                await asyncio.to_thread(sumo.start, simulation.seed, simulation.scenario, simulation.volume)
            except Exception as exc:
                sumo.error = str(exc)
                raise HTTPException(503, detail=sumo.error) from exc
        return sumo.snapshot()


@app.get('/api/sumo/state')
async def sumo_state():
    async with sumo_lock:
        return sumo.snapshot()


@app.get('/api/sumo/network')
async def sumo_network():
    async with sumo_lock:
        if not sumo.running:
            raise HTTPException(503, detail='Start SUMO first.')
        return await asyncio.to_thread(sumo.network)


@app.post("/api/control")
async def control(command: Control):
    global simulation, history_session_id
    if command.action == "reset":
        recorder.stop()
        simulation = PairedSimulation(seed=int(command.value), volume=simulation.volume, scenario=simulation.scenario, settings=simulation.settings)
        history_session_id = new_session_id()
    elif command.action == "scenario":
        recorder.stop()
        simulation = PairedSimulation(seed=int(command.value), volume=simulation.volume, scenario=command.scenario, settings=simulation.settings)
        history_session_id = new_session_id()
        simulation.mark_intervention('Scenario: '+command.scenario)
    elif command.action == 'apply_scenario':
        simulation.apply_scenario(command.scenario)
    elif command.action == "ambulance":
        if simulation.lanes[command.intersection][command.direction] == 0:
            raise HTTPException(status_code=409, detail="Open a lane before introducing an ambulance.")
        simulation.inject(command.intersection, command.direction)
    elif command.action == "pause":
        simulation.paused = True
    elif command.action == "resume":
        if simulation.time >= simulation.settings.duration:
            raise HTTPException(409, 'Simulation duration reached. Reset to run again.')
        simulation.paused = False
    elif command.action == "volume":
        simulation.mark_intervention('Traffic volume changed')
        simulation.volume = min(3, max(0.1, command.value))
    elif command.action == "speed":
        simulation.speed = min(5, max(1, int(command.value)))
    elif command.action == "lanes":
        simulation.mark_intervention('Lane availability changed')
        simulation.lanes[command.intersection][command.direction] = min(3, max(0, int(command.value)))
    elif command.action == "pedestrian":
        simulation.mark_intervention('Pedestrian duration changed')
        simulation.walk_seconds[command.intersection] = min(10, max(5, int(command.value)))
    if command.action in ('reset', 'scenario', 'apply_scenario', 'ambulance', 'volume'):
        async with sumo_lock:
            if sumo.running:
                if command.action in ('reset', 'scenario', 'apply_scenario'):
                    try:
                        await asyncio.to_thread(sumo.start, simulation.seed, simulation.scenario, simulation.volume)
                    except Exception as exc:
                        sumo.error = str(exc)
                        logger.exception('Could not restart SUMO')
                elif command.action == 'ambulance':
                    try:
                        await asyncio.to_thread(sumo.inject, command.intersection, command.direction)
                    except Exception:
                        logger.exception('Could not dispatch SUMO ambulance')
                elif command.action == 'volume':
                    sumo.volume = simulation.volume
    snapshot = simulation.snapshot()
    # Return the confirmed state immediately. WebSocket delivery should not
    # hold a user's control button while a slow client times out.
    asyncio.create_task(broadcast())
    return snapshot


@app.get("/api/export")
def export():
    return Response(simulation.export(), media_type="text/csv",
                    headers={"Content-Disposition": "attachment; filename=smartflow-comparison.csv"})


@app.get('/api/report.pdf')
def report():
    return Response(pdf_report(simulation), media_type='application/pdf',
                    headers={'Content-Disposition': 'attachment; filename=smartflow-report.pdf'})


class SettingsInput(BaseModel):
    duration: int = Field(3600, ge=60, le=86400)
    max_vehicles: int = Field(5000, ge=100, le=20000)
    min_green: int = Field(10, ge=10, le=60)
    max_green: int = Field(60, ge=10, le=60)
    yellow: int = Field(3, ge=3, le=10)
    all_red: int = Field(2, ge=2, le=10)
    pedestrian: int = Field(7, ge=5, le=20)
    clearance: int = Field(3, ge=3, le=15)
    max_wait: int = Field(90, ge=30, le=600)
    prediction_interval: int = Field(10, ge=5, le=60)
    moderate_score: int = Field(25, ge=1, le=98)
    high_score: int = Field(50, ge=2, le=99)
    severe_score: int = Field(75, ge=3, le=100)


@app.post('/api/settings')
async def configure(value: SettingsInput):
    global simulation, history_session_id
    settings = Settings(**value.model_dump())
    try: settings.validate()
    except ValueError as exc: raise HTTPException(422, str(exc)) from exc
    recorder.stop()
    simulation = PairedSimulation(simulation.seed, simulation.volume, simulation.scenario, settings)
    history_session_id = new_session_id()
    await broadcast()
    return simulation.snapshot()


class PedestrianInput(BaseModel):
    intersection: int = Field(0, ge=0, le=1)
    direction: Literal['N', 'S', 'E', 'W'] = 'N'
    count: int = Field(1, ge=1, le=100)


@app.post('/api/pedestrians')
async def pedestrians(value: PedestrianInput):
    simulation.mark_intervention('Pedestrian request')
    simulation.request_pedestrian(value.intersection, value.direction, value.count)
    return {'status': 'Requested'}


class EmergencyInput(BaseModel):
    origin: int = Field(0, ge=0, le=1)
    destination: int = Field(1, ge=0, le=1)
    direction: Literal['N', 'S', 'E', 'W'] = 'W'
    kind: Literal['ambulance', 'fire', 'police'] = 'ambulance'


@app.post('/api/emergencies')
async def emergency(value: EmergencyInput):
    if simulation.lanes[value.origin][value.direction] == 0:
        raise HTTPException(409, 'Open an approach lane before dispatching.')
    try: ident = simulation.inject(value.origin, value.direction, value.kind, value.destination)
    except ValueError as exc: raise HTTPException(422, str(exc)) from exc
    simulation.mark_intervention('Emergency dispatch')
    return {'id': ident, 'status': 'Requested'}


class AlertInput(BaseModel):
    id: str
    status: Literal['Acknowledged', 'Resolved']


@app.post('/api/alerts')
async def alert(value: AlertInput):
    if not simulation.smart.alerts.mark(value.id, value.status):
        raise HTTPException(404, 'Alert no longer exists.')
    await broadcast()
    return {'status': value.status}


@app.get('/api/replay/sessions')
async def replay_sessions():
    return {'recording': recorder.status(), 'sessions': recorder.sessions()}


@app.post('/api/replay/start')
async def replay_start():
    return recorder.start(simulation.seed, simulation.scenario)


@app.post('/api/replay/stop')
async def replay_stop():
    return recorder.stop()


@app.get('/api/replay/{ident}/{index}')
async def replay_frame(ident: str, index: int):
    if index < 0: raise HTTPException(404, 'Frame not found.')
    try: return recorder.frame(ident, index)
    except (ValueError, OSError, KeyError): raise HTTPException(404, 'Recording or frame not found.')


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    clients.add(websocket)
    try:
        await websocket.send_json(simulation.snapshot())
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(websocket)
