"""Illustrative regional queues for mapped corridors, driven by simulated demand.

These are aggregate models, not measured traffic or surveyed signal timings.
Kommadi uses the detailed junction simulation instead.
"""
from collections import deque
import math
import numpy as np
from .regional_mobility import RegionalMobility, load_paths, load_segments

REGIONS = {
    'Madhurawada': (1.05, 1.45, 65), 'PM Palem': (1.15, 1.55, 70),
    'Yendada': (.72, 1.20, 55), 'Rushikonda': (.95, 1.32, 60),
    'MVP Colony': (1.45, 1.75, 75), 'Seethammadhara': (1.55, 1.80, 75),
    'NAD Junction': (2.15, 1.65, 55), 'Gajuwaka': (2.30, 1.55, 45),
    'Dwaraka Nagar': (2.05, 1.60, 50),
}
THRESHOLDS = (25, 50, 75)


def level_for(score, thresholds=THRESHOLDS):
    return ('Low', 'Moderate', 'High', 'Severe')[sum(score > t for t in thresholds)]


def congestion(density, queue, wait, arrival, capacity):
    clamp = lambda v: max(0, min(1, v))
    score = 100 * (.40 * clamp(density / 100) + .25 * clamp(queue / 35)
                   + .20 * clamp(wait / 45) + .15 * clamp(arrival / max(.1, capacity)))
    score = round(score, 1)
    level = level_for(score)
    return score, level


def mobility_score(density, queue, wait, speed, arrival, capacity):
    clamp = lambda v: max(0, min(1, v))
    score = 100 * (.35*clamp(density/100) + .25*clamp(queue/25)
                   + .15*clamp(wait/30) + .10*clamp(arrival/max(.1, capacity))
                   + .15*clamp(1-speed/11))
    score = round(score, 1)
    return score, level_for(score)


class CityTraffic:
    def __init__(self, seed, scenario, thresholds=THRESHOLDS):
        self.rng = np.random.default_rng(seed ^ 0x5A17)
        self.scenario = scenario
        self.scenario_started = 0
        self.thresholds = thresholds
        paths = load_paths()
        self.segments = load_segments()
        self.queues = {mode: {name: RegionalMobility(paths.get(name, []), mode == 'smart', i*4)
                              for i, name in enumerate(REGIONS)} for mode in ('fixed', 'smart')}
        self.rates = {name: deque(maxlen=30) for name in REGIONS}
        self.next_ids = dict.fromkeys(REGIONS, 0)
        for t in range(-240, 0):
            self.step(t, 1)

    def step(self, t, volume):
        for i, (name, (base, capacity, storage)) in enumerate(REGIONS.items()):
            demand = base * volume * (1 + .22*math.sin(t/28 + i*1.3))
            if self.scenario in ('heavy', 'multiple'):
                demand *= 2.2
            elif self.scenario == 'unequal':
                demand *= 1.8 if i % 3 == 0 else .75
            elif self.scenario == 'morning':
                demand *= 1.35 if i % 3 != 1 else 1.05
            elif self.scenario == 'evening':
                demand *= 1.4 if i >= 4 else 1.1
            elif self.scenario == 'surge' and 30 <= t-self.scenario_started < 90:
                demand *= 2.2 if i % 2 == 0 else 1.3
            arrivals = int(self.rng.poisson(demand))
            self.rates[name].append(arrivals)
            kinds = ('car', 'car', 'car', 'car', 'bike', 'rickshaw', 'car', 'truck', 'van', 'bus')
            start = self.next_ids[name]
            vehicles = [(vid, kinds[(vid*7+i*3) % len(kinds)]) for vid in range(start, start+arrivals)]
            self.next_ids[name] += arrivals
            for mode in ('fixed', 'smart'):
                self.queues[mode][name].step(t, vehicles)

    def snapshot(self, mode, t, junctions):
        result = {}
        for name, (_, capacity, _) in REGIONS.items():
            rates = self.rates[name]
            region = self.queues[mode][name]
            arrival = sum(rates)/max(1, len(rates))
            score, level = mobility_score(region.last_density, region.queue, region.last_wait, region.last_speed, arrival, capacity)
            level = level_for(score, self.thresholds)
            segments = self.segment_snapshot(name, region)
            result[name] = {'queue': region.queue, 'wait': round(region.last_wait, 1),
                            'density': round(region.last_density, 1), 'speed': round(region.last_speed, 1),
                            'arrival': round(arrival*60, 1), 'score': score, 'level': level,
                            'flow': region.served, 'signal': region.stage, 'vehicles': region.display(),
                            'segments': segments,
                            'backlog': len(region.pending), 'unadmitted': region.dropped}
        # The detailed model supplies the Kommadi region and actual signal state.
        queues = sum(sum(n['queues'].values()) for n in junctions)
        wait_sum = sum(n['wait'][d]*n['queues'][d] for n in junctions for d in n['queues'])
        density = max((v for n in junctions for v in n['density'].values()), default=0)
        wait = wait_sum/max(1, queues)
        arrival = sum(sum(n['arrivalRates'].values()) for n in junctions)/60
        score, level = congestion(density, queues, wait, arrival, 8)
        level = level_for(score, self.thresholds)
        result['Kommadi'] = {'queue': queues, 'wait': round(wait, 1), 'density': round(density, 1),
                             'arrival': round(arrival*60, 1), 'score': score, 'level': level,
                             'laneRestriction': any(lanes < 2 for n in junctions for lanes in n['lanes'].values()),
                             'signal': ' · '.join(f"J{i+1}: {n['stage']} / {n['phaseName'] if 'phaseName' in n else n['decision'].get('phaseName', 'initial phase')}" for i, n in enumerate(junctions))}
        return result

    def segment_snapshot(self, name, region):
        segments = self.segments.get(name, [])
        buckets = {s['id']: [] for s in segments}
        lookup = {(s['route'], int(s['start']//100)): s for s in segments}
        for v in region.vehicles:
            path = region.paths[v.route]
            distance = min(path.length-.001, max(0, v.s if v.direction == 0 else path.length-v.s))
            segment = lookup.get((v.route, int(distance//100)))
            if segment:
                buckets[segment['id']].append(v)
        result = {}
        for segment in segments:
            vehicles = buckets[segment['id']]
            length = max(1, segment['end']-segment['start'])
            density = min(100, 100*len(vehicles)/(2*length/7.5))
            stopped = [v for v in vehicles if v.speed < 2]
            wait = sum(v.wait for v in stopped)/max(1, len(stopped))
            speed = sum(v.speed for v in vehicles)/max(1, len(vehicles))
            flow = sum(v.speed for v in vehicles)/length
            score, level = mobility_score(density, len(stopped), wait, speed, flow, 1.3) if vehicles else (0, 'Low')
            level = level_for(score, self.thresholds)
            result[str(segment['id'])] = {'score': score, 'level': level, 'density': round(density, 1),
                                          'queue': len(stopped), 'wait': round(wait, 1),
                                          'speed': round(speed, 1), 'arrival': round(flow*60, 1),
                                          'signal': region.stage if segment['start'] <= region.paths[segment['route']].length*.5 < segment['end'] else None}
        return result
