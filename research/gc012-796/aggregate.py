#!/usr/bin/env python3
"""Aggregates the per-(D,N) matrix-job results (one result-D{D}-N{N}.json per cell, written by
sat_depth_bounded.py --single-check) into the final D/minN/cost table. Treats "sat", "unsat",
"timeout" and "missing" (no artifact at all - e.g. the runner itself died) as distinct outcomes -
a missing or timed-out cell below the found minimum means the floor is NOT proven, and this says
so plainly rather than quietly treating silence as UNSAT.

Run: python3 research/gc012-796/aggregate.py <results_dir> [--n-range 4:49] [--d-list 3,4,5,6]
"""
import argparse
import glob
import json
import os
import sys


def load_results(results_dir):
    cells = {}  # (D, N) -> result dict
    for path in glob.glob(os.path.join(results_dir, "result-D*-N*.json")):
        with open(path) as f:
            r = json.load(f)
        cells[(r["D"], r["N"])] = r
    return cells


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("results_dir")
    ap.add_argument("--n-range", default="4:49", help="inclusive:exclusive N range that was swept")
    ap.add_argument("--d-list", default="3,4,5,6")
    args = ap.parse_args()

    lo_n, hi_n = (int(x) for x in args.n_range.split(":"))
    n_values = list(range(lo_n, hi_n))
    d_values = [int(x) for x in args.d_list.split(",")]

    cells = load_results(args.results_dir)

    rows = []
    any_bug = False
    for D in d_values:
        per_n = []
        for N in n_values:
            c = cells.get((D, N))
            per_n.append((N, c["status"] if c else "missing", c))
        bugs = [(N, c) for N, st, c in per_n if st == "encoding_bug"]
        if bugs:
            any_bug = True
            for N, c in bugs:
                print(f"!!! ENCODING BUG at D={D} N={N}: {c.get('detail')}", file=sys.stderr)

        sat_ns = [N for N, st, _ in per_n if st == "sat"]
        min_n = min(sat_ns) if sat_ns else None
        if min_n is None:
            tested = [st for _, st, _ in per_n]
            rows.append({"D": D, "min_n": None, "note": f"no SAT found in tested range "
                         f"N={lo_n}..{hi_n - 1} ({tested.count('unsat')} unsat, "
                         f"{tested.count('timeout')} timeout, {tested.count('missing')} missing)"})
            continue

        below = [(N, st) for N, st, _ in per_n if N < min_n]
        unresolved_below = [(N, st) for N, st in below if st != "unsat"]
        floor_proven = len(unresolved_below) == 0
        best = cells[(D, min_n)]
        rows.append({
            "D": D,
            "min_n": min_n,
            "reachable_gates": best["reachable_gates"],
            "true_depth": best["true_depth"],
            "C_with_buffers": best["C_with_buffers"],
            "C_raw": best.get("C_raw"),
            "netlistHex": best["netlistHex"],
            "nIn": best["nIn"], "nOut": best["nOut"],
            "floor_proven": floor_proven,
            "unresolved_below_min": unresolved_below,  # e.g. [(23, "timeout")] if N=23 never finished
            "beats_796_buffered": best["C_with_buffers"] < 10976,
        })

    print("\n| D | min gates (N) | depth | C (buffered) | C (raw) | beats #796 (10976) | floor proven |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        if r["min_n"] is None:
            print(f"| {r['D']} | - | - | - | - | - | {r['note']} |")
        else:
            proof = "yes (all N<min confirmed UNSAT)" if r["floor_proven"] else f"NO - unresolved: {r['unresolved_below_min']}"
            print(f"| {r['D']} | {r['reachable_gates']} | {r['true_depth']} | {r['C_with_buffers']} | {r['C_raw']} | {r['beats_796_buffered']} | {proof} |")

    out = {"rows": rows, "any_encoding_bug": any_bug, "n_range": [lo_n, hi_n], "d_list": d_values}
    with open(os.path.join(args.results_dir, "aggregated.json"), "w") as f:
        json.dump(out, f, indent=2)

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a") as f:
            f.write("## GC-012 depth-bounded exact synthesis - aggregated sweep\n\n")
            if any_bug:
                f.write("**ENCODING BUG DETECTED - see job logs. Do not trust any result below.**\n\n")
            f.write("| D | min gates (N) | depth | C (buffered) | C (raw) | beats #796 (10976) | floor proven |\n|---|---|---|---|---|---|---|\n")
            for r in rows:
                if r["min_n"] is None:
                    f.write(f"| {r['D']} | - | - | - | - | - | {r['note']} |\n")
                else:
                    proof = "yes" if r["floor_proven"] else f"NO - unresolved: {r['unresolved_below_min']}"
                    f.write(f"| {r['D']} | {r['reachable_gates']} | {r['true_depth']} | {r['C_with_buffers']} | {r['C_raw']} | {r['beats_796_buffered']} | {proof} |\n")

    if any_bug:
        sys.exit(1)


if __name__ == "__main__":
    main()
