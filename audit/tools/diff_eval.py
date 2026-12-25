#!/usr/bin/env python3
"""Differential test: Noir private_tap vs the TAP-02 reference semantics (independent evaluator below).
For each case the honest y must execute and y^1 must not. Commitments come from poseidon2_check.py,
so this also cross-checks the Noir sponge against the independent Poseidon2.
Needs a compiled circuit (nargo compile) and noir-execute (ships with nargo 1.0.0).
Usage: diff_eval.py <circuits-dir> <shard> <shards> <random-cases> [seed]"""
import os, pathlib, random, subprocess, sys, time, json
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from poseidon2_check import commitment
C = pathlib.Path(sys.argv[1]); SH, N, R = map(int, sys.argv[2:5]); seed = int(sys.argv[5]) if len(sys.argv) > 5 else 1
LEAVES = [0, 1]

def ev(nin, gates, nout, x):               # TAP-02 section 4, NAND only
    s = [0, 1] + [(x >> i) & 1 for i in range(nin)]
    for a, b in gates: s.append(1 - (s[a] & s[b]))
    return sum(v << k for k, v in enumerate(s[len(s) - nout:]))

def run(tag, words, g, salt, com, nin, nout, x, y, bind=(196, 0x1A7, 0xA11CE, 1)):
    q = lambda l: "[" + ", ".join(f'"{v}"' for v in l) + "]"
    p = C / f"p_{tag}.toml"
    p.write_text(f'gates = {q(words)}\ng = "{g}"\nsalt = "{salt}"\ncommit = "{com}"\nn_in = "{nin}"\nn_out = "{nout}"\nx = "{x}"\ny = "{y}"\nbinding = {q(bind)}\n')
    r = subprocess.run(["noir-execute", "--artifact-path", "target/private_tap.json", "--prover-file", str(p)], cwd=C, capture_output=True, text=True)
    p.unlink(); return r.returncode == 0, r.stderr

def cases():
    rng = random.Random(seed)
    def rnd(nin, g, nout, lo=0, x=None):
        gs = [(rng.randrange(lo, 2 + nin + i), rng.randrange(lo, 2 + nin + i)) for i in range(g)]
        return nin, gs, nout, rng.randrange(1 << nin) if x is None else x
    # edges: nIn 0/1/16, g = nOut, g = 1/8/127/128, constants only, last-signal chains, x all ones
    for nin in (0, 1, 15, 16):
        for g, nout in ((1, 1), (8, 8), (8, 1), (127, 8), (128, 8), (128, 1)):
            yield rnd(nin, g, nout, x=(1 << nin) - 1)
            yield rnd(nin, g, nout, x=0)
        yield nin, [((i % 2), ((i // 2) % 2)) for i in range(8)], 8, 0
        yield nin, [(1 + nin + i, 1 + nin + i) for i in range(128)], 8, (1 << nin) - 1
    for _ in range(R):
        g = rng.randint(1, 128); yield rnd(rng.randint(0, 16), g, rng.randint(1, min(8, g)))

if __name__ == "__main__":
    ok = bad = 0
    for i, (nin, gs, nout, x) in enumerate(cases()):
        if i % N != SH: continue
        words = [a + (b << 24) for a, b in gs] + [0] * (128 - len(gs)); salt = int.from_bytes(os.urandom(31), "big")
        com = commitment(words, len(gs), nin, nout, salt); y = ev(nin, gs, nout, x)
        good, err = run(f"d{SH}", words, len(gs), salt, com, nin, nout, x, y)
        flip, _ = run(f"d{SH}", words, len(gs), salt, com, nin, nout, x, y ^ 1)
        if good and not flip: ok += 1
        else: bad += 1; print("MISMATCH", i, nin, len(gs), nout, x, y, good, flip, err[-300:])
    print(f"shard {SH}/{N}: agree={ok} mismatch={bad}")
    sys.exit(bad > 0)
