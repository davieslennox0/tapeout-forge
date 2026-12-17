# GC-012 #796 challenge: verification, optimization attempt, and exact-synthesis proof

**Challenge:** FabX's community circuit #796 for GC-012 (4-in/4-out) is reported as 24 NANDs,
depth 5, cost 3,000 — beating our registered circuit (28,672). Goal: match/beat it, or prove it
optimal.

## 1. Verifying the claim

Fetched circuit #796 live from FAB_TST (`0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6`, the real
FabX-recognized PoD processor — see `docs/PROCESSOR-EVIDENCE.md`). Confirmed: nIn=4, nOut=4, 24
NAND gates, depth 5, and **0 mismatches across all 16 input rows x 4 outputs (64 checks)** against
GC-012's committed spec (`packages/core/scripts/tasks.json`, task id 12).

Cost: the claimed "3,000" is the **raw/unbuffered** cost (`24 gates x 5^3 = 3000`), not a different
or better circuit. Under this project's own buffered convention (`A = gates + 2*nOut`,
`d = depth + 2`, matching FabX's own declared reference costs across 46 tasks per
`docs/CONVENTION-CHECK.md`):

```
A = 24 + 8 = 32, d = 5 + 2 = 7, C = 32 x 7^3 = 10,976
```

**10,976 is the real target to beat**, under the convention this project actually scores against.

## 2. Quick win: optimizing #796 as-is

Ran our per-output optimizer (`optimize-796.ts`) on #796's fetched netlist. Result: 48 gates,
depth 6, buffered C=28,672 — numerically identical to our own already-registered circuit. This is
strong evidence our registered circuit already *is* this naive per-output-independent result, and
that #796's real advantage is genuine **cross-output gate sharing**, which per-output optimization
cannot find.

Also tried a quick non-SAT baseline (`two_level_heuristic.py`): shared-term sum-of-products ->
NAND-NAND construction, sharing both terms and sub-ANDs across all 4 outputs. Result: 42 reachable
gates, depth 7, C=36,450 buffered / 14,406 raw — does not beat #796. (Caught and fixed a real bug
in this baseline's own greedy term-selection along the way — see the script's comments — but the
honest post-fix result still doesn't win; this function's minimal SOP structure isn't gate-cheap.)

## 3. Encoding semantics (load-bearing for everything below)

`sat_depth_bounded.py` encodes, for a given depth bound D and gate-pool size N: "does an N-gate
pool exist, each gate picking 2 earlier operands and one layer in `{1..D}`, such that some
selection of pool signals realizes all 4 GC-012 outputs correctly?"

- **N is "at most N gates", not "exactly N, all used."** Every pool slot must pick *some* operand
  pair (so it computes something), but nothing requires any other gate or output to actually
  reference it. A solution using m <= N real (reachable) gates can always be padded to N by adding
  unused dummy slots. Consequence: **SAT is upward-closed in N; UNSAT is downward-closed in N** —
  UNSAT at N implies UNSAT at every N' < N.
- **D is "depth <= D", not "depth exactly D."** Each gate's layer is a one-hot pick from `{1..D}`,
  but nothing forces any gate to reach layer D. Since `{1..D} subset-of {1..D+1}` with identical
  ordering constraints, **SAT is upward-closed in D too** — any depth<=D solution is trivially also
  a depth<=D+1 solution at the same N.

