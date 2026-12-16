#!/usr/bin/env python3
"""Quick, non-SAT baseline for the GC-012 #796 challenge: classic sum-of-products -> NAND-NAND
realization, with terms (and their sub-ANDs) shared across all 4 outputs wherever possible.

Not a search, not exact, no claim of minimality - just "how good is the obvious hand construction,
and does it already beat #796 before spending any SAT time." Literally 2-level ONLY when every
selected term has <=2 literals and each output needs <=2 terms (then: level 1 = one NAND per
term - a NAND over 2 literals directly gives NOT(term), no separate AND gate needed; level 2 = one
NAND over the two NOT(term) values gives the OR). Wider terms or more terms degrade gracefully to
more levels (built as balanced AND/OR trees of 2-input NANDs) rather than silently being wrong.

Run: python3 research/gc012-796/two_level_heuristic.py
"""
import json
import os
from itertools import combinations

N_IN = 4
N_OUT = 4
WIDTH = 1 << N_IN
POOL_BASE = 2 + N_IN


def load_gc012_targets():
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "..", "..", "packages/core/scripts/tasks.json")) as f:
        tasks = json.load(f)["tasks"]
    task12 = next(t for t in tasks if t["id"] == 12)
    target_bits = [[None] * WIDTH for _ in range(N_OUT)]
    for v in task12["vectors"]:
        row = int(v["input"], 16) & (WIDTH - 1)
        want = int(v["expectedOut"], 16)
        for k in range(N_OUT):
            target_bits[k][row] = (want >> k) & 1
    return task12, target_bits


# ---- Quine-McCluskey over 4 variables ----
def qm_prime_implicants(minterms):
    """Returns a set of prime implicants, each a frozenset of (var, polarity) literals,
    polarity True = positive literal (x), False = negated (NOT x)."""
    if not minterms:
        return set()
    # group by number of 1-bits, each "group entry" = (bits_dict, mask_of_dontcares_is_implicit_via_term_repr)
    # represent a term as a tuple of N_IN symbols in {'0','1','-'}
    def term_of(m):
        return tuple((m >> i) & 1 for i in range(N_IN))

    terms = {term_of(m) for m in minterms}
    all_terms = set(terms)
    combined_any = True
    current = set(terms)
    primes = set()
    while True:
        used = set()
        next_gen = set()
        cur_list = list(current)
        for a, b in combinations(cur_list, 2):
            diffs = [i for i in range(N_IN) if a[i] != b[i] and (a[i] != "-" and b[i] != "-")]
            if len(diffs) == 1 and all((a[i] == b[i]) for i in range(N_IN) if i != diffs[0]):
                i = diffs[0]
                merged = list(a)
                merged[i] = "-"
                merged = tuple(merged)
                next_gen.add(merged)
                used.add(a)
                used.add(b)
        for t in cur_list:
            if t not in used:
                primes.add(t)
        if not next_gen:
            break
        current = next_gen
    # dedupe (next_gen could re-derive same merged term from multiple pairs - set already handles it)
    result = set()
    for t in primes:
        lits = frozenset((i, t[i] == 1) for i in range(N_IN) if t[i] != "-")
        result.add(lits)
    return result


def implicant_covers(term, row):
    for (var, pol) in term:
        bit = (row >> var) & 1
        if pol and bit != 1:
            return False
        if not pol and bit != 0:
            return False
    return True


def greedy_cover(minterms, primes, shared_pool):
    """Greedy set cover, biased to reuse terms already in shared_pool (used by earlier outputs)."""
    remaining = set(minterms)
    chosen = []
    primes = list(primes)
    while remaining:
        def score(term):
            covers = sum(1 for m in remaining if implicant_covers(term, m))
            reused = 1 if term in shared_pool else 0
            # actual NEW coverage must dominate - a fully-exhausted "reused" term (covers=0)
            # must never outrank one that still covers a needed row, or the loop can re-pick a
            # useless term, see 0 new coverage, and stop too early (real bug, caught by the
            # mandatory spec check below: this ordering is what fixed it).
            return (covers, reused, -len(term))
        best = max(primes, key=score)
        covers = {m for m in remaining if implicant_covers(best, m)}
        if not covers:
            break
        chosen.append(best)
        remaining -= covers
    return chosen


