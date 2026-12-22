"""Optional paired SUMO simulation. The Python simulator remains the fallback."""
import math
import random
import subprocess
import uuid
from collections import defaultdict, deque
from pathlib import Path

import numpy as np

from .sumo_network import NETWORK, binary, build


class SumoPair:
    def __init__(self):
        self.connections = {}
        self.running = False
        self.time = 0
        self.data = {}
        self.error = None

    def close(self):
        for conn in self.connections.values():
            try:
                conn.close()
            except Exception:
                pass
        self.connections = {}
        self.running = False

    def start(self, seed=42, scenario='normal', volume=1):
        self.close()
        executable = binary('sumo')
        if not executable:
            raise RuntimeError('SUMO is not installed. Install backend/requirements-sumo.txt.')
        import traci
        import traci.constants as tc
        import sumolib
        if not NETWORK.exists():
            build()
        self.net = sumolib.net.readNet(str(NETWORK))
        self.seed, self.scenario, self.volume = int(seed), scenario, volume
        self.rng = np.random.default_rng(self.seed)
        self.time, self.serial = 0, 0
        self.phase, self.phase_started, self.decisions, self.signal_locations = {}, {}, [], {}
        self.emergency_ids = set()
        self.lane_seen, self.lane_arrivals = {}, defaultdict(lambda: deque(maxlen=30))
        self.stats, self.data, self.previous_edges = {}, {}, {}
        self.routes = self.make_routes()
        candidates = [e for e in self.net.getEdges() if e.getLaneNumber() >= 2 and e.allows('passenger')]
        self.incident_lane = None
        if candidates:
            def proximity(edge):
                lon, lat = self.net.convertXY2LonLat(*edge.getShape()[0])
                return (lon-83.35582)**2 + (lat-17.8249)**2
            self.incident_lane = min(candidates, key=proximity).getLanes()[0].getID()
        if not self.routes:
            raise RuntimeError('The imported map has no usable connected vehicle routes.')
        tag = uuid.uuid4().hex[:10]
        try:
            for mode in ('fixed', 'smart'):
                label = mode + tag
                traci.start([executable, '-n', str(NETWORK), '--seed', str(self.seed),
                             '--step-length', '1', '--no-step-log', 'true',
                             '--duration-log.disable', 'true', '--time-to-teleport', '300'],
                            label=label, doSwitch=False, stdout=subprocess.DEVNULL, numRetries=10)
                conn = traci.getConnection(label)
                self.connections[mode] = conn
                for kind, length, width in [('car', 4.2, 1.8), ('bus', 9, 2.5), ('truck', 6.5, 2.4),
                                            ('bike', 1.9, .7), ('rickshaw', 2.7, 1.3), ('van', 4.8, 2),
                                            ('ambulance', 5.5, 2.1)]:
                    conn.vehicletype.copy('DEFAULT_VEHTYPE', kind)
                    conn.vehicletype.setLength(kind, length)
                    conn.vehicletype.setWidth(kind, width)
                self.stats[mode] = {'exits': 0, 'maxQueue': 0, 'queueSum': 0, 'waitSeconds': 0, 'samples': 0}
                self.previous_edges[mode] = {}
                for i, route in enumerate(self.routes):
                    conn.route.add('route' + str(i), route)
                for tls in conn.trafficlight.getIDList():
                    conn.trafficlight.subscribe(tls, [tc.TL_RED_YELLOW_GREEN_STATE])
                    links = conn.trafficlight.getControlledLinks(tls)
                    if mode == 'smart':
                        for lane_id in {link[0] for group in links for link in group}:
                            conn.lane.subscribe(lane_id, [tc.LAST_STEP_VEHICLE_ID_LIST])
                    lane = next((link[0] for group in links for link in group), None)
                    if lane:
                        node = self.net.getLane(lane).getEdge().getToNode()
                        self.signal_locations[tls] = self.net.convertXY2LonLat(*node.getCoord())
            self.running = True
            self.error = None
            self.step()
        except Exception:
            self.close()
            raise

    def inject(self, junction=0, direction='N'):
        if not self.running:
            return
        target = (83.35582 + junction*.001, 17.8249)
        desired = {'N': 180, 'S': 0, 'E': 270, 'W': 90}[direction]
        def cost(item):
            _, route = item
            shape = self.net.getEdge(route[0]).getShape()
            a, b = shape[0], shape[-1]
            lon, lat = self.net.convertXY2LonLat(*b)
            angle = math.degrees(math.atan2(b[0]-a[0], b[1]-a[1])) % 360
            return math.hypot((lon-target[0])*106000, (lat-target[1])*111000) + 2*abs((angle-desired+180)%360-180)
        index, _ = min(enumerate(self.routes), key=cost)
        vid = 'ambulance' + str(len(self.emergency_ids))
        self.emergency_ids.add(vid)
        for conn in self.connections.values():
            conn.vehicle.add(vid, 'route'+str(index), typeID='ambulance', departLane='best')
            conn.vehicle.setColor(vid, (245, 245, 245, 255))

    def make_routes(self):
        rng = random.Random(self.seed)
        edges = [e for e in self.net.getEdges() if e.allows('passenger') and e.getLength() > 25]
        routes, seen = [], set()
        for _ in range(1600):
            if not edges:
                break
            edge = rng.choice(edges)
            route = [edge.getID()]
            for _ in range(rng.randint(1, 5)):
                options = [e for e in edge.getOutgoing() if e.allows('passenger') and e.getID() not in route]
                if not options:
                    break
                edge = rng.choice(options)
                route.append(edge.getID())
            if len(route) >= 2 and tuple(route) not in seen:
                seen.add(tuple(route))
                routes.append(route)
            if len(routes) >= 200:
                break
        return routes

    def adapt(self, conn):
        import traci.constants as tc
        for lane, values in (conn.lane.getAllSubscriptionResults() or {}).items():
            current = set(values.get(tc.LAST_STEP_VEHICLE_ID_LIST, ()))
            self.lane_arrivals[lane].append(len(current - self.lane_seen.get(lane, set())))
            self.lane_seen[lane] = current
        for tls in conn.trafficlight.getIDList():
            phase = conn.trafficlight.getPhase(tls)
            if self.phase.get(tls) == phase:
                continue
            self.phase[tls] = phase
            self.phase_started[tls] = self.time
            state = conn.trafficlight.getRedYellowGreenState(tls)
            # Preserve SUMO's yellow and clearance phases and its conflict plan.
            if not any(c in 'gG' for c in state) or any(c in 'yY' for c in state):
                continue
            links = conn.trafficlight.getControlledLinks(tls)
            lanes = {link[0] for i, group in enumerate(links) if i < len(state) and state[i] in 'gG'
                     for link in group}
            if not lanes:
                continue
            queue = sum(conn.lane.getLastStepHaltingNumber(lane) for lane in lanes)
            count = sum(conn.lane.getLastStepVehicleNumber(lane) for lane in lanes)
            waiting = sum(conn.lane.getWaitingTime(lane) for lane in lanes) / max(1, count)
            capacity = sum(max(1, self.net.getLane(lane).getLength() / 7.5) for lane in lanes)
            density = min(1, count / capacity)
            rate = sum(sum(self.lane_arrivals[lane])/max(1, len(self.lane_arrivals[lane])) for lane in lanes)
            arrival = min(1, rate / max(1, len(lanes) * .5))
            score = .35*min(1, queue/20) + .30*min(1, waiting/45) + .25*density + .10*arrival
            green = round(10 + 50*score)
            conn.trafficlight.setPhaseDuration(tls, green)
            self.decisions.append({'time': self.time, 'signal': tls, 'queue': queue,
                                   'score': round(score*100, 1), 'green': green})
        if self.emergency_ids:
            active = self.emergency_ids.intersection(conn.vehicle.getIDList())
            for vid in active:
                for tls, index, distance, state in conn.vehicle.getNextTLS(vid):
                    if distance > 60 or tls not in self.phase_started:
                        continue
                    elapsed = self.time - self.phase_started[tls]
                    phase_state = conn.trafficlight.getRedYellowGreenState(tls)
                    if any(c in 'yY' for c in phase_state):
                        continue
                    if state in 'rR' and elapsed >= 10:
                        conn.trafficlight.setPhaseDuration(tls, 1)
                    elif state in 'gG' and elapsed < 55:
                        conn.trafficlight.setPhaseDuration(tls, min(10, 60-elapsed))
        self.decisions = self.decisions[-30:]

    def step(self):
        if not self.running:
            return
        import traci.constants as tc
        factor = {'normal': 1, 'morning': 1.5, 'evening': 1.4, 'heavy': 2,
                  'unequal': 1.3, 'surge': 2 if 30 <= self.time < 90 else 1,
                  'blockage': 1.3, 'accident': 1.5, 'multiple': 2,
                  'pedestrian': 1, 'emergency': 1, 'random': 1.2}.get(self.scenario, 1)
        arrivals = min(30, int(self.rng.poisson(3 * max(.1, self.volume) * factor)))
        demand = [(int(self.rng.integers(len(self.routes))),
                   ('car', 'car', 'car', 'bike', 'rickshaw', 'bus', 'truck', 'van')[int(self.rng.integers(8))])
                  for _ in range(arrivals)]
        if self.time == 10 and self.scenario in ('emergency', 'multiple'):
            self.inject(0, 'W')
        for mode, conn in self.connections.items():
            if self.incident_lane and self.scenario in ('blockage', 'accident', 'multiple'):
                if self.time == 20:
                    conn.lane.setDisallowed(self.incident_lane, ['passenger'])
                elif self.time == 100:
                    conn.lane.setDisallowed(self.incident_lane, [])
            if mode == 'smart':
                self.adapt(conn)
            for i, (route, kind) in enumerate(demand):
                conn.vehicle.add('v' + str(self.serial+i), 'route'+str(route), typeID=kind,
                                 departLane='best', departSpeed='max')
            conn.simulationStep()
            for vid in conn.simulation.getDepartedIDList():
                conn.vehicle.subscribe(vid, [tc.VAR_POSITION, tc.VAR_ANGLE, tc.VAR_SPEED, tc.VAR_TYPE, tc.VAR_ROAD_ID])
            results = conn.vehicle.getAllSubscriptionResults() or {}
            vehicles, queue, edges = [], 0, {}
            stats = self.stats[mode]
            for vid, values in results.items():
                if tc.VAR_POSITION not in values:
                    continue
                x, y = values[tc.VAR_POSITION]
                speed, angle = values[tc.VAR_SPEED], values[tc.VAR_ANGLE]
                edge = values.get(tc.VAR_ROAD_ID, '')
                entry = edges.setdefault(edge, {'count': 0, 'stopped': 0, 'speedSum': 0})
                entry['count'] += 1
                entry['stopped'] += int(speed < .1)
                entry['speedSum'] += speed
                if speed < .1:
                    queue += 1
                lon, lat = self.net.convertXY2LonLat(x, y)
                r = math.radians(angle)
                nxt = self.net.convertXY2LonLat(x+math.sin(r)*speed, y+math.cos(r)*speed)
                vehicles.append({'id': vid, 'kind': values.get(tc.VAR_TYPE, 'car'),
                                 'position': [lon, lat], 'next': list(nxt), 'angle': angle, 'speed': speed})
            stats['exits'] += conn.simulation.getArrivedNumber()
            stats['maxQueue'] = max(stats['maxQueue'], queue)
            stats['queueSum'] += queue
            stats['waitSeconds'] += queue
            stats['samples'] += 1
            signals = []
            for tls, values in (conn.trafficlight.getAllSubscriptionResults() or {}).items():
                state = values.get(tc.TL_RED_YELLOW_GREEN_STATE, '')
                if tls in self.signal_locations:
                    signals.append({'id': tls, 'position': list(self.signal_locations[tls]), 'state': state})
            edge_metrics = {}
            for edge, entry in edges.items():
                try:
                    road = self.net.getEdge(edge)
                    capacity = max(1, road.getLength() * road.getLaneNumber() / 7.5)
                except KeyError:
                    continue
                density = min(100, 100 * entry['count'] / capacity)
                speed = entry['speedSum'] / entry['count']
                score = min(100, .55*density + .30*min(100, 100*entry['stopped']/capacity)
                            + .15*100*max(0, 1-speed/13.9))
                level = 'Severe' if score >= 75 else 'High' if score >= 50 else 'Moderate' if score >= 25 else 'Low'
                edge_metrics[edge] = {'level': level, 'density': round(density, 1), 'queue': entry['stopped']}
            self.data[mode] = {'vehicles': vehicles, 'signals': signals, 'edges': edge_metrics, 'metrics': {
                'exits': stats['exits'], 'maxQueue': stats['maxQueue'],
                'avgQueue': round(stats['queueSum']/stats['samples'], 1),
                'stoppedVehicleSeconds': stats['waitSeconds']}}
        self.serial += arrivals
        self.time += 1

    def snapshot(self):
        return {'running': self.running, 'time': self.time, 'error': self.error,
                'strategies': self.data, 'decisions': self.decisions[-8:]}

    def network(self):
        features = []
        for edge in self.net.getEdges():
            points = [self.net.convertXY2LonLat(*p) for p in edge.getShape()]
            if len(points) > 1:
                features.append({'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': points},
                                 'properties': {'id': edge.getID(), 'lanes': edge.getLaneNumber()}})
        return {'type': 'FeatureCollection', 'features': features}
