"""Paired, one-second traffic model with protected movement phases."""
from collections import deque
from dataclasses import dataclass, field
from itertools import islice
import math
import numpy as np
import pandas as pd
from .city_traffic import CityTraffic, congestion
from .intelligence import DemandForecast, AlertMonitor

DIRECTIONS = ("N", "S", "E", "W")
PHASES = (("N", "S"), ("E", "W"), ("N", "S"), ("E", "W"))
PHASE_NAMES = ("North / South through", "East / West through", "North / South left", "East / West left")
LEFT = {"N": "E", "S": "W", "E": "S", "W": "N"}
RIGHT = {"N": "W", "S": "E", "E": "N", "W": "S"}
YELLOW, ALL_RED, WALK, PED_CLEAR = 3, 2, 7, 3
MIN_GREEN, MAX_GREEN, MAX_WAIT = 10, 60, 90
SCENARIOS = ("morning", "evening", "surge", "blockage", "pedestrian", "emergency", "random", "normal", "heavy", "unequal", "accident", "multiple")


@dataclass
class Settings:
    duration: int = 3600
    max_vehicles: int = 5000
    min_green: int = MIN_GREEN
    max_green: int = MAX_GREEN
    yellow: int = YELLOW
    all_red: int = ALL_RED
    pedestrian: int = WALK
    clearance: int = PED_CLEAR
    max_wait: int = MAX_WAIT
    prediction_interval: int = 10
    moderate_score: int = 25
    high_score: int = 50
    severe_score: int = 75

    def validate(self):
        if self.min_green > self.max_green or self.max_green < self.pedestrian + self.clearance + 1:
            raise ValueError('Maximum green must cover minimum green and pedestrian clearance.')
        if not 0 < self.moderate_score < self.high_score < self.severe_score <= 100:
            raise ValueError('Congestion thresholds must increase from 1 to 100.')


@dataclass
class Vehicle:
    id: int
    kind: str
    turn: str
    born: int
    emergency: bool = False
    destination: int | None = None


@dataclass
class Junction:
    queues: dict = field(default_factory=lambda: {d: deque() for d in DIRECTIONS})
    lanes: dict = field(default_factory=lambda: dict.fromkeys(DIRECTIONS, 2))
    arrivals: dict = field(default_factory=lambda: {d: deque(maxlen=30) for d in DIRECTIONS})
    phase: int = 0
    stage: str = "green"
    elapsed: int = 0
    duration: int = 20
    red_age: list = field(default_factory=lambda: [0] * 4)
    priorities: list = field(default_factory=lambda: [0.0] * 4)
    walk_seconds: int = WALK
    decision: dict = field(default_factory=dict)
    crossing: list = field(default_factory=list)
    pedestrians: dict = field(default_factory=lambda: {d: deque() for d in DIRECTIONS})
    ped_active: dict = field(default_factory=dict)
    ped_served: int = 0
    ped_wait_sum: int = 0
    processed: int = 0


def phase_for(direction, turn):
    return (0 if direction in ("N", "S") else 1) + (2 if turn == "left" else 0)


def destination(direction, turn):
    if turn == "left":
        return LEFT[direction]
    if turn == "right":
        return RIGHT[direction]
    return {"N": "S", "S": "N", "E": "W", "W": "E"}[direction]


def conditions(node, direction, t):
    q = node.queues[direction]
    n = len(q)
    return {"queue": n, "density": min(1.0, n / max(1, node.lanes[direction] * 25)),
            "wait": sum(max(0, t - v.born) for v in q) / max(1, n),
            "oldest": max((t - v.born for v in q), default=0),
            "arrival": sum(node.arrivals[direction]) * 60 / max(1, len(node.arrivals[direction]))}


