"""Simulation-derived forecasts, alerts and recommendations."""
from collections import deque
import math
import statistics

HORIZONS = (30, 60, 120)


class DemandForecast:
    def __init__(self):
        self.history = deque(maxlen=240)
        self.pending = []
        self.errors = {h: [0, 0.0, 0.0] for h in HORIZONS}
        self.total = 0
        self.latest = {}

    def update(self, t, arrivals, queue, service, interval=10):
        self.total += arrivals
        self.history.append(arrivals)
        remaining = []
        for due, horizon, predicted, start in self.pending:
            if t >= due:
                error = predicted - (self.total-start)
                stat = self.errors[horizon]
                stat[0] += 1
                stat[1] += abs(error)
                stat[2] += error*error
            else:
                remaining.append((due, horizon, predicted, start))
        self.pending = remaining
        recent = list(self.history)[-60:]
        rate = sum(recent)/max(1, len(recent))
        half = max(1, len(recent)//2)
        trend = (sum(recent[half:])/max(1, len(recent[half:]))-sum(recent[:half])/half)/half
        variance = statistics.pvariance(recent) if len(recent) > 1 else 0
        for h in HORIZONS:
            # Damp the observed trend over longer horizons.
            predicted = max(0, round(h*rate + trend*min(h, 30)**2/2))
            projected_queue = max(0, round(queue+predicted-service*h))
            count, absolute, squared = self.errors[h]
            self.latest[h] = {'horizon': h, 'current': queue, 'predicted': predicted,
                              'predictedQueue': projected_queue,
                              'congestion': 'Severe' if projected_queue >= 50 else 'High' if projected_queue >= 25 else 'Moderate' if projected_queue >= 10 else 'Low',
                              'confidence': round(max(0, min(1, len(recent)/60 / (1+math.sqrt(variance)/(rate+1))))*100),
                              'samples': count, 'mae': round(absolute/count, 2) if count else None,
                              'rmse': round(math.sqrt(squared/count), 2) if count else None}
            if t % interval == 0:
                self.pending.append((t+h, h, predicted, self.total))


class AlertMonitor:
    def __init__(self):
        self.items = {}
        self.previous = {}
        self.active_keys = set()

    def update(self, t, nodes, transit):
        active = {}
        recommendations = []
        for i, node in enumerate(nodes):
            for d in ('N', 'S', 'E', 'W'):
                q, wait, density = node['queues'][d], node['wait'][d], node['density'][d]
                previous = self.previous.get((i, d), q)
                self.previous[i, d] = q
                blocked = node['lanes'][d] == 0
                downstream = nodes[1-i]['queues']['W' if i == 0 else 'E'] if (i, d) in ((0, 'E'), (1, 'W')) else 0
                reasons = []
                if blocked: reasons.append(('Severe', 'Approach is closed', 'Inspect the blocked lane'))
                if q >= 25 or wait >= 60: reasons.append(('Severe', 'Long queue or extended waiting time', 'Review compatible green allocation'))
                elif q >= 10 and q-previous >= 3: reasons.append(('High', 'Queue is growing rapidly', 'Review upcoming green time'))
                if downstream >= 20: reasons.append(('High', 'Downstream queue may spill back', 'Meter release toward the downstream junction'))
                if density >= 80 and q >= 5: reasons.append(('High', 'Approach storage is nearly full', 'Check available downstream capacity'))
                for severity, reason, action in reasons:
                    key = f'{i}-{d}-{reason}'
                    old = self.items.get(key)
                    continuing = old and key in self.active_keys
                    item = {'id': key, 'location': f'Junction 0{i+1} · {d}', 'severity': severity,
                            'detected': old['detected'] if continuing else t,
                            'reason': reason, 'action': action, 'queue': q, 'wait': wait,
                            'status': old['status'] if continuing else 'Open'}
                    active[key] = item
                    recommendations.append({'location': item['location'], 'priority': severity,
                                            'action': action, 'reason': reason, 'implemented': False})
        self.active_keys = set(active)
        for key, item in self.items.items():
            if key not in active:
                item = {**item, 'status': 'Resolved'}
                active[key] = item
        # Keep a bounded history of resolved alerts.
        self.items = dict(list(active.items())[-200:])
        return recommendations[:12]

    def mark(self, key, status):
        if key not in self.items:
            return False
        self.items[key]['status'] = status
        return True
