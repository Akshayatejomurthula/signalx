import importlib.util
import unittest

from .sumo_network import NETWORK, binary
from .sumo_service import SumoPair


@unittest.skipUnless(binary('sumo') and NETWORK.exists()
                     and importlib.util.find_spec('traci')
                     and importlib.util.find_spec('pyproj'),
                     'Optional SUMO installation and generated network required')
class SumoIntegrationTest(unittest.TestCase):
    def test_paired_run_and_incident(self):
        pair = SumoPair()
        try:
            pair.start(42, 'blockage', 1)
            pair.inject(0, 'W')
            for _ in range(22):
                pair.step()
            self.assertTrue(pair.running)
            self.assertEqual(set(pair.data), {'fixed', 'smart'})
            self.assertTrue(pair.data['smart']['vehicles'])
            self.assertTrue(pair.data['smart']['signals'])
            self.assertTrue(pair.decisions)
            self.assertTrue(all(10 <= d['green'] <= 60 for d in pair.decisions))
            if pair.incident_lane:
                for conn in pair.connections.values():
                    self.assertIn('passenger', conn.lane.getDisallowed(pair.incident_lane))
            self.assertTrue(pair.network()['features'])
        finally:
            pair.close()


if __name__ == '__main__':
    unittest.main()
