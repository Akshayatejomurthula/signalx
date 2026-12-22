import unittest
from .city_traffic import congestion, CityTraffic, REGIONS
from .simulation import PairedSimulation
from .regional_mobility import RegionalMobility, RoadPath, MovingVehicle, MAX_VEHICLES, segment_geojson


class CityTrafficTests(unittest.TestCase):
    def test_thresholds(self):
        self.assertEqual(congestion(0, 0, 0, 0, 1)[1], 'Low')
        self.assertEqual(congestion(100, 100, 100, 2, 1)[1], 'Severe')

    def test_reproducible_shared_arrivals(self):
        a, b = CityTraffic(42, 'random'), CityTraffic(42, 'random')
        for t in range(20):
            a.step(t, 2)
            b.step(t, 2)
        for mode in ('fixed', 'smart'):
            for name in REGIONS:
                self.assertEqual(a.queues[mode][name].queue, b.queues[mode][name].queue)
                self.assertEqual(a.queues[mode][name].served, b.queues[mode][name].served)

    def test_city_snapshot_and_lane_restriction(self):
        sim = PairedSimulation(scenario='blockage')
        sim.tick()
        for mode in ('fixed', 'smart'):
            city = sim.snapshot()[mode]['cityTraffic']
            self.assertEqual(set(city), set(REGIONS) | {'Kommadi'})
            self.assertTrue(city['Kommadi']['laneRestriction'])
            self.assertTrue(all(0 <= x['score'] <= 100 for x in city.values()))

    def test_red_signal_following_and_population_bound(self):
        path = RoadPath([[83.3, 17.8], [83.31, 17.8]])
        region = RegionalMobility([path], False, 0)
        region.stage, region.phase_start = 'red', 0
        for t in range(12):
            region.step(t, [(t*20+i, 'car') for i in range(20)])
            self.assertLessEqual(len(region.vehicles), MAX_VEHICLES)
            for v in region.vehicles:
                self.assertLessEqual(v.s, path.length*.5-v.length/2-1 + .01)
            for direction in (0, 1):
                lane = sorted((v for v in region.vehicles if v.direction == direction), key=lambda v: v.s)
                for back, front in zip(lane, lane[1:]):
                    self.assertGreaterEqual(front.s-back.s, (front.length+back.length)/2 + 1.99)

    def test_red_stops_approaching_vehicle(self):
        path = RoadPath([[83.3, 17.8], [83.31, 17.8]])
        region = RegionalMobility([path], False, 0)
        region.stage, region.phase_start = 'red', 0
        region.vehicles = [MovingVehicle(1, 'car', 0, 0, 0, path.length*.5-15, 8)]
        for t in range(8):
            region.step(t, [])
        vehicle = region.vehicles[0]
        self.assertLessEqual(vehicle.s, path.length*.5-vehicle.length/2-1 + .01)
        self.assertLess(vehicle.speed, 1)

    def test_segment_ids_match_map(self):
        sim = PairedSimulation()
        snapshot = sim.snapshot()['smart']['cityTraffic']
        ids = {str(f['properties']['segment']) for f in segment_geojson()['features'] if 'segment' in f['properties']}
        metrics = {key for region in snapshot.values() for key in region.get('segments', {})}
        self.assertEqual(ids, metrics)
