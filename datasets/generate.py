"""Deterministic synthetic context snapshots. Latent scenario supplies the label."""
import csv
import random
from pathlib import Path

rng = random.Random(526)
out = Path(__file__).resolve().parents[1] / "backend/src/main/resources/benchmark.csv"
with out.open("w", newline="") as f:
    w = csv.writer(f)
    w.writerow("time,label,velocity,amount_ratio,declines,new_beneficiary,new_device,region_jump".split(","))
    for i in range(800):
        suspicious = rng.random() < .19
        burst = rng.random() < (.58 if suspicious else .07)
        travel = rng.random() < (.38 if suspicious else .04)
        w.writerow([1700000000+i*65, int(suspicious), rng.randrange(4,10) if burst else rng.randrange(4),
                    round(rng.uniform(.2,7 if suspicious else 3.5) * (1.5 if burst else 1),2),
                    rng.randrange(2,5) if rng.random() < (.46 if suspicious else .04) else 0,
                    int(rng.random() < (.67 if suspicious else .21)),
                    int(travel or rng.random() < (.39 if suspicious else .08)),int(travel)])
