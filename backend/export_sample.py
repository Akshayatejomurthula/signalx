"""Export the same external arrival stream supplied to both strategies."""
import argparse
import csv
from pathlib import Path
from .simulation import PairedSimulation, SCENARIOS, DIRECTIONS


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=300)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--scenario", choices=SCENARIOS, default="random")
    parser.add_argument("--output", default="datasets/traffic-arrivals-seed42.csv")
    args = parser.parse_args()
    if args.seconds < 1 or args.seed < 0:
        parser.error("Seconds must be positive and seed must be nonnegative.")
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    simulation = PairedSimulation(seed=args.seed, scenario=args.scenario)
    count = 0
    with output.open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(["time_seconds", "junction", "approach", "vehicle_id",
                         "vehicle_type", "movement", "emergency", "scenario", "seed"])
        for t in range(args.seconds):
            arrivals = simulation.tick()
            for junction, approaches in enumerate(arrivals, 1):
                for direction in DIRECTIONS:
                    for vehicle in approaches[direction]:
                        writer.writerow([t, junction, direction, vehicle.id, vehicle.kind,
                                         vehicle.turn, int(vehicle.emergency), args.scenario, args.seed])
                        count += 1
    print(f"Exported {count} external arrivals to {output}")


if __name__ == "__main__":
    main()
