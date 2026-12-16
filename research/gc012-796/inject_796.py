#!/usr/bin/env python3
"""Direct encoding-validation test for sat_depth_bounded.py's CNF, independent of (and much
faster than) waiting on an actual D=5,N=24 search: take #796's REAL, already spec-verified
netlist (research/gc012-796/796-netlist.json, dumped from chain by dump-796.ts), map its exact
gate-by-gate operand choice, real depth, and output assignment onto this encoder's own CNF
variables for cell (D=5, N=24), and hand those as solver ASSUMPTIONS (not permanent clauses) -
this leaves the solver nothing to search for, just unit propagation to confirm the already-known-
correct circuit satisfies every clause group (functional NAND semantics, depth ordering, output
binding) in this exact encoding.

Expected: SAT, near-instantly (pure propagation, no search). If this returns UNSAT, the encoding
itself is broken - every D<=... UNSAT result from the sweeps is suspect - and the solver's unsat
core is extracted and translated back to which gate/layer/output assumption it conflicts with.

Run: python3 research/gc012-796/inject_796.py
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sat_depth_bounded import (  # noqa: E402
    N_IN, N_OUT, POOL_BASE, PreferredSolver, build_cnf, load_gc012_targets,
)
from pysat.solvers import Glucose3  # noqa: E402


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "796-netlist.json")) as f:
        nl = json.load(f)
    assert nl["nIn"] == N_IN and nl["nOut"] == N_OUT
    gates796 = nl["gates"]
    N = len(gates796)
    D = 5
    assert N == 24, f"expected #796 to have 24 gates, got {N}"

    # real depth of every pool signal, from #796's own (already topologically-ordered) structure
    depth_of = {0: 0, 1: 0}
    for i in range(N_IN):
        depth_of[2 + i] = 0
    for i, (a, b) in enumerate(gates796):
        depth_of[POOL_BASE + i] = max(depth_of[a], depth_of[b]) + 1
    true_depth = max(depth_of[POOL_BASE + i] for i in range(N))
    print(f"#796 real depth (recomputed from its own gate list): {true_depth}")
    assert true_depth <= D, f"#796's real depth {true_depth} exceeds D={D} - cannot inject"

    _, target_bits = load_gc012_targets()
    print(f"building CNF for cell (D={D}, N={N})...")
    t0 = time.time()
    cnf, info, nvars = build_cnf(N, D, target_bits)
    print(f"  {len(cnf)} clauses, {nvars} vars, built in {time.time()-t0:.1f}s")

    assumptions = []
    assumption_meaning = {}

    def assume(var, meaning):
        assumptions.append(var)
        assumption_meaning[var] = meaning

    for i, (a, b) in enumerate(gates796):
        p, q = (a, b) if a <= b else (b, a)
        key = (i, p, q)
        assert key in info["sel_vars"], f"gate {i}'s operand pair {(p,q)} not a valid pool choice"
        assume(info["sel_vars"][key], f"gate {i} operands=({p},{q})")

    for i in range(N):
        L = depth_of[POOL_BASE + i]
        key = (i, L)
        assert key in info["layer_vars"], f"gate {i}'s real layer {L} not in 1..{D}"
        assume(info["layer_vars"][key], f"gate {i} layer={L}")

    # #796, like every netlist in this project's Netlist format, has its outputs as the LAST
    # nOut gate signals in order - pool indices POOL_BASE+N-nOut .. POOL_BASE+N-1.
    for k in range(N_OUT):
        idx = POOL_BASE + N - N_OUT + k
        key = (k, idx)
        assert key in info["out_sel"], f"output {k}'s signal idx={idx} not in the pool"
        assume(info["out_sel"][key], f"output {k} = pool idx {idx}")

    print(f"\n{len(assumptions)} assumptions fixed (one per gate's operands, one per gate's "
          f"layer, one per output) - solving...")

    solver = PreferredSolver(bootstrap_with=cnf)
    t0 = time.time()
    res = solver.solve(assumptions=assumptions)
    elapsed = time.time() - t0
    print(f"\nsolve() returned {'SAT' if res else 'UNSAT'} in {elapsed:.3f}s")

    if res:
        print("ENCODING CONFIRMED CORRECT: #796's real circuit satisfies this CNF exactly as "
              "expected. All D<=8 UNSAT results from the sweeps stand.")
    else:
        print("\n*** ENCODING BUG DETECTED: #796 is a KNOWN-CORRECT circuit but the CNF says "
              "UNSAT under these assumptions. Every UNSAT result so far is SUSPECT. ***\n")
        core = None
        try:
            core = solver.get_core()
        except Exception as e:
            print(f"(could not extract unsat core from {PreferredSolver.__name__}: {e}; "
                  f"retrying with Glucose3, which reliably supports get_core())")
            solver2 = Glucose3(bootstrap_with=cnf)
            res2 = solver2.solve(assumptions=assumptions)
            print(f"Glucose3 cross-check: {'SAT' if res2 else 'UNSAT'}")
            if not res2:
                core = solver2.get_core()
        if core:
            print(f"\nUNSAT core ({len(core)} conflicting assumption literals):")
            for v in core:
                print(f"  {assumption_meaning.get(v, v)}")
        else:
            print("no unsat core available from either solver backend.")
        sys.exit(1)


if __name__ == "__main__":
    main()
