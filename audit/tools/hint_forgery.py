#!/usr/bin/env python3
"""Malicious prover: change only the unconstrained hint functions, keep the verification key identical, and
try to prove a wrong output. Every forgery must fail. Usage: hint_forgery.py <workdir> <shard> <shards>"""
import sys, random, subprocess, hashlib
from nx import *
W, SH, N = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
rng = random.Random(5)
def vk(c):
    subprocess.run(["bb", "write_vk", "-t", "evm", "-b", "target/private_tap.json", "-o", "vk"], cwd=c.w, check=True, capture_output=True)
    return hashlib.sha256((c.w / "vk/vk").read_bytes()).hexdigest()[:16]
def wit(nin, g, nout, k):
    """random circuit + input where lying about signal k changes the packed output"""
    for _ in range(4000):
        gs = [(rng.randrange(2 + nin + i), rng.randrange(max(0, nin + i - 6), 2 + nin + i)) for i in range(g)]
        x = rng.randrange(1 << nin); h, l = signals(nin, gs, x), signals(nin, gs, x, k)
        if out(h, nout) != out(l, nout): return gs, x, out(h, nout), out(l, nout)
    raise SystemExit(f"no witness for {k}")
jobs = [("signal", k) for k in (0, 1, 2, 5, 6, 7, 20, 37, 38 - 1)] + [("split", e) for e in (
    "(((v & 0xFFFFFF) as u32) ^ 1, (v >> 24) as u32)",
    "((v >> 24) as u32, (v & 0xFFFFFF) as u32)",
    "(((v & 0xFFFFFF) as u32) + 16777216, ((v >> 24) as u32) - 1)")]
NIN, G, NOUT = 4, 32, 4
fails = 0; base = Circ(W + "/base"); base.compile(); v0 = vk(base)
for i, (kind, k) in enumerate(jobs):
    if i % N != SH: continue
    c = Circ(W + "/f")
    if kind == "signal":
        lying_signals(c, k); gs, x, y, yb = wit(NIN, G, NOUT, k)
    else:
        lying_split(c, k); gs, x, y, yb = [(1 + (i % 3), 2 + (i % 4)) for i in range(G)], 11, 0, 0
        y = out(signals(NIN, gs, x), NOUT); yb = y ^ 1
    ok, e = c.compile(); assert ok, e[-800:]
    com = commitment(words(gs), G, NIN, NOUT, 7); same = vk(c) == v0
    got = [c.prove_ok(words(gs), G, 7, com, NIN, NOUT, x, v) for v in (yb, y)]
    forged = got[0][0]; fails += forged or not same
    why = [l for l in got[0][1].splitlines() if "error" in l.lower()][:1]
    print(f"{kind} {k}: vk identical={same} forged wrong output={'ACCEPTED' if forged else 'rejected'} {why}")
print("FORGERIES ACCEPTED:", fails)
sys.exit(fails > 0)
