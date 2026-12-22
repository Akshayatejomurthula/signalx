# SmartFlow AI · Traffic Command Center

A local, paired traffic experiment platform for two connected intersections. React, Vite, Tailwind and Recharts present a FastAPI simulation over REST and WebSockets.

## Run on Windows

Install Python 3.12 and Node.js 20 or newer. From the project directory in PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
```

In a second PowerShell window

```powershell
Set-Location frontend
npm install
npm run dev
```

Open http://localhost:5173. API docs are at http://127.0.0.1:8001/docs. Vite proxies API and WebSocket requests.

## OpenStreetMap, SUMO and Leaflet

The **City map** opens in Leaflet. It displays OpenStreetMap roads, simulated
vehicles, signals and congestion. Choose Satellite for online imagery or Local
roads for the bundled geometry. Online tiles require internet access.

To enable the paired SUMO simulation on Windows, install the optional tools
in the same virtual environment as FastAPI.

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-sumo.txt
.\.venv\Scripts\python.exe -m backend.sumo_network
```

Restart the backend after installation. The city map starts SUMO automatically
and displays its connection status. The generated network is stored in
`datasets/vizag-sumo.net.xml`. SUMO uses the bundled OpenStreetMap road
extracts, with modeled signal locations and lane assumptions. The extract covers
selected Vizag corridors, not every street in the city. The fixed and adaptive
SUMO runs share a seeded arrival stream. Their metrics appear below the map.
The existing dashboard KPIs, reports and legacy controls continue to use the
Python simulator. If SUMO cannot start, the map shows that simulator's traffic
and offers a retry. The Python lane and emergency controls do not control SUMO.

## Geographic map

The city heatmap uses bundled OpenStreetMap major-road extracts in ten areas.
Click a colored road for its regional simulation metrics. Toggle **Congestion
heatmap** below the map to hide the overlay. The city view opens with an angled
camera. Kommadi and the junction close-ups use the detailed two-junction model.
Other areas use bounded, seeded lane-following simulations with shared arrivals
for fixed and adaptive service policies. Congestion colors are calculated for
100 m segments of connected mapped paths from vehicle density, stopped queues,
waiting time, flow and speed. The regional signals and lane offsets are modeled
approximations. Traffic is simulated and does not represent observed city traffic.
Set `SMARTFLOW_CITY_VEHICLES_PER_AREA` before starting the backend to change
the per-area, per-strategy active vehicle limit (20–600, default 300).
Score weights and thresholds are in `backend/city_traffic.py`. The road extract
can be refreshed with `python backend/scripts/fetch_city_corridors.py`.

The Leaflet city map requests OpenStreetMap tiles from the browser. Use
**Explore areas** or **Kommadi** to move to a mapped corridor. The optional
**3D map** uses MapLibre and its own online map services. Both views retain
attribution. The 3D map also offers location search through Nominatim.

The bundled `frontend/public/vizag-kommadi.geojson` contains a small extract
of OpenStreetMap roads, buildings and tagged places obtained from the OSM
map API for 83.353–83.358° E, 17.823–17.827° N. Its building extrusions
appear at close zoom levels. The standard basemap remains available across
the city. The map displays an error if the tile provider is unavailable.

For MapTiler imagery on the 3D map, copy `frontend/.env.example` to
`frontend/.env.local` and set `VITE_MAPTILER_KEY` to your MapTiler browser
key. Restart Vite after changing it. Browser keys are visible to clients and
should be restricted to your allowed origins in the provider dashboard.

The map geography comes from OpenStreetMap. Junction candidates and approach
paths are derived from the bundled Kommadi road features.
Traffic demand, signal timing and pedestrian movement are simulated.
The selected junctions and their approaches are approximations of the model's
four-way topology. They have not been surveyed or validated as the actual
Kommadi signal layout. Building heights use available map attributes with a
fallback height. Satellite imagery is online and subject to provider terms.

## Demonstration

Choose a scenario and seed in Experiment Lab, then run the paired experiment. Switch the map between strategies, select either junction, and inspect the allocation, approach conditions and forecast. Introduce an ambulance from the priority response panel. Controls adjust demand, speed, lanes and pedestrian walk time for both strategies. Export the CSV from Performance Analytics.

## Model

Each tick is one simulated second. Seeded Poisson arrivals vary by direction and time. Vehicles have seeded types and straight, left or right routes. Both strategies receive identical external arrivals and start with identical conditions. Corridor vehicles take eight seconds between junction stop lines. The first junction starts eight seconds into its initial green in both strategies.

Four protected phases serve north/south through, east/west through, north/south left and east/west left. Right turns wait for the pedestrian walk and three-second clearance. A dedicated left lane is modeled when at least two lanes are open. Single-lane approaches use FIFO. The model serves up to one vehicle per lane per second. Yellow lasts three seconds and all-red two seconds. These are simplified discrete-time safety constraints, not a calibrated physical collision model.

Adaptive phase priority weights normalized queue length 35%, wait 30%, density 25% and arrival rate 10%. The arrival term includes approaching corridor traffic. At safe boundaries, emergency demand takes precedence, followed by waiting-time protection and weighted priority. Green durations range from 10 to 60 seconds. Fixed control rotates through all four phases. Maximum-wait protection prioritizes overdue movements and cannot guarantee a wait bound under overload.

The forecast extrapolates recent arrival trends and estimated service capacity over 30 seconds. It is a heuristic estimate. Heatmap colors use approach density thresholds of 25%, 50% and 80%.

## Metrics and reports

Wait is the mean queue delay of served intersection passages. Passages can count a corridor vehicle twice. Network exits count completed trips. Average queue is the time average of the network queue; maximum queue is the highest observed network total. Queue reduction compares adaptive and fixed average queues. Negative results are possible. CSV records include sampled metrics, traffic conditions, allocations and per-metric comparisons. Both modes always share the same elapsed simulation duration.

## Verification

```powershell
.\.venv\Scripts\python.exe -m unittest backend.test_simulation -v
Set-Location frontend
npm run build
```

REST routes include `GET /api/state`, `POST /api/control`, and `GET /api/export`. The `/ws` endpoint streams snapshots. This is a synthetic research demonstration and has no hardware connection.
