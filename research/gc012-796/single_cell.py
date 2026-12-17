#!/usr/bin/env python3
"""One (D,N) cell of sat_depth_bounded.py's encoding, unchanged, with a real time limit.

Scoring is raw C = N * D^3 (FabX PodMining convention, no buffers). A cell beats #796 when
raw C < 3000, i.e. N < 3000 / D^3.

Status: sat (extracted and re-verified on all 16 rows; exit 2), unsat, or timeout (solver
interrupted at --budget-seconds; exit 0). Exit 3 if a model fails re-simulation.
"""
import argparse
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sat_depth_bounded as sdb  # noqa: E402
from pysat.solvers import Cadical153, Kissat404  # noqa: E402

SOLVERS = {"cadical": Cadical153, "kissat": Kissat404}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--d", type=int, required=True)
    ap.add_argument("--n", type=int, required=True)
    ap.add_argument("--solver", choices=sorted(SOLVERS), default="cadical")
    ap.add_argument("--budget-seconds", type=int, required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    _, target_bits = sdb.load_gc012_targets()
    cnf, info, nvars = sdb.build_cnf(args.n, args.d, target_bits)
    result = {
        "D": args.d, "N": args.n, "solver": args.solver, "clauses": len(cnf), "vars": nvars,
        "raw_C_formula": "N*D^3", "raw_C_bound": args.n * args.d ** 3,
        "beats_796_raw": args.n * args.d ** 3 < 3000, "status": None, "elapsed_s": None,
    }

    t0 = time.time()
    with SOLVERS[args.solver](bootstrap_with=cnf) as solver:
        timer = threading.Timer(args.budget_seconds, solver.interrupt)
        timer.start()
        try:
            sat = solver.solve_limited(expect_interrupt=True)
            model = solver.get_model() if sat else None
        finally:
            timer.cancel()
    result["elapsed_s"] = round(time.time() - t0, 1)

    exit_code = 0
    if sat is None:
        result["status"] = "timeout"
        result["budget_s"] = args.budget_seconds
    elif sat is False:
        result["status"] = "unsat"
    else:
        model_true = set(x for x in model if x > 0)
        r = sdb.extract_and_verify(model_true, info, target_bits)
        if r["mismatches"] != 0 or not r["depth_ok"]:
            result["status"] = "encoding_bug"
            result["detail"] = str(r)
            exit_code = 3
        else:
            netlist_hex, _ = sdb.export_netlist_hex(r["gates"], r["out_map"])
            result.update(
                status="sat",
                reachable_gates=r["reachable_gate_count"], true_depth=r["true_depth"],
                rows_verified=sdb.WIDTH, netlistHex=netlist_hex, nIn=sdb.N_IN, nOut=sdb.N_OUT,
            )
            exit_code = 2

    with open(args.out, "w") as f:
        json.dump(result, f, indent=2)
    print(json.dumps({k: v for k, v in result.items() if k != "netlistHex"}, indent=2))
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
