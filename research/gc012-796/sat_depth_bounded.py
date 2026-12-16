#!/usr/bin/env python3
"""Step 3-4 of the GC-012 #796 challenge: depth-bounded EXACT multi-output NAND synthesis for
GC-012 (nIn=4, nOut=4), with gate sharing across outputs, via SAT.

Encoding (standard "flat pool + layer" construction for depth-bounded exact synthesis; the
functional/NAND clause generation is adapted directly from the already-proven single-output
encoding in packages/core/scripts/sat_exact_synth.py's solve_at_r - same technique, just extended
to multiple outputs and an explicit depth bound):

- Pool: 0=const0, 1=const1, 2..1+n=inputs, pool_base+i = gate i's output signal (i=0..N-1),
  pool_base=2+n. Gate i may select its two operands (unordered pair, repeats allowed = NOT) from
  ANY earlier pool entry (index < pool_base+i) - this fixes gate i's position in some topological
  order, which loses no generality: any valid N-gate DAG has at least one topological order, and we
  only ever ask an EXISTENCE question ("does an N-gate circuit matching the spec exist"), so the
  solver is free to find whichever index assignment realizes it.
- Outputs are NOT pinned to "the last nOut gates" (that would forbid sharing/reuse and forbid an
  output from being a plain input/const) - each output k gets its own one-hot selector over the
  WHOLE pool (consts, inputs, or any gate), so two outputs can select the same gate (real sharing)
  and gate-count is minimized across all 4 outputs jointly, not per-output.
- Depth bound: each gate i gets a one-hot "layer" variable layer_i in {1..D}. For every candidate
  operand pair (p,q) of gate i where p (or q) is itself gate j's output, we forbid layer_j >=
  layer_i whenever that pair is selected. This proves (by induction on the true recursive circuit
  depth - gate i's real depth is 1+max(depth of its operands), inputs/consts have depth 0) that if
  SAT finds a model, the ACTUAL circuit depth is <= D; conversely any true depth-<=D circuit has a
  valid layer assignment (layer_i = its real depth), so the encoding is sound and complete for the
  "does an N-gate, depth<=D circuit exist" question - not merely best-effort sampling.
- "Minimum N" is found by binary search (SAT is monotonic in N: padding a satisfying N-gate circuit
  with one more, unused, dummy gate is always valid, so SAT at N implies SAT at N+1), with an
  explicit UNSAT check at N-1 as the formal proof of minimality - equivalent in rigor to the
  requested "decrease N until UNSAT", fewer solver calls.
- SAFETY: every SAT witness is independently re-simulated (plain NAND interpreter, same convention
  as packages/core/scripts/verify_independent.py) against GC-012's real 16-row spec from
  packages/core/scripts/tasks.json before being trusted - a bug in this CNF would show up as a
  "solution" that doesn't actually match the spec, not as a silent wrong answer.
- CAVEAT, stated plainly: UNSAT results (the minimality/optimality claims) rest on this one CNF
  encoding and were not cross-checked against an independently-written second encoder. SAT results
  (an actual circuit) are: every SAT witness is re-simulated from scratch against the real spec.

Run: python3 research/gc012-796/sat_depth_bounded.py [--sweep 3,4,5,6] [--max-n 40]
Needs: pip install python-sat[cadical]  (falls back to Glucose3 if Cadical153 unavailable)
"""
import argparse
import json
import os
import signal
import sys
import time

from pysat.solvers import Glucose3
try:
    from pysat.solvers import Cadical153 as PreferredSolver
except ImportError:
    PreferredSolver = Glucose3

N_IN = 4
N_OUT = 4
WIDTH = 1 << N_IN
POOL_BASE = 2 + N_IN  # 6: 0,1=consts, 2..5=inputs


