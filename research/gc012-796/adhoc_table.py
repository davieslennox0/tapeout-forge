#!/usr/bin/env python3
"""Prints a flat D | N | status | elapsed_s table from a directory of result-D*-N*.json files -
for sparse, top-down, ad-hoc cell sets where aggregate.py's dense floor-proving logic doesn't
apply. A timeout is reported exactly as "TIMEOUT" (inconclusive), never folded into or confused
with "unsat" - that distinction is the whole point of this script.

Run: python3 research/gc012-796/adhoc_table.py <results_dir>
"""
import glob
import json
import os
import sys


def main():
    results_dir = sys.argv[1]
    rows = []
    for fp in sorted(glob.glob(os.path.join(results_dir, "result-D*-N*.json"))):
        with open(fp) as f:
            d = json.load(f)
        rows.append(d)
    rows.sort(key=lambda r: (r["D"], r["N"]))

    print("| D | N | status | elapsed (s) | C (buffered) | C (raw) | beats #796 (10976) |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        status = r["status"].upper() if r["status"] != "sat" else "SAT"
        elapsed = r.get("elapsed_s", "-")
        if r["status"] == "sat":
            print(f"| {r['D']} | {r['N']} | {status} | {elapsed} | {r['C_with_buffers']} | {r.get('C_raw','-')} | {r['C_with_buffers'] < 10976} |")
        else:
            note = " (inconclusive)" if r["status"] == "timeout" else ""
            print(f"| {r['D']} | {r['N']} | {status}{note} | {elapsed} | - | - | - |")

    any_sat = [r for r in rows if r["status"] == "sat"]
    if any_sat:
        best = min(any_sat, key=lambda r: r["C_with_buffers"])
        print(f"\nBest SAT so far: D={best['D']} N={best['N']} C_with_buffers={best['C_with_buffers']} "
              f"C_raw={best.get('C_raw')} beats #796={best['C_with_buffers'] < 10976}")

    any_timeout = [r for r in rows if r["status"] == "timeout"]
    if any_timeout:
        print(f"\n{len(any_timeout)} cell(s) timed out - inconclusive, NOT treated as UNSAT: "
              + ", ".join(f"D={r['D']} N={r['N']}" for r in any_timeout))


if __name__ == "__main__":
    main()