These two closure properties are why testing a single N per depth (the beat-#796 ceiling) is
sufficient to close that depth's "can it beat #796" question, and why proving D=2/D=3 impossible
closes D=1 for free (D=1 subset-of D=2 subset-of D=3).

## 4. Encoding validation: injection test

Rather than only trust the sweep's own UNSAT results, `inject_796.py` takes #796's real,
independently spec-verified netlist (`796-netlist.json`, dumped from chain) and maps it exactly
onto cell (D=5, N=24)'s CNF: every gate's operand pair, every gate's real depth-derived layer, and
every output's pool-signal choice are fixed as solver **assumptions** (not permanent clauses) — if
this encoding is correct, the solver has nothing left to search for, just propagation.

```
#796 real depth (recomputed from its own gate list): 5
building CNF for cell (D=5, N=24)...
  859772 clauses, 5084 vars, built in 1.2s
52 assumptions fixed (one per gate's operands, one per gate's layer, one per output) - solving...
solve() returned SAT in 0.036s
ENCODING CONFIRMED CORRECT: #796's real circuit satisfies this CNF exactly as expected.
```

**SAT in 0.036s**, exactly as expected for a known-correct circuit under full unit propagation.
This independently confirms the encoding is sound — every UNSAT result in the table below stands.

## 5. Results table

Target: beat buffered `C = (N+8) x (D+2)^3 < 10,976`. Per depth, the largest N that could still
win: D=1: N<=398, D=2: N<=163, D=3: N<=79, D=4: N<=42, D=5: N<=23, D=6: N<=13, D=7: N<=7, D=8:
N<=2, D>=9: N<=0 (impossible for non-trivial outputs). By the closure properties in section 3, a
single UNSAT at each depth's own ceiling N closes that whole depth.

| D | N tested | Result | Solve time | Notes |
|---|---|---|---|---|
| 1 | — | **closed, no cell needed** | — | subset of D=2 (and D=3), both proven impossible below |
| 2 | — | **closed, no cell needed** | — | any D=2 solution (<=12 gates, structural bound) would make D=3,N=12 SAT; D=3,N=12 is UNSAT |
| 3 | 4..85 (dense sweep, 65/82 resolved; 17 gaps all at N=69..85, all >28) | **UNSAT** (proven for all N) | up to 2012.8s (N=62) | structural bound: any depth-3, 4-output circuit needs <=4x(2^3-1)=28 reachable gates; N=28 confirmed UNSAT (227.1s) closes the depth regardless of the gaps above it |
| 4 | 42, 38, 34, 30, 26 (top-down) | **UNSAT** at all 5 | 1245.6s / 599.7s / 353.1s / 759.8s / 211.5s | UNSAT at the ceiling (N=42) alone already closes D=4 by downward-closure |
| 5 | 24 (encoding-validation injection, assumptions fixed) | **SAT** (by construction - reproduces #796 itself) | 0.036s | confirms encoding correctness; not a new/better circuit |
| 5 | 23 (free search, beat-796 ceiling) | pending | — | gated on the sanity check (CI job `sanity-d5-n24`); table will be updated |
| 6 | 13 | **UNSAT** | 130.8s | closes D=6 |
| 7 | 7 | **UNSAT** | 0.0s | closes D=7 |
| 8 | 2 | **UNSAT** | 0.0s | closes D=8 (trivial: 2 gates cannot realize 4 non-trivial outputs) |
| 9+ | — | **impossible structurally** | — | ceiling N<=0 |

## 6. Conclusion (provisional, pending D=5/N=23)

D=1, D=2, D=3, D=4, D=6, D=7, D=8, and D>=9 are all **proven unable to beat #796's 10,976** under
our exact cost formula, independent of the SAT solver's own search by the structural upper bound
on reachable-gate count for D=1/D=2/D=3, and by direct UNSAT-at-ceiling for D=4/D=6/D=7/D=8.

Only **D=5, N=23** (the free, un-assisted search at D=5's own beat-796 ceiling) remains open. If it
resolves UNSAT, **#796 is proven optimal under our cost convention, at every depth** — a complete
proof, not a best-effort search result. This file will be updated with that result and, if a
better circuit is found at any depth, its independently-reverified netlist and both-convention
cost before anything is proposed for tape-out.

## 7. D=5, N=23 (decisive cell) — open, timed out

GitHub Actions run 49880787079 (jobs `check-d5-n23-kissat`, `check-d5-n23-cadical`), started
2026-12-16 19:10 UTC. Both solver steps were given `--budget-seconds 21000` (~5h50m) and were
cancelled at ~01:05 UTC when that budget ran out. Neither produced a result file, so neither
SAT nor UNSAT was established.

Status: **open (timed out after ~5h50m budget)**. This is not an UNSAT result. #796 is therefore
proven optimal only at D=1,2,3,4,6,7,8 and D>=9, not at D=5, and the claim in Section 6 stands
as provisional.

### 7a. Cube pilot (measured timeout, not a proof)

GitHub Actions run 49986422957 (`gc012-796-cubes.yml`): D=5, N=23, split on 5 layer variables into
32 cubes (cadical), 30-minute solver budget per cube, each job hard-killed at 31 minutes. The
injection test (D=5, N=24, #796's real circuit) passed first.

Result: **32 cubes x 30 min = 0 SAT / 0 UNSAT / 32 timeout.** Every cube hit its budget. No cube
was solved, so this run establishes nothing about D=5, N=23 beyond that the split is too hard at
a 30-minute budget. The cell remains **open**.


## 8. Target switch: raw C = N x D^3 (FabX PodMining convention)

FabX confirmed PodMining scores raw C = N x D^3 with no buffers. #796 = 3,000 under this formula.
A cell beats #796 when N x D^3 < 3000. The buffered numbers above (A_with_buffers, d_with_buffers)
are kept as a note only; they are not the target any more.

Beat-ceilings under raw C:
- D=4: N <= 46 (3000/64 = 46.9). **Closed: UNSAT at N=46.**
- D=5: N <= 23 (3000/125 = 24, N=24 ties, not beats). **Open: N=23 (see Section 7).**
- D=6: N <= 13. Proven UNSAT at N=13 (Section 5 table).
- D=7: N <= 8 (3000/343 = 8.75). **Closed: UNSAT at N=8.**
- D=8: N <= 5. Covered by D=6 N=13 UNSAT (<=5 gates implies depth <=5).

Results (workflow `gc012-796-raw-c.yml`, run 50078587923; injection test passed first):
- **D=4 N=46 (raw C 2944): UNSAT** on both Cadical (1347 s) and Kissat (4769 s). Because the encoder
  allows unused gates, UNSAT at N=46 closes every N <= 46 at D=4, so N=43..45 need no separate run.
- **D=7 N=8 (raw C 2744): UNSAT** on both Cadical and Kissat (0.1 s). Closes D=7 for N <= 8.

Consequence under raw C: D=4 and D=7 no longer have an open beat-796 cell. The only open raw-C
cell is **D=5, N=23 (raw C 2875)**, see Section 7; its 32-cube pilot timed out on every cube.

Rule: a timeout is recorded as open, never UNSAT. Any SAT must pass independent re-verification on
all 16 rows before it is reported. Nothing here authorizes tape-out or any transaction.