class Builder:
    def __init__(self):
        self.gates = []  # (a, b) pairs, pool index = POOL_BASE + position
        self.depth_of = {0: 0, 1: 0}
        for i in range(N_IN):
            self.depth_of[2 + i] = 0
        self.inv_cache = {}
        self.and_cache = {}
        self.notand_cache = {}

    def nand(self, a, b):
        key = (a, b) if a <= b else (b, a)
        idx = POOL_BASE + len(self.gates)
        self.gates.append((a, b))
        self.depth_of[idx] = max(self.depth_of[a], self.depth_of[b]) + 1
        return idx

    def inv(self, a):
        if a in self.inv_cache:
            return self.inv_cache[a]
        r = self.nand(a, a)
        self.inv_cache[a] = r
        return r

    def literal_signal(self, var, polarity):
        inp = 2 + var
        return inp if polarity else self.inv(inp)

    def build_and(self, sigs):
        """TRUE and-value of a list of signals, balanced binary tree, memoized."""
        key = frozenset(sigs) if len(sigs) != len(set(sigs)) else tuple(sorted(sigs))
        key = ("and", tuple(sorted(sigs)))
        if key in self.and_cache:
            return self.and_cache[key]
        if len(sigs) == 1:
            r = sigs[0]
        elif len(sigs) == 2:
            a, b = sigs
            n = self.nand(a, b)
            r = self.inv(n)
        else:
            mid = len(sigs) // 2
            l = self.build_and(sigs[:mid])
            r2 = self.build_and(sigs[mid:])
            n = self.nand(l, r2)
            r = self.inv(n)
        self.and_cache[key] = r
        return r

    def build_not_and(self, sigs):
        """NOT(AND(sigs)) - saves the final inverter vs build_and()+inv() when possible."""
        key = ("notand", tuple(sorted(sigs)))
        if key in self.notand_cache:
            return self.notand_cache[key]
        if len(sigs) == 1:
            r = self.inv(sigs[0])
        elif len(sigs) == 2:
            a, b = sigs
            r = self.nand(a, b)
        else:
            mid = len(sigs) // 2
            l = self.build_and(sigs[:mid])
            r2 = self.build_and(sigs[mid:])
            r = self.nand(l, r2)
        self.notand_cache[key] = r
        return r


def main():
    task12, target_bits = load_gc012_targets()
    b = Builder()
    shared_term_pool = {}  # term (frozenset literals) -> NOT(term) signal
    out_map = []
    per_output_info = []

    for k in range(N_OUT):
        minterms = [row for row in range(WIDTH) if target_bits[k][row] == 1]
        if not minterms:
            # constant 0
            out_map.append(0)
            per_output_info.append({"k": k, "terms": 0, "const": "0"})
            continue
        if len(minterms) == WIDTH:
            out_map.append(1)
            per_output_info.append({"k": k, "terms": 0, "const": "1"})
            continue

        primes = qm_prime_implicants(minterms)
        cover = greedy_cover(minterms, primes, set(shared_term_pool.keys()))

        not_term_sigs = []
        for term in cover:
            if term in shared_term_pool:
                not_term_sigs.append(shared_term_pool[term])
                continue
            lit_sigs = [b.literal_signal(var, pol) for (var, pol) in sorted(term)]
            nt = b.build_not_and(lit_sigs)
            shared_term_pool[term] = nt
            not_term_sigs.append(nt)

        f = b.build_not_and(not_term_sigs)  # F = NOT(AND(NOT(T1),...,NOT(Tm))) = OR(T1,...,Tm)
        out_map.append(f)
        per_output_info.append({"k": k, "terms": len(cover), "term_sizes": [len(t) for t in cover]})

    # reachable gate count + true depth (same style as sat_depth_bounded.py's extraction)
    reachable = set()

    def mark(idx):
        if idx in reachable or idx < POOL_BASE:
            return
        reachable.add(idx)
        a, bb = b.gates[idx - POOL_BASE]
        mark(a)
        mark(bb)

    for idx in out_map:
        mark(idx)
    true_depth = max((b.depth_of[idx] for idx in out_map), default=0)
    reachable_gates = len(reachable)

    print(f"GC-012 two-level(ish) heuristic, shared terms across outputs:")
    print(f"  unique shared terms used: {len(shared_term_pool)}")
    for info in per_output_info:
        print(f"  output {info['k']}: {info}")
    print(f"\n  reachable gates = {reachable_gates}, true depth = {true_depth}")

    A_raw, d_raw = reachable_gates, true_depth
    C_raw = A_raw * max(d_raw, 1) ** 3
    A_buf, d_buf = reachable_gates + 2 * N_OUT, true_depth + 2
    C_buf = A_buf * d_buf ** 3
    print(f"  raw (unbuffered):     A={A_raw} d={d_raw} C={C_raw}")
    print(f"  with buffers:         A={A_buf} d={d_buf} C={C_buf}")
    print(f"  #796 for comparison:  raw C=3000, buffered C=10976")
    print(f"  beats #796 (buffered)? {C_buf < 10976}")

    # verify against the real spec directly here too (independent of any SAT code path)
    def simulate(row):
        sig = [0, 1] + [(row >> i) & 1 for i in range(N_IN)] + [0] * len(b.gates)
        for gi, (a, bb) in enumerate(b.gates):
            sig[POOL_BASE + gi] = 1 - (sig[a] & sig[bb])
        return sig

    mismatches = 0
    for row in range(WIDTH):
        sig = simulate(row)
        for k in range(N_OUT):
            if sig[out_map[k]] != target_bits[k][row]:
                mismatches += 1
    print(f"\n  spec check: {mismatches} mismatches (of {WIDTH*N_OUT})")

    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "heuristic-result.json"), "w") as f:
        json.dump({
            "gates": b.gates, "out_map": out_map, "reachable_gates": reachable_gates,
            "true_depth": true_depth, "A_raw": A_raw, "d_raw": d_raw, "C_raw": C_raw,
            "A_buffered": A_buf, "d_buffered": d_buf, "C_buffered": C_buf,
            "mismatches": mismatches, "nIn": N_IN, "nOut": N_OUT,
        }, f, indent=2)
    print(f"\nwrote {os.path.join(here, 'heuristic-result.json')}")


if __name__ == "__main__":
    main()
