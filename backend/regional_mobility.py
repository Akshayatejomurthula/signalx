"""Bounded lane-following model on connected OSM road paths.

Regional signals and lane counts are illustrative. Geometry follows mapped
roads, while the signal location and lane offsets are modeled locally.
"""
from dataclasses import dataclass
from functools import lru_cache
import heapq
import json
import math
import os
from pathlib import Path
from collections import deque

R = 6371000
LENGTHS = {'car': 4.2, 'bike': 1.9, 'rickshaw': 2.7, 'bus': 9, 'truck': 6.5, 'van': 4.8}
MAX_VEHICLES = min(600, max(20, int(os.getenv('SMARTFLOW_CITY_VEHICLES_PER_AREA', '300'))))


def meters(a, b):
    return math.hypot(math.radians(b[0]-a[0])*R*math.cos(math.radians((a[1]+b[1])/2)),
                      math.radians(b[1]-a[1])*R)


class RoadPath:
    def __init__(self, points):
        self.points = points
        self.distances = [0.0]
        for a, b in zip(points, points[1:]):
            self.distances.append(self.distances[-1] + meters(a, b))
        self.length = self.distances[-1]

    def position(self, distance, side):
        from bisect import bisect_right
        i = max(0, min(len(self.points)-2, bisect_right(self.distances, distance)-1))
        a, b = self.points[i:i+2]
        span = max(.001, self.distances[i+1]-self.distances[i])
        t = max(0, min(1, (distance-self.distances[i])/span))
        lon, lat = a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t
        dx = math.radians(b[0]-a[0])*R*math.cos(math.radians(lat))
        dy = math.radians(b[1]-a[1])*R
        angle = math.atan2(dx, dy)
        # Positive side is left of the direction of increasing path distance.
        lon -= math.cos(angle)*side/(R*math.cos(math.radians(lat)))*180/math.pi
        lat += math.sin(angle)*side/R*180/math.pi
        return [lon, lat], (math.degrees(angle)+360) % 360


@lru_cache(maxsize=1)
def load_paths():
    file = Path(__file__).resolve().parents[1] / 'frontend/public/vizag-corridors.geojson'
    features = json.loads(file.read_text(encoding='utf-8'))['features']
    graphs = {}
    for feature in features:
        graph = graphs.setdefault(feature['properties']['area'], {})
        coords = [tuple(p[:2]) for p in feature['geometry']['coordinates']]
        for a, b in zip(coords, coords[1:]):
            d = meters(a, b)
            if d > .1:
                graph.setdefault(a, {})[b] = d
                graph.setdefault(b, {})[a] = d
    result = {}
    for name, graph in graphs.items():
        def farthest(start):
            distances, previous, heap = {start: 0}, {}, [(0, start)]
            while heap:
                distance, node = heapq.heappop(heap)
                if distance != distances[node]:
                    continue
                for target, length in graph[node].items():
                    new = distance + length
                    if new < distances.get(target, float('inf')):
                        distances[target], previous[target] = new, node
                        heapq.heappush(heap, (new, target))
            return max(distances, key=distances.get), distances, previous
        remaining, paths = set(graph), []
        while remaining:
            start = min(remaining)
            end, component, _ = farthest(start)
            remaining.difference_update(component)
            end, lengths, previous = farthest(end)
            if lengths[end] < 80:
                continue
            points = [end]
            while points[-1] in previous:
                points.append(previous[points[-1]])
            path = RoadPath(points[::-1])
            # Limit modeled corridor length while retaining its connected geometry.
            if path.length > 1500:
                lo, hi = (path.length-1500)/2, (path.length+1500)/2
                clipped = [path.position(lo, 0)[0]] + [p for p, d in zip(path.points, path.distances) if lo < d < hi] + [path.position(hi, 0)[0]]
                path = RoadPath(clipped)
            paths.append(path)
        result[name] = sorted(paths, key=lambda p: -p.length)[:2]
    return result


@lru_cache(maxsize=1)
def load_segments():
    """Split modeled connected paths into short, stable map segments."""
    result, next_id = {}, 0
    for area, paths in load_paths().items():
        if area == 'Kommadi':
            continue
        result[area] = []
        for route, path in enumerate(paths):
            for start in range(0, math.ceil(path.length), 100):
                end = min(path.length, start+100)
                coords = [path.position(start, 0)[0]]
                coords.extend(p for p, d in zip(path.points, path.distances) if start < d < end)
                coords.append(path.position(end, 0)[0])
                result[area].append({'id': next_id, 'route': route, 'start': start, 'end': end, 'coordinates': coords})
                next_id += 1
    return result


def segment_geojson():
    features = []
    for area, segments in load_segments().items():
        for segment in segments:
            features.append({'type': 'Feature', 'id': segment['id'],
                             'geometry': {'type': 'LineString', 'coordinates': segment['coordinates']},
                             'properties': {'area': area, 'segment': segment['id'],
                                            'road': f"Modeled corridor {segment['route']+1}"}})
    # Kommadi uses the detailed junction model rather than regional mobility.
    file = Path(__file__).resolve().parents[1] / 'frontend/public/vizag-corridors.geojson'
    for feature in json.loads(file.read_text(encoding='utf-8'))['features']:
        if feature['properties']['area'] != 'Kommadi':
            continue
        feature['id'] = len(features)
        features.append(feature)
    return {'type': 'FeatureCollection', 'features': features}


@dataclass
class MovingVehicle:
    id: int
    kind: str
    route: int
    direction: int
    lane: int
    s: float = 0
    speed: float = 0
    wait: float = 0

    @property
    def length(self):
        return LENGTHS[self.kind]


