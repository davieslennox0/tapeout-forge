#!/usr/bin/env python3
"""Runs sat_depth_bounded.py's single_check() with the Kissat404 backend instead of its default
Cadical153, by monkey-patching the module's PreferredSolver (which solve_one() takes as a plain
parameter already) - reuses 100% of the existing, already-validated encoding/extraction/
re-verification logic unmodified, so this file (not sat_depth_bounded.py itself) is the only new
thing, and it doesn't retrigger the other workflows that watch that shared file.

Run: python3 research/gc012-796/single_check_kissat.py --d 5 --n 23 --budget-seconds 20700 --out result-D5-N23-kissat.json
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sat_depth_bounded as sdb  # noqa: E402
from pysat.solvers import Kissat404  # noqa: E402

sdb.PreferredSolver = Kissat404

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--d", type=int, required=True)
    ap.add_argument("--n", type=int, required=True)
    ap.add_argument("--budget-seconds", type=int, required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    r = sdb.single_check(args.d, args.n, args.budget_seconds, args.out)
    r["solver"] = "Kissat404"
    import json
    with open(args.out, "w") as f:
        json.dump(r, f, indent=2)