class Simulation:
    def __init__(self, adaptive=False, settings=None):
        self.adaptive = adaptive
        self.settings = settings or Settings()
        self.nodes = [Junction(), Junction()]
        self.transit = []
        self.processed = self.exited = self.wait_sum = self.max_queue = self.queue_sum = self.samples = 0
        self.history, self.decisions, self.traffic_records = [], [], []
        self.last_metrics = {}
        self.forecasts = [DemandForecast() for _ in self.nodes]
        self.alerts = AlertMonitor()
        self.recommendations = []
        self.congested_seconds = self.max_wait_observed = self.generated = 0
        for node in self.nodes:
            node.walk_seconds = self.settings.pedestrian
            node.duration = min(self.settings.max_green, max(self.settings.min_green, 20))
            node.decision = {"phase": 0, "direction": "North / South", "score": 0,
                             "duration": 20, "reason": "Initial compatible through phase", "time": 0}

    def phase_info(self, node, p, t):
        ds = PHASES[p]
        cs = [conditions(node, d, t) for d in ds]
        eligible = [v for d in ds for v in (islice(node.queues[d], 1) if node.lanes[d] == 1 else node.queues[d])
                    if phase_for(d, v.turn) == p and node.lanes[d] > 0]
        # Queue and wait refer to the requested movement. Density describes its approach.
        count = len(eligible)
        wait = sum(max(0, t - v.born) for v in eligible) / max(1, count)
        density = sum(c["density"] for c in cs) / 2
        rate = sum(c["arrival"] for c in cs) / 2
        for d in ds:
            recent = list(node.arrivals[d])
            if len(recent) >= 10:
                half = len(recent)//2
                rate += max(0, sum(recent[half:])/len(recent[half:])-sum(recent[:half])/half)*15
        # Downstream platoons already on the corridor inform the arrival term.
        index = next(i for i, n in enumerate(self.nodes) if n is node)
        inbound = sum(1 for due, dest, direction, v in self.transit
                      if dest == index and direction in ds and t <= due <= t + 8
                      and phase_for(direction, v.turn) == p)
        rate += inbound * 60 / 8 / 2
        score = (0.35 * min(1, count / 30) + 0.30 * min(1, wait / 60)
                 + 0.25 * density + 0.10 * min(1, rate / 40))
        return {"score": round(score, 4), "queue": count, "wait": round(wait, 1),
                "density": round(density * 100, 1), "arrival": round(rate, 1),
                "oldest": max((t - v.born for v in eligible), default=0)}

    def choose(self, node, t):
        infos = [self.phase_info(node, p, t) for p in range(4)]
        node.priorities = [v["score"] for v in infos]
        if not self.adaptive:
            return (node.phase + 1) % 4, "Fixed rotation"
        emergency = [(t - v.born, p) for p in range(4) for d in PHASES[p]
                     if node.lanes[d] for v in node.queues[d]
                     if v.emergency and phase_for(d, v.turn) == p]
        if emergency:
            return max(emergency)[1], "Emergency vehicle awaiting passage"
        index = next(i for i, n in enumerate(self.nodes) if n is node)
        incoming = [(due-t, v) for due, dest, d, v in self.transit if dest == index and v.emergency]
        if incoming:
            direction = 'W' if index == 1 else 'E'
            return phase_for(direction, 'straight'), 'Preparing downstream emergency corridor'
        ped = [(t-born, 0 if d in ('E', 'W') else 1) for d in DIRECTIONS
               for born, count in node.pedestrians[d] if count]
        if ped and max(ped)[0] >= self.settings.max_wait // 2:
            return max(ped)[1], 'Pedestrian waiting-time protection'
        active = [p for p in range(4) if infos[p]["queue"]]
        if active:
            overdue = [p for p in active if infos[p]["oldest"] >= self.settings.max_wait or node.red_age[p] >= self.settings.max_wait]
            if overdue:
                return max(overdue, key=lambda p: (infos[p]["oldest"], node.red_age[p])), "Waiting-time protection"
            def network_score(p):
                downstream = self.nodes[1-index]
                direction = 'W' if index == 0 else 'E'
                pressure = len(downstream.queues[direction])/max(1, downstream.lanes[direction]*25)
                corridor = any(destination(d, v.turn) == ('E' if index == 0 else 'W')
                               for d in PHASES[p] for v in node.queues[d] if phase_for(d, v.turn) == p)
                return infos[p]['score'] - (min(1, pressure)*.4 if corridor else 0)
            chosen = max(active, key=lambda p: (network_score(p), node.red_age[p]))
            return chosen, ('Network priority with downstream capacity' if network_score(chosen) < infos[chosen]['score']
                            else 'Highest weighted traffic priority with network coordination')
        return (node.phase + 1) % 4, "No queued demand, rotating to next phase"

    def advance_signal(self, node, t, index):
        node.priorities = [self.phase_info(node, p, t)["score"] for p in range(4)]
        for p in range(4):
            node.red_age[p] = 0 if node.stage == "green" and node.phase == p else node.red_age[p] + 1
        node.elapsed += 1
        if node.stage == "green":
            interrupt = False
            if self.adaptive and node.elapsed >= max(self.settings.min_green, node.walk_seconds + self.settings.clearance + 1):
                next_phase, reason = self.choose(node, t)
                interrupt = next_phase != node.phase and reason in ("Emergency vehicle awaiting passage", "Waiting-time protection", "Pedestrian waiting-time protection", 'Preparing downstream emergency corridor')
            protected = any(t < p['clearUntil'] for p in node.ped_active.values())
            if (node.elapsed >= node.duration or interrupt) and not protected:
                node.stage, node.elapsed = "yellow", 0
        elif node.stage == "yellow" and node.elapsed >= self.settings.yellow:
            node.stage, node.elapsed = "all-red", 0
        elif node.stage == "all-red" and node.elapsed >= self.settings.all_red:
            p, reason = self.choose(node, t)
            info = self.phase_info(node, p, t)
            minimum = max(self.settings.min_green, node.walk_seconds + self.settings.clearance + 1) if p < 2 else self.settings.min_green
            duration = int(np.clip(round(self.settings.min_green + (self.settings.max_green-self.settings.min_green)*info['score']), minimum, self.settings.max_green)) if self.adaptive else min(self.settings.max_green, max(minimum, 20 if p < 2 else 10))
            node.phase, node.stage, node.elapsed, node.duration = p, "green", 0, duration
            direction = max(PHASES[p], key=lambda d: sum(
                1 + max(0, t - v.born) / 60 for v in node.queues[d] if phase_for(d, v.turn) == p))
            node.decision = {**info, "phase": p, "approach": direction,
                             "direction": {"N":"North","S":"South","E":"East","W":"West"}[direction],
                             "phaseName": PHASE_NAMES[p], "duration": duration,
                             "reason": reason, "time": t, "junction": index + 1}
            self.decisions.append(node.decision.copy())

    def discharge(self, node, t, index):
        if node.stage != "green":
            return
        p = node.phase
        for d in PHASES[p]:
            lanes = node.lanes[d]
            q = node.queues[d]
            # One vehicle per open lane per second. Left turns use a dedicated
            # lane when available. Right turns wait for pedestrian clearance.
            left_slots = 1 if lanes >= 2 and p >= 2 else 0
            capacity = left_slots if p >= 2 and lanes >= 2 else (lanes - 1 if p < 2 and lanes >= 2 else lanes)
            for slot in range(max(0, capacity)):
                pos = None
                for j, v in enumerate(q):
                    if lanes == 1 and j > 0:
                        break
                    if phase_for(d, v.turn) != p:
                        continue
                    if v.turn == "right" and node.elapsed < node.walk_seconds + self.settings.clearance:
                        break
                    if v.turn == 'right' and any(t < p['clearUntil'] for p in node.ped_active.values()):
                        break
                    pos = j
                    if v.emergency:
                        break
                    # A vehicle cannot pass another vehicle in the same lane.
                    break
                if pos is None:
                    break
                v = q[pos]
                out = destination(d, v.turn)
                if ((index == 0 and out == 'E') or (index == 1 and out == 'W')) and v.destination != index:
                    downstream = self.nodes[1-index]
                    incoming = 'W' if index == 0 else 'E'
                    in_flight = sum(1 for _, dest, direction, _ in self.transit if dest == 1-index and direction == incoming)
                    if len(downstream.queues[incoming]) + in_flight >= downstream.lanes[incoming]*25:
                        break
                del q[pos]
                wait = max(0, t - v.born)
                self.wait_sum += wait
                self.max_wait_observed = max(self.max_wait_observed, wait)
                self.processed += 1
                node.processed += 1
                lane = (0 if p >= 2 else slot + 1) if lanes >= 2 else 0
                node.crossing.append({"id": v.id, "direction": d, "turn": v.turn, "kind": v.kind, "lane": lane,
                                      "start": t, "emergency": v.emergency})
                if (index == 0 and out == "E") or (index == 1 and out == "W"):
                    incoming = "W" if index == 0 else "E"
                    self.transit.append((t + 8, 1 - index, incoming, Vehicle(v.id, v.kind, 'straight' if v.emergency else v.turn, t + 8, v.emergency, v.destination)))
                else:
                    self.exited += 1

    def step(self, t, arrivals, lanes, walk_seconds, pedestrian_requests=()):
        pending = []
        for due, dest, direction, v in self.transit:
            if due <= t:
                self.nodes[dest].queues[direction].append(v)
            else:
                pending.append((due, dest, direction, v))
        self.transit = pending
        for index, direction, count in pedestrian_requests:
            self.nodes[index].pedestrians[direction].append((t, count))
        for i, node in enumerate(self.nodes):
            node.lanes, node.walk_seconds = lanes[i].copy(), walk_seconds[i]
            node.ped_active = {d: p for d, p in node.ped_active.items() if t < p['clearUntil']}
            if node.stage == 'green' and node.phase < 2 and node.elapsed == 0:
                compatible = ('E', 'W') if node.phase == 0 else ('N', 'S')
                for d in compatible:
                    count = 0
                    while node.pedestrians[d]:
                        born, n = node.pedestrians[d].popleft()
                        count += n
                        node.ped_wait_sum += (t-born)*n
                    if count:
                        node.ped_served += count
                        node.ped_active[d] = {'count': count, 'walkUntil': t+node.walk_seconds,
                                             'clearUntil': t+node.walk_seconds+self.settings.clearance}
            node.crossing = [v for v in node.crossing if t - v["start"] < 3]
            for d in DIRECTIONS:
                incoming = arrivals[i][d]
                node.arrivals[d].append(len(incoming))
                for v in incoming:
                    item = Vehicle(v.id, v.kind, v.turn, t, v.emergency, v.destination)
                    if v.emergency:
                        # Queued traffic yields to an ambulance before the stop line.
                        node.queues[d].appendleft(item)
                    else:
                        node.queues[d].append(item)
            self.discharge(node, t, i)
            self.advance_signal(node, t, i)
            arrived = sum(len(arrivals[i][d]) for d in DIRECTIONS)
            served = sum(v['start'] == t for v in node.crossing)
            self.forecasts[i].update(t, arrived, sum(len(q) for q in node.queues.values()), served, self.settings.prediction_interval)
        monitor_nodes = []
        for node in self.nodes:
            cs = {d: conditions(node, d, t) for d in DIRECTIONS}
            monitor_nodes.append({'queues': {d: c['queue'] for d, c in cs.items()},
                                  'wait': {d: c['wait'] for d, c in cs.items()},
                                  'density': {d: c['density']*100 for d, c in cs.items()}, 'lanes': node.lanes})
        self.recommendations = self.alerts.update(t, monitor_nodes, self.transit)
        queue = sum(len(q) for n in self.nodes for q in n.queues.values())
        self.max_queue = max(self.max_queue, queue)
        self.queue_sum += queue
        self.samples += 1
        self.generated += sum(len(arrivals[i][d]) for i in range(2) for d in DIRECTIONS)
        self.congested_seconds += int(queue >= 50)
        self.last_metrics = {"waiting": round(self.wait_sum / max(1, self.processed), 2),
                             "processed": self.processed, "throughput": self.exited,
                             "maxQueue": self.max_queue, "avgQueue": round(self.queue_sum / self.samples, 2),
                             "queue": queue, "duration": self.samples, 'maxWait': self.max_wait_observed,
                             'generated': self.generated, 'congestionSeconds': self.congested_seconds,
                             'pedestrians': sum(n.ped_served for n in self.nodes),
                             'pedestrianWait': round(sum(n.ped_wait_sum for n in self.nodes)/max(1, sum(n.ped_served for n in self.nodes)), 1)}
        if t % 5 == 0:
            self.history.append({"time": t + 1, **self.last_metrics})
            for index, node in enumerate(self.nodes):
                for direction in DIRECTIONS:
                    self.traffic_records.append({"time": t + 1, "junction": index + 1,
                                                "direction": direction, **conditions(node, direction, t + 1)})

    def snapshot(self, t):
        nodes = []
        for node in self.nodes:
            cs = {d: conditions(node, d, t) for d in DIRECTIONS}
            prediction = {}
            for d, c in cs.items():
                hist = node.arrivals[d]
                rate = sum(hist) / max(1, len(hist))
                recent = list(hist)
                half = max(1, len(recent) // 2)
                trend = (sum(recent[half:]) / max(1, len(recent[half:])) - sum(recent[:half]) / half) / max(1, half)
                green_share = node.lanes[d] * 0.25
                predicted = max(0, round(c["queue"] + 30 * (rate + 15 * trend - green_share)))
                risk = "Severe" if predicted >= 50 else "High" if predicted >= 25 else "Moderate" if predicted >= 10 else "Low"
                prediction[d] = {"current": c["queue"], "predicted": predicted, "risk": risk,
                                 "adjustment": "Extend next compatible green" if predicted >= 25 else "Maintain current plan"}
            nodes.append({"phase": node.phase, "stage": node.stage, "elapsed": node.elapsed,
                          "duration": node.duration, "priority": node.priorities, "decision": node.decision,
                          "lanes": node.lanes, "arrivalRates": {d: round(c["arrival"], 1) for d, c in cs.items()},
                          "queues": {d: c["queue"] for d, c in cs.items()},
                          "throughput": node.processed,
                          "density": {d: round(c["density"] * 100, 1) for d, c in cs.items()},
                          "congestion": {d: dict(zip(('score', 'level'), congestion(
                              c['density'] * 100, c['queue'], c['wait'], c['arrival'] / 60,
                              max(.1, node.lanes[d] * .25)))) for d, c in cs.items()},
                          "wait": {d: round(c["wait"], 1) for d, c in cs.items()},
                          "vehicles": {d: [{"id": v.id, "kind": v.kind, "turn": v.turn, "emergency": v.emergency}
                                           for v in islice(node.queues[d], 8)] for d in DIRECTIONS},
                          "crossing": [{**v, "progress": min(1, (t - 1 - v["start"]) / 3)} for v in node.crossing],
                          "prediction": prediction, "walk": any(p['walkUntil'] > t for p in node.ped_active.values()),
                          'pedestrian': {'waiting': {d: sum(n for _, n in node.pedestrians[d]) for d in DIRECTIONS},
                              'oldest': max((t-born for q in node.pedestrians.values() for born, _ in q), default=0),
                              'active': {d: {'walk': max(0, p['walkUntil']-t), 'clearance': max(0, p['clearUntil']-t)} for d, p in node.ped_active.items()}},
                          "walkSeconds": node.walk_seconds})
        transit = [{"id": v.id, "kind": v.kind, "emergency": v.emergency, "destination": dest,
                    "direction": direction, "progress": min(1, max(0, (t - 1 - (due - 8)) / 8))}
                   for due, dest, direction, v in self.transit]
        recommendations = []
        for item in self.recommendations:
            entry = dict(item)
            i = int(item['location'][9:11])-1
            d = item['location'][-1]
            node = self.nodes[i]
            entry['implemented'] = (self.adaptive and item['action'] == 'Review compatible green allocation'
                                    and node.stage == 'green' and d in PHASES[node.phase] and node.lanes[d] > 0)
            recommendations.append(entry)
        for i, node in enumerate(self.nodes):
            if any(node.pedestrians[d] for d in DIRECTIONS):
                recommendations.append({'location': f'Junction 0{i+1}', 'priority': 'Moderate', 'action': 'Serve waiting pedestrian requests',
                                        'reason': 'Pedestrians are waiting for a compatible phase', 'implemented': bool(node.ped_active)})
        return {"nodes": nodes, "transit": transit, "metrics": self.last_metrics, "history": self.history[-120:],
                'forecasts': [f.latest for f in self.forecasts], 'alerts': list(self.alerts.items.values()),
                'recommendations': recommendations[:16]}


class PairedSimulation:
    def __init__(self, seed=42, volume=1.0, scenario="random", settings=None):
        self.seed, self.volume, self.scenario = seed, volume, scenario
        self.scenario_started = 0
        self.settings = settings or Settings()
        self.settings.validate()
        self.city = CityTraffic(seed, scenario, (self.settings.moderate_score, self.settings.high_score, self.settings.severe_score))
        self.rng = np.random.default_rng(seed)
        self.fixed, self.smart = Simulation(settings=self.settings), Simulation(True, self.settings)
        self.fixed.nodes[0].elapsed = self.smart.nodes[0].elapsed = 8
        self.time, self.next_id = 0, 0
        self.lanes = [dict.fromkeys(DIRECTIONS, 2) for _ in range(2)]
        self.walk_seconds = [self.settings.pedestrian]*2
        self.paused, self.speed = False, 1
        self.runtime_error = None
        self.pending = []
        self.ped_pending = []
        self.emergencies = {}
        self.rejected = 0
        self.intervention = None
        if scenario in ('blockage', 'accident', 'multiple'):
            self.lanes[0]["W"] = 1
            self.lanes[1]["W"] = 1
        if scenario in ('accident', 'multiple'):
            self.lanes[1]['E'] = 0
        if scenario in ('pedestrian', 'multiple'):
            self.walk_seconds = [min(max(10, self.settings.pedestrian), self.settings.max_green-self.settings.clearance-1)]*2
        if scenario in ('emergency', 'multiple'):
            self.inject(0, "W")

    def vehicle(self, kind, turn, emergency=False):
        self.next_id += 1
        # Split a subset of the sampled classes without changing the arrival RNG.
        if kind == "car" and self.next_id % 11 == 0:
            kind = "rickshaw"
        elif kind == "truck" and self.next_id % 5 == 0:
            kind = "van"
        return Vehicle(self.next_id, kind, turn, self.time, emergency)

    def inject(self, intersection, direction, kind='ambulance', target=None):
        turn = 'straight'
        if target is not None:
            exit_direction = ('E' if intersection == 0 else 'W') if target != intersection else None
            if exit_direction:
                turn = next((turn for turn in ('straight', 'left', 'right') if destination(direction, turn) == exit_direction), None)
                if turn is None:
                    raise ValueError('This approach cannot reach the selected destination without a U-turn.')
            elif destination(direction, turn) == ('E' if intersection == 0 else 'W'):
                turn = 'left'
        v = self.vehicle(kind, turn, True)
        v.destination = target
        self.pending.append((intersection, direction, v))
        self.emergencies[v.id] = {'id': v.id, 'kind': kind, 'origin': intersection, 'approach': direction,
                                  'destination': target, 'created': self.time, 'status': 'Requested', 'route': [intersection] + ([target] if target is not None and target != intersection else [])}
        return v.id

    def request_pedestrian(self, intersection, direction, count):
        self.ped_pending.append((intersection, direction, count))

    def apply_scenario(self, scenario):
        self.mark_intervention('Scenario: '+scenario)
        self.scenario, self.scenario_started = scenario, self.time
        self.city.scenario, self.city.scenario_started = scenario, self.time
        self.lanes = [dict.fromkeys(DIRECTIONS, 2) for _ in range(2)]
        self.walk_seconds = [self.settings.pedestrian]*2
        if scenario in ('blockage', 'accident', 'multiple'):
            self.lanes[0]['W'] = self.lanes[1]['W'] = 1
        if scenario in ('accident', 'multiple'): self.lanes[1]['E'] = 0
        if scenario in ('pedestrian', 'multiple'):
            self.walk_seconds = [min(max(10, self.settings.pedestrian), self.settings.max_green-self.settings.clearance-1)]*2
        if scenario in ('emergency', 'multiple'): self.inject(0, 'W')

    def mark_intervention(self, label):
        nodes = self.smart.nodes
        queue = sum(len(q) for n in nodes for q in n.queues.values())
        density = sum(conditions(n, d, self.time)['density']*100 for n in nodes for d in DIRECTIONS)/8
        wait = sum(conditions(n, d, self.time)['wait'] for n in nodes for d in DIRECTIONS)/8
        self.intervention = {'label': label, 'time': self.time, 'before': {'queue': queue, 'density': round(density, 1), 'wait': round(wait, 1)},
                             'peak': queue, 'recovery': None}

    def intervention_state(self):
        if not self.intervention: return None
        nodes = self.smart.nodes
        queue = sum(len(q) for n in nodes for q in n.queues.values())
        density = sum(conditions(n, d, self.time)['density']*100 for n in nodes for d in DIRECTIONS)/8
        wait = sum(conditions(n, d, self.time)['wait'] for n in nodes for d in DIRECTIONS)/8
        item = self.intervention
        item['peak'] = max(item['peak'], queue)
        if item['peak'] > item['before']['queue']+2 and queue <= item['before']['queue']+2 and item['recovery'] is None:
            item['recovery'] = self.time-item['time']
        return {**item, 'after': {'queue': queue, 'density': round(density, 1), 'wait': round(wait, 1)},
                'response': nodes[0].decision.get('reason')}

    def update_emergencies(self):
        if not self.emergencies: return
        locations = {}
        for i, node in enumerate(self.smart.nodes):
            for d, q in node.queues.items():
                for v in q:
                    if v.emergency: locations[v.id] = ('Waiting at junction', i)
            for v in node.crossing:
                if v['emergency']: locations[v['id']] = ('Crossing junction', i)
        for _, dest, _, v in self.smart.transit:
            if v.emergency: locations[v.id] = ('In transit', dest)
        for vid, event in self.emergencies.items():
            if event['status'] in ('Completed', 'Not admitted'): continue
            if vid in locations:
                event['status'], event['current'] = locations[vid]
                event['eta'] = max(0, (event.get('destination') != event.get('current')) * 8 +
                                   (0 if event['status'] == 'Crossing junction' else 5))
            elif self.time > event['created']:
                event.update(status='Completed', eta=0, completed=self.time)

    def tick(self):
        self.city.step(self.time, self.volume)
        arrivals = [{d: [] for d in DIRECTIONS} for _ in range(2)]
        for i in range(2):
            for j, d in enumerate(DIRECTIONS):
                base = (0.27, 0.22, 0.53, 0.45)[j]
                factor = 1 + 0.35 * math.sin(self.time / 35 + i + j)
                if self.scenario == 'heavy' or self.scenario == 'multiple':
                    factor *= 2.2
                elif self.scenario == 'unequal':
                    factor *= 2.8 if d == 'W' else .65
                elif self.scenario == "morning":
                    factor *= 1.8 if d in ("W", "E") else 0.9
                elif self.scenario == "evening":
                    factor *= 1.9 if d == "E" else 1.1
                elif self.scenario == "surge" and 30 <= self.time-self.scenario_started < 90:
                    factor *= 3
                count = self.rng.poisson(base * factor * self.volume)
                for _ in range(count):
                    kind = str(self.rng.choice(["car", "bus", "truck", "bike"], p=[.76, .07, .10, .07]))
                    turn = str(self.rng.choice(["straight", "left", "right"], p=[.65, .20, .15]))
                    arrivals[i][d].append(self.vehicle(kind, turn))
        for i, d, v in self.pending:
            arrivals[i][d].append(v)
        self.pending.clear()
        active = max(sum(len(q) for n in sim.nodes for q in n.queues.values()) + len(sim.transit) for sim in (self.fixed, self.smart))
        room = max(0, self.settings.max_vehicles-active)
        for i in range(2):
            for d in DIRECTIONS:
                incoming = arrivals[i][d]
                # Emergency requests take the available slots first.
                incoming.sort(key=lambda v: not v.emergency)
                self.rejected += max(0, len(incoming)-room)
                for v in incoming[room:]:
                    if v.emergency and v.id in self.emergencies:
                        self.emergencies[v.id]['status'] = 'Not admitted'
                arrivals[i][d] = incoming[:room]
                room = max(0, room-len(incoming))
        requests = self.ped_pending
        self.ped_pending = []
        interval = 3 if self.scenario in ('pedestrian', 'multiple') else 18
        if self.time % interval == 0:
            requests = requests + [(i, DIRECTIONS[(self.time//interval+i) % 4], 2 if self.scenario == 'pedestrian' else 1) for i in range(2)]
        for sim in (self.fixed, self.smart):
            sim.step(self.time, arrivals, self.lanes, self.walk_seconds, requests)
        self.time += 1
        self.update_emergencies()
        if self.time >= self.settings.duration:
            self.paused = True
        return arrivals

    def snapshot(self):
        f, s = self.fixed.snapshot(self.time), self.smart.snapshot(self.time)
        f['cityTraffic'] = self.city.snapshot('fixed', self.time, f['nodes'])
        s['cityTraffic'] = self.city.snapshot('smart', self.time, s['nodes'])
        fq, sq = f["metrics"].get("avgQueue", 0), s["metrics"].get("avgQueue", 0)
        return {"time": self.time, "seed": self.seed, "volume": self.volume, "scenario": self.scenario,
                "paused": self.paused, "speed": self.speed, "lanes": self.lanes,
                "fixed": f, "smart": s, "reduction": round((fq - sq) / fq * 100, 1) if fq else 0,
                'settings': vars(self.settings), 'emergencies': list(self.emergencies.values())[-30:],
                'intervention': self.intervention_state(), 'rejected': self.rejected, 'runtimeError': self.runtime_error}

    def export(self):
        rows = []
        for name, sim in (("fixed", self.fixed), ("adaptive", self.smart)):
            for row in sim.history:
                rows.append({"record": "sample", "strategy": name, "scenario": self.scenario, "seed": self.seed, **row})
            for decision in sim.decisions:
                rows.append({"record": "decision", "strategy": name, "scenario": self.scenario, "seed": self.seed, **decision})
            for record in sim.traffic_records:
                rows.append({"record": "traffic", "strategy": name, "scenario": self.scenario, "seed": self.seed, **record})
            rows.append({"record": "summary", "strategy": name, "scenario": self.scenario, "seed": self.seed,
                         "time": self.time, **sim.last_metrics})
        f, s = self.fixed.last_metrics, self.smart.last_metrics
        for metric in ("waiting", "maxWait", "throughput", "processed", "generated", "maxQueue", "avgQueue", "congestionSeconds", "pedestrians", "pedestrianWait", "duration"):
            a, b = f.get(metric, 0), s.get(metric, 0)
            delta = a - b if metric in ("waiting", "maxWait", "maxQueue", "avgQueue", "congestionSeconds", "pedestrianWait") else b - a
            rows.append({"record": "comparison", "metric": metric, "fixed": a, "adaptive": b,
                         "better": "adaptive" if delta > 0 else "fixed" if delta < 0 else "tie",
                         "improvementPercent": round(100 * delta / a, 2) if a else None,
                         "scenario": self.scenario, "time": self.time})
        a, b = f.get("avgQueue", 0), s.get("avgQueue", 0)
        rows.append({"record": "comparison", "metric": "congestionReduction", "fixed": a, "adaptive": b,
                     "better": "adaptive" if b < a else "fixed" if a < b else "tie",
                     "improvementPercent": round(100 * (a - b) / a, 2) if a else None,
                     "scenario": self.scenario, "time": self.time})
        for event in self.emergencies.values(): rows.append({'record': 'emergency', **event})
        for r in self.smart.recommendations: rows.append({'record': 'recommendation', **r})
        for i, forecast in enumerate(self.smart.forecasts):
            for h, values in forecast.latest.items(): rows.append({'record': 'forecast', 'junction': i+1, **values})
        return pd.DataFrame(rows).to_csv(index=False)