def load_gc012_targets():
    here = os.path.dirname(os.path.abspath(__file__))
    repo_root = os.path.join(here, "..", "..")
    with open(os.path.join(repo_root, "packages/core/scripts/tasks.json")) as f:
        tasks = json.load(f)["tasks"]
    task12 = next(t for t in tasks if t["id"] == 12)
    assert task12["nIn"] == N_IN and task12["nOut"] == N_OUT
    # target_bits[k][row] for row = the input value itself (0..15) - vectors are already in that
    # order in tasks.json but index explicitly by parsed input value to not assume ordering.
    target_bits = [[None] * WIDTH for _ in range(N_OUT)]
    for v in task12["vectors"]:
        row = int(v["input"], 16) & (WIDTH - 1)
        want = int(v["expectedOut"], 16)
        for k in range(N_OUT):
            target_bits[k][row] = (want >> k) & 1
    for k in range(N_OUT):
        assert all(b is not None for b in target_bits[k]), f"missing row for output {k}"
    return task12, target_bits


class Lit:
    def __init__(self):
        self.n = 0

    def new(self):
        self.n += 1
        return self.n


def exactly_one(lit, cnf, lits):
    cnf.append(list(lits))
    for a in range(len(lits)):
        for b in range(a + 1, len(lits)):
            cnf.append([-lits[a], -lits[b]])


def build_cnf(N, D, target_bits):
    """Returns (cnf, info) where info carries enough variable bookkeeping to extract a model."""
    lit = Lit()
    cnf = []
    sel_vars = {}   # (i, p, q) -> var, p<=q, p,q < POOL_BASE+i
    val_vars = {}   # (i, row) -> var   (gate i's simulated output on that row)
    layer_vars = {}  # (i, L) -> var, L in 1..D  (one-hot)
    out_sel = {}    # (k, idx) -> var, idx in 0..POOL_BASE+N-1

    def val_of(idx, row):
        if idx == 0:
            return ("const", 0)
        if idx == 1:
            return ("const", 1)
        if idx < POOL_BASE:
            return ("const", (row >> (idx - 2)) & 1)
        gidx = idx - POOL_BASE
        return ("var", val_vars[(gidx, row)])

    for i in range(N):
        psize = POOL_BASE + i
        pairs = [(p, q) for p in range(psize) for q in range(p, psize)]
        pvars = []
        for (p, q) in pairs:
            v = lit.new()
            sel_vars[(i, p, q)] = v
            pvars.append(v)
        exactly_one(lit, cnf, pvars)

        for row in range(WIDTH):
            val_vars[(i, row)] = lit.new()

        for (p, q) in pairs:
            s = sel_vars[(i, p, q)]
            for row in range(WIDTH):
                A = val_vars[(i, row)]
                tp, vp = val_of(p, row)
                tq, vq = val_of(q, row)
                if tp == "const" and tq == "const":
                    nand = 1 - (vp & vq)
                    cnf.append([-s, A if nand else -A])
                elif tp == "const" and tq == "var":
                    if vp == 0:
                        cnf.append([-s, A])
                    else:
                        cnf.append([-s, -A, -vq])
                        cnf.append([-s, A, vq])
                elif tp == "var" and tq == "const":
                    if vq == 0:
                        cnf.append([-s, A])
                    else:
                        cnf.append([-s, -A, -vp])
                        cnf.append([-s, A, vp])
                else:
                    cnf.append([-s, -A, -vp, -vq])
                    cnf.append([-s, A, vp])
                    cnf.append([-s, A, vq])

        # layer one-hot for gate i
        lvars = []
        for L in range(1, D + 1):
            v = lit.new()
            layer_vars[(i, L)] = v
            lvars.append(v)
        exactly_one(lit, cnf, lvars)

        # depth ordering: if operand p (or q) is gate j's output, forbid layer_j >= layer_i
        for (p, q) in pairs:
            s = sel_vars[(i, p, q)]
            for operand in (p, q):
                if operand < POOL_BASE:
                    continue
                j = operand - POOL_BASE
                for Li in range(1, D + 1):
                    for Lj in range(Li, D + 1):  # Lj >= Li forbidden
                        cnf.append([-s, -layer_vars[(i, Li)], -layer_vars[(j, Lj)]])

    # output selectors: each output picks any pool signal (const/input/gate)
    pool_size_final = POOL_BASE + N
    for k in range(N_OUT):
        ovars = []
        for idx in range(pool_size_final):
            v = lit.new()
            out_sel[(k, idx)] = v
            ovars.append(v)
        exactly_one(lit, cnf, ovars)
        for idx in range(pool_size_final):
            v = out_sel[(k, idx)]
            for row in range(WIDTH):
                want = target_bits[k][row]
                t, val = val_of(idx, row)
                if t == "const":
                    if val != want:
                        cnf.append([-v])  # this idx can never be output k - forbid outright
                else:
                    if want:
                        cnf.append([-v, val])
                    else:
                        cnf.append([-v, -val])

    info = {"sel_vars": sel_vars, "layer_vars": layer_vars, "out_sel": out_sel, "N": N, "D": D}
    return cnf, info, lit.n


