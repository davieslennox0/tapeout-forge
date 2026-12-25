#!/usr/bin/env python3
"""Run the official TAP-02 vectors.json (NAND-only ones) through the compiled circuit.
Usage: tap02_vectors.py <compiled-circuits-dir> <vectors.json>"""
import json, sys
C, V = sys.argv[1:3]; sys.argv = ["x", C, "0", "1", "0"]
import diff_eval as D
v = json.load(open(V)); n = bad = 0
def parse(h):
    b = bytes.fromhex(h[2:]); assert len(b) % 7 == 0 and all(b[i] == 0 for i in range(0, len(b), 7))
    return [(int.from_bytes(b[i+1:i+4], "big"), int.from_bytes(b[i+4:i+7], "big")) for i in range(0, len(b), 7)]
def go(gs, nin, nout, x, y):
    w = [a + (b << 24) for a, b in gs] + [0] * (128 - len(gs))
    return D.run("v", w, len(gs), 9, D.commitment(w, len(gs), nin, nout, 9), nin, nout, x, y)[0]
for c in v["valid"]:
    if c["nState"] or c["refs"]: print("skip (LATCH/REF)", c["name"]); continue
    gs = parse(c["netlist"]); tt = c["truthTable"]
    rows = tt.items() if isinstance(tt, dict) else [(r["inputs"], r["outputs"]) if isinstance(r, dict) else r for r in tt]
    for i, o in rows:
        x, y = (int.from_bytes(bytes.fromhex(s), "little") for s in (i, o)); n += 1; bad += not go(gs, c["nIn"], c["nOut"], x, y)
print("valid rows:", n, "mismatch:", bad)
for c in v["illFormed"]:
    try: gs = parse(c["netlist"])
    except AssertionError: print("not expressible as NAND words:", c["name"]); continue
    acc = any(go(gs, c["nIn"], c["nOut"], 0, y) for y in range(4)); print("ill-formed", c["name"], "ACCEPTED" if acc else "rejected"); bad += acc
sys.exit(bad > 0 or n != 262)
