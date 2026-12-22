import unittest
from .simulation import PairedSimulation, DIRECTIONS, SCENARIOS, phase_for, YELLOW, ALL_RED


class SimulationTests(unittest.TestCase):
    def test_reproducible(self):
        a, b = PairedSimulation(42), PairedSimulation(42)
        for _ in range(300):
            a.tick()
            b.tick()
        self.assertEqual(a.snapshot(), b.snapshot())

    def test_signal_bounds_and_metrics(self):
        sim = PairedSimulation(17, 2)
        for _ in range(1200):
            sim.tick()
            for mode in (sim.fixed, sim.smart):
                for node in mode.nodes:
                    self.assertTrue(10 <= node.duration <= 60)
                    self.assertIn(node.stage, ("green", "yellow", "all-red"))
                    self.assertTrue(all(len(node.queues[d]) >= 0 for d in DIRECTIONS))
        self.assertGreater(sim.smart.processed, 0)
        self.assertGreater(sim.fixed.exited, 0)
        self.assertIn("adaptive", sim.export())

    def test_closed_lanes_do_not_discharge(self):
        sim = PairedSimulation()
        for lanes in sim.lanes:
            for direction in DIRECTIONS:
                lanes[direction] = 0
        for _ in range(60):
            sim.tick()
        self.assertEqual(sim.smart.processed, 0)
        self.assertEqual(sim.fixed.processed, 0)

    def test_protected_movements_and_clearance(self):
        sim = PairedSimulation(9, 1.5)
        previous = [(n.stage, n.phase, n.elapsed) for n in sim.smart.nodes]
        for _ in range(250):
            t = sim.time
            sim.tick()
            for i, n in enumerate(sim.smart.nodes):
                stage, phase, elapsed = previous[i]
                for v in n.crossing:
                    if v["start"] == t:
                        self.assertEqual(stage, "green")
                        self.assertEqual(phase_for(v["direction"], v["turn"]), phase)
                        if v["turn"] == "right":
                            self.assertGreaterEqual(elapsed, n.walk_seconds + 3)
                if stage == "yellow" and n.stage == "all-red":
                    self.assertGreaterEqual(elapsed + 1, YELLOW)
                if stage == "all-red" and n.stage == "green":
                    self.assertGreaterEqual(elapsed + 1, ALL_RED)
                previous[i] = (n.stage, n.phase, n.elapsed)

    def test_scenarios_emergency_and_report(self):
        for scenario in SCENARIOS:
            sim = PairedSimulation(42, scenario=scenario)
            for _ in range(45):
                sim.tick()
            self.assertEqual(sim.fixed.samples, sim.smart.samples)
            self.assertEqual(sim.snapshot()["scenario"], scenario)
        sim = PairedSimulation(scenario="emergency")
        seen = False
        for _ in range(180):
            sim.tick()
            seen |= any(v["emergency"] for n in sim.smart.nodes for v in n.crossing)
        self.assertTrue(seen)
        report = sim.export()
        for label in ("comparison", "decision", "traffic", "congestionReduction"):
            self.assertIn(label, report)


if __name__ == "__main__":
    unittest.main()