def extract_and_verify(model_true, info, target_bits):
    N, D = info["N"], info["D"]
    gates = []
    for i in range(N):
        chosen = None
        for (ii, p, q), v in info["sel_vars"].items():
            if ii == i and v in model_true:
                chosen = (p, q)
                break
        assert chosen is not None, f"gate {i} has no selected operand pair in model"
        gates.append(chosen)

    out_map = []
    for k in range(N_OUT):
        chosen_idx = None
        for (kk, idx), v in info["out_sel"].items():
            if kk == k and v in model_true:
                chosen_idx = idx
                break
        assert chosen_idx is not None, f"output {k} has no selected signal in model"
        out_map.append(chosen_idx)

    # independent re-simulation (plain NAND interpreter), same convention as
    # packages/core/scripts/verify_independent.py
    def simulate(gates, row):
        sig = [0, 1] + [(row >> i) & 1 for i in range(N_IN)] + [0] * len(gates)
        base = POOL_BASE
        for gi, (a, b) in enumerate(gates):
            sig[base + gi] = 1 - (sig[a] & sig[b])
        return sig

    mismatches = 0
    for row in range(WIDTH):
        sig = simulate(gates, row)
        for k in range(N_OUT):
            got = sig[out_map[k]]
            want = target_bits[k][row]
            if got != want:
                mismatches += 1

    # true depth, recomputed from the extracted structure, NOT trusted from layer_vars
    depth_of = {0: 0, 1: 0}
    for i in range(N_IN):
        depth_of[2 + i] = 0
    for i, (a, b) in enumerate(gates):
        depth_of[POOL_BASE + i] = max(depth_of[a], depth_of[b]) + 1
    reachable = set()

    def mark_reachable(idx):
        if idx in reachable or idx < POOL_BASE:
            return
        reachable.add(idx)
        a, b = gates[idx - POOL_BASE]
        mark_reachable(a)
        mark_reachable(b)

    for idx in out_map:
        mark_reachable(idx)
    true_depth = max((depth_of[idx] for idx in out_map), default=0)
    reachable_gate_count = len(reachable)

    return {
        "gates": gates,
        "out_map": out_map,
        "mismatches": mismatches,
        "true_depth": true_depth,
        "declared_D": D,
        "depth_ok": true_depth <= D,
        "reachable_gate_count": reachable_gate_count,
        "total_gate_slots": N,
    }


def export_netlist_hex(gates, out_map):
    """Canonical TAP-02 hex (packages/core/src/netlist.ts convention: outputs are implicitly the
    LAST nOut gate signals, in order) - NOT the same as this script's internal out_map, which can
    point anywhere in the pool (sharing, consts, inputs). Appends, batched in two stages (matching
    computeCost's own "2 buffer NANDs per output" convention, docs/CONVENTION-CHECK.md), a NOT then
    a re-NOT per output so the real out_map[k] value ends up at the true trailing position, letting
    an independent TypeScript parse()/simulate() re-check this exact circuit. Returns (hex, total_gates).
    """
    all_gates = list(gates)
    not_stage_idx = []
    for idx in out_map:
        not_stage_idx.append(POOL_BASE + len(all_gates))
        all_gates.append((idx, idx))
    for ni in not_stage_idx:
        all_gates.append((ni, ni))

    out = bytearray()
    for (a, b) in all_gates:
        out += b"\x00"
        out += a.to_bytes(3, "big")
        out += b.to_bytes(3, "big")
    return "0x" + out.hex(), len(all_gates)


