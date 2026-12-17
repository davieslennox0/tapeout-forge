#!/usr/bin/env python3
"""Cube-and-conquer runner for one (D,N) cell of sat_depth_bounded.py's encoding, unchanged.

The K cube variables are layer_vars[(i, 1)] for gates i = 1..K. For cube index c in [0, 2^K),
bit j of c (LSB = gate 1) decides the sign of the j-th variable as an assumption:
    bit set   -> +var  (gate j+1 is at layer 1)
    bit clear -> -var  (gate j+1 is not at layer 1)
The 2^K sign patterns are every full assignment to those K variables, so the 2^K cubes partition
the whole search space with no gaps and no overlaps, independent of the solver. Assumptions do
not change the CNF, so the encoding is exactly the one the injection test validated.

Status per cube:
  sat      - a model exists; extracted and re-verified against all 16 rows (exit 2)
  unsat    - proven no circuit in this cube
  timeout  - solver interrupted at --budget-seconds; the cube is still open (exit 0)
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


def cube_assumptions(info, k, c):
    lits = []
    for j in range(k):
        var = info["layer_vars"][(j + 1, 1)]
        lits.append(var if (c >> j) & 1 else -var)
    return lits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--d", type=int, required=True)
    ap.add_argument("--n", type=int, required=True)
    ap.add_argument("--k", type=int, required=True, help="number of cube variables; 2^k cubes")
    ap.add_argument("--cube", type=int, required=True, help="cube index in [0, 2^k)")
    ap.add_argument("--solver", choices=sorted(SOLVERS), default="cadical")
    ap.add_argument("--budget-seconds", type=int, required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    assert 0 <= args.cube < (1 << args.k)
    assert args.k < args.n, "cube variables must be gates that exist"
    _, target_bits = sdb.load_gc012_targets()
    cnf, info, nvars = sdb.build_cnf(args.n, args.d, target_bits)
    assumptions = cube_assumptions(info, args.k, args.cube)

    result = {
        "D": args.d, "N": args.n, "k": args.k, "cube": args.cube, "solver": args.solver,
        "assumptions": assumptions, "clauses": len(cnf), "vars": nvars,
        "status": None, "elapsed_s": None,
    }

    t0 = time.time()
    with SOLVERS[args.solver](bootstrap_with=cnf) as solver:
        timer = threading.Timer(args.budget_seconds, solver.interrupt)
        timer.start()
        try:
            sat = solver.solve_limited(assumptions=assumptions, expect_interrupt=True)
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
            A = r["reachable_gate_count"] + 2 * sdb.N_OUT
            d = r["true_depth"] + 2
            result.update(
                status="sat",
                reachable_gates=r["reachable_gate_count"], true_depth=r["true_depth"],
                A_with_buffers=A, d_with_buffers=d, C_with_buffers=A * d ** 3,
                rows_verified=sdb.WIDTH, netlistHex=netlist_hex, nIn=sdb.N_IN, nOut=sdb.N_OUT,
            )
            exit_code = 2

    with open(args.out, "w") as f:
        json.dump(result, f, indent=2)
    print(json.dumps({k: v for k, v in result.items() if k != "netlistHex"}, indent=2))
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