class RegionalMobility:
    def __init__(self, paths, adaptive, offset):
        self.paths, self.adaptive, self.offset = paths, adaptive, offset
        self.vehicles, self.pending = [], deque()
        self.served = self.queue = 0
        self.green = 28
        self.phase_start = None
        self.dropped = 0
        self.stage = 'green'
        self.last_density = self.last_wait = self.last_speed = 0

    def signal(self, t):
        if self.phase_start is None:
            self.phase_start = t - self.offset
        elapsed = t - self.phase_start
        if self.stage == 'green' and elapsed >= self.green:
            self.stage, self.phase_start = 'yellow', t
        elif self.stage == 'yellow' and elapsed >= 3:
            self.stage, self.phase_start = 'red', t
        elif self.stage == 'red' and elapsed >= 12:
            self.stage, self.phase_start = 'green', t
            self.green = max(18, min(55, 18 + self.queue // 2)) if self.adaptive else 28

    def step(self, t, arrivals):
        self.signal(t)
        room = max(0, MAX_VEHICLES*2-len(self.pending))
        self.pending.extend(arrivals[:room])
        self.dropped += max(0, len(arrivals)-room)
        if not self.paths:
            return
        lanes = {}
        for v in self.vehicles:
            lanes.setdefault((v.route, v.direction, v.lane), []).append(v)
        pending, self.pending = self.pending, deque()
        blocked = set()
        while pending:
            vid, kind = pending.popleft()
            # One modeled lane per direction, with most demand on the main corridor.
            route = 1 if len(self.paths) > 1 and vid % 10 == 0 else 0
            direction, lane = (vid // 10 + vid) % 2, 0
            key = (route, direction, lane)
            if len(self.vehicles) >= MAX_VEHICLES or key in blocked or any(
                    v.s < LENGTHS[kind]/2 + (v.length + LENGTHS[kind])/2 + 2 for v in lanes.get(key, ())):
                self.pending.append((vid, kind))
                blocked.add(key)
                continue
            v = MovingVehicle(vid, kind, route, direction, lane, LENGTHS[kind]/2, 5)
            self.vehicles.append(v)
            lanes.setdefault(key, []).append(v)
        for _ in range(2):
            exited = set()
            for (route, direction, lane), vehicles in lanes.items():
                length = self.paths[route].length
                leader = None
                for v in sorted(vehicles, key=lambda item: -item.s):
                    stop = length*.5 - v.length/2 - 1
                    limit = length + v.length/2 + 100
                    if self.stage != 'green' and v.s <= stop + .1:
                        limit = min(limit, stop)
                    if leader:
                        limit = min(limit, leader.s - (leader.length+v.length)/2 - 2)
                    available = max(0, limit-v.s)
                    free_speed = 10 + (v.id % 5)*1.1
                    target = min(free_speed, math.sqrt(2*3.5*available))
                    speed = min(v.speed + 1.7*.5, max(v.speed-3.5*.5, target))
                    advance = min(available, speed*.5)
                    v.s += advance
                    v.speed = min(speed, advance/.5)
                    if v.speed < 2:
                        v.wait += .5
                    leader = v
                    if v.s >= length + v.length/2:
                        exited.add(v.id)
            if exited:
                self.vehicles = [v for v in self.vehicles if v.id not in exited]
                for key in lanes:
                    lanes[key] = [v for v in lanes[key] if v.id not in exited]
                self.served += len(exited)
        self.queue = sum(v.speed < 2 for v in self.vehicles)
        approach = [v for v in self.vehicles if self.paths[v.route].length*.5-150 <= v.s <= self.paths[v.route].length*.5]
        storage = max(1, len(self.paths)*2*20)
        self.last_density = min(100, 100*len(approach)/storage)
        stopped = [v for v in self.vehicles if v.speed < 2]
        self.last_wait = sum(v.wait for v in stopped)/max(1, len(stopped))
        speed_sample = approach or self.vehicles
        self.last_speed = sum(v.speed for v in speed_sample)/max(1, len(speed_sample))

    def display(self):
        result = []
        lanes = {}
        for v in self.vehicles:
            lanes.setdefault((v.route, v.direction, v.lane), []).append(v)
        leaders = {}
        for vehicles in lanes.values():
            leader = None
            for v in sorted(vehicles, key=lambda item: -item.s):
                leaders[v.id] = leader
                leader = v
        for v in self.vehicles:
            path = self.paths[v.route]
            s = min(path.length, v.s if v.direction == 0 else path.length-v.s)
            # Left-hand lanes on either side of the center line.
            side = (1.6 + 3.1*v.lane) * (1 if v.direction == 0 else -1)
            pos, angle = path.position(s, side)
            if v.direction:
                angle = (angle+180) % 360
            advance = v.speed
            # Never extrapolate through a red stop line or the vehicle ahead.
            stop = path.length*.5-v.length/2-1
            if self.stage != 'green' and v.s <= stop+.1:
                advance = min(advance, max(0, stop-v.s))
            ahead = v.s+advance
            other = leaders[v.id]
            if other:
                ahead = min(ahead, other.s-(other.length+v.length)/2-2)
            next_s = max(v.s, ahead)
            next_pos, _ = path.position(min(path.length, max(0, next_s if not v.direction else path.length-next_s)), side)
            result.append({'id': v.id, 'kind': v.kind, 'position': pos, 'next': next_pos,
                           'angle': round(angle, 1), 'speed': round(v.speed, 1),
                           'state': 'queued' if v.speed < 2 else 'moving'})
        return result