def solve_one(N, D, target_bits, solver_cls):
    cnf, info, nvars = build_cnf(N, D, target_bits)
    with solver_cls(bootstrap_with=cnf) as solver:
        sat = solver.solve()
        if not sat:
            return None, len(cnf), nvars
        model_true = set(x for x in solver.get_model() if x > 0)
        result = extract_and_verify(model_true, info, target_bits)
        return result, len(cnf), nvars


def find_min_n(D, target_bits, solver_cls, max_n, log):
    t0 = time.time()
    known = {}

    def probe(n):
        if n in known:
            return known[n]
        r, nclauses, nvars = solve_one(n, D, target_bits, solver_cls)
        known[n] = r
        log(f"  D={D} probe N={n}: {'SAT' if r else 'UNSAT'} (clauses={nclauses} vars={nvars}, {time.time()-t0:.1f}s elapsed)")
        if r is not None and (r["mismatches"] != 0 or not r["depth_ok"]):
            raise RuntimeError(f"ENCODING BUG: SAT witness at D={D} N={n} failed re-verification: {r}")
        return r

    candidates = []
    h = 6
    while h < max_n:
        candidates.append(h)
        h *= 2
    candidates.append(max_n)

    hi = None
    for h in candidates:
        if probe(h) is not None:
            hi = h
            break
    if hi is None:
        return {"D": D, "status": f"UNSAT up to N={max_n} - no circuit found in search range", "min_n": None}

    lo = max((c for c in candidates if c < hi and known.get(c) is None), default=0)
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        r = probe(mid)
        if r is not None:
            hi = mid
        else:
            lo = mid

    # explicit UNSAT-at-(min-1) proof, even if binary search already implies it
    floor_unsat = probe(lo) is None

    best = known[hi]
    userGates = best["reachable_gate_count"]
    depth = best["true_depth"]
    # our buffer convention: 2 buffer NANDs per output, +2 depth (docs/CONVENTION-CHECK.md)
    A = userGates + 2 * N_OUT
    d = depth + 2
    C = A * d ** 3
    netlist_hex, total_gates_exported = export_netlist_hex(best["gates"], best["out_map"])
    assert total_gates_exported == best["total_gate_slots"] + 2 * N_OUT

    return {
        "D": D,
        "min_n_slots": hi,
        "reachable_gates": userGates,
        "true_depth": depth,
        "floor_unsat_at": lo,
        "floor_proven": floor_unsat,
        "elapsed_s": round(time.time() - t0, 1),
        "A_with_buffers": A,
        "d_with_buffers": d,
        "C_with_buffers": C,
        "gates": best["gates"],
        "out_map": best["out_map"],
        "netlistHex": netlist_hex,
        "nIn": N_IN,
        "nOut": N_OUT,
    }


class SoftTimeout(Exception):
    pass


def _alarm_handler(signum, frame):
    raise SoftTimeout()


def single_check(D, N, budget_s, out_path):
    """One (D,N) SAT/UNSAT check, for a matrix-job cell. ALWAYS writes out_path - on a genuine
    solver timeout (self-enforced via SIGALRM, a bit under the job's own timeout-minutes so this
    always wins the race against being killed uncleanly) it writes status:"timeout", not nothing,
    so a killed/timed-out matrix job still leaves a real, honest artifact behind instead of a gap
    that could be misread as "UNSAT"."""
    task12, target_bits = load_gc012_targets()
    result = {"D": D, "N": N, "status": None}
    old_handler = signal.signal(signal.SIGALRM, _alarm_handler)
    signal.alarm(budget_s)
    t0 = time.time()
    try:
        r, nclauses, nvars = solve_one(N, D, target_bits, PreferredSolver)
        signal.alarm(0)
        elapsed = time.time() - t0
        if r is None:
            result.update(status="unsat", elapsed_s=round(elapsed, 1), clauses=nclauses, vars=nvars)
        else:
            if r["mismatches"] != 0 or not r["depth_ok"]:
                result.update(status="encoding_bug", elapsed_s=round(elapsed, 1), detail=str(r))
            else:
                netlist_hex, _ = export_netlist_hex(r["gates"], r["out_map"])
                A = r["reachable_gate_count"] + 2 * N_OUT
                d = r["true_depth"] + 2
                A_raw, d_raw = r["reachable_gate_count"], max(r["true_depth"], 1)
                result.update(
                    status="sat", elapsed_s=round(elapsed, 1), clauses=nclauses, vars=nvars,
                    reachable_gates=r["reachable_gate_count"], true_depth=r["true_depth"],
                    A_with_buffers=A, d_with_buffers=d, C_with_buffers=A * d ** 3,
                    A_raw=A_raw, d_raw=d_raw, C_raw=A_raw * d_raw ** 3,
                    netlistHex=netlist_hex, nIn=N_IN, nOut=N_OUT,
                )
    except SoftTimeout:
        result.update(status="timeout", elapsed_s=round(time.time() - t0, 1), budget_s=budget_s)
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, old_handler)

    with open(out_path, "w") as f:
        json.dump(result, f, indent=2)
    print(json.dumps(result, indent=2))
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sweep", default="3,4,5,6")
    ap.add_argument("--max-n", type=int, default=40)
    ap.add_argument("--single-check", action="store_true", help="run exactly one (D,N) check for a matrix job")
    ap.add_argument("--d", type=int, help="depth bound, with --single-check")
    ap.add_argument("--n", type=int, help="gate count, with --single-check")
    ap.add_argument("--budget-seconds", type=int, default=3300, help="soft per-check timeout, with --single-check")
    ap.add_argument("--out", default="result.json", help="output path, with --single-check")
    args = ap.parse_args()

    if args.single_check:
        assert args.d is not None and args.n is not None, "--single-check needs --d and --n"
        single_check(args.d, args.n, args.budget_seconds, args.out)
        return

    Ds = [int(x) for x in args.sweep.split(",")]

    task12, target_bits = load_gc012_targets()
    print(f"GC-012 (task {task12['id']}): nIn={N_IN} nOut={N_OUT} Cref={task12['Cref']}")
    print(f"Solver: {PreferredSolver.__name__}")
    print(f"Reference points: #796 = 24 gates / depth 5 (C_with_buffers=10976); our registered "
          f"circuit = 48 gates / depth 6 (C_with_buffers=28672)\n")

    results = []
    for D in Ds:
        print(f"=== D={D} ===")
        res = find_min_n(D, target_bits, PreferredSolver, args.max_n, print)
        results.append(res)
        print(f"  -> {json.dumps({k: v for k, v in res.items() if k not in ('gates', 'out_map')})}\n")

    here = os.path.dirname(os.path.abspath(__file__))
    out_path = os.path.join(here, "results.json")
    with open(out_path, "w") as f:
        json.dump(results, f, indent=2)
    print(f"\nwrote {out_path}")

    print("\n| D | min gates (N) | depth | C (with buffers) | floor proven (UNSAT at N-1) |")
    print("|---|---|---|---|---|")
    for r in results:
        if r.get("min_n_slots") is None:
            print(f"| {r['D']} | - | - | - | {r['status']} |")
        else:
            print(f"| {r['D']} | {r['reachable_gates']} | {r['true_depth']} | {r['C_with_buffers']} | {r['floor_proven']} (UNSAT at N={r['floor_unsat_at']}) |")

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a") as f:
            f.write("## GC-012 depth-bounded exact synthesis sweep\n\n")
            f.write("| D | min gates (N) | depth | C (with buffers) | floor proven |\n|---|---|---|---|---|\n")
            for r in results:
                if r.get("min_n_slots") is None:
                    f.write(f"| {r['D']} | - | - | - | {r['status']} |\n")
                else:
                    f.write(f"| {r['D']} | {r['reachable_gates']} | {r['true_depth']} | {r['C_with_buffers']} | {r['floor_proven']} (UNSAT at N={r['floor_unsat_at']}) |\n")


if __name__ == "__main__":
    main()
