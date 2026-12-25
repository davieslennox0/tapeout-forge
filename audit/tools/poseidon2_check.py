#!/usr/bin/env python3
"""Independent Poseidon2 (BN254, t=4, R_F=8, R_P=56, d=5) check. Standard library only.

1. Regenerates the 88 round constants with the Grain LFSR of the Poseidon/Poseidon2 papers.
2. Compares them and the internal diagonal with the tables nargo and bb ship (paths are arguments).
3. Implements permutation and sponge from the papers and exposes commitment(words, g, nin, nout, salt).
Usage: poseidon2_check.py poseidon2_constants.rs poseidon2_params.hpp
"""
import re, sys
P = 21888242871839275222246405745257275088548364400416034343698204186575808495617
T, RF, RP = 4, 8, 56
DIAG = [0x10dc6e9c006ea38b04b1e03b4bd9490c0d03f98929ca1d7fb56821fd19d3b6e7,
        0x0c28145b6a44df3e0149b3d0a30b3bb599df9756d4dd9b84a86b38cfb45a740b,
        0x00544b8338791518b2c7645a50392798b21f75bb60e3596170067d00141cac15,
        0x222c01175718386f2e2e82eb122789e352e105a3b8fa852613bc534433ee428b]  # D_i - 1

def grain():
    bits = [int(b) for v, n in ((1, 2), (0, 4), (254, 12), (T, 12), (RF, 10), (RP, 10), ((1 << 30) - 1, 30))
            for b in bin(v)[2:].zfill(n)]
    def step():
        b = bits[62] ^ bits[51] ^ bits[38] ^ bits[23] ^ bits[13] ^ bits[0]
        bits.pop(0); bits.append(b); return b
    for _ in range(160): step()
    def out():
        while True:
            if step(): return step()
            step()
    def fe():
        while True:
            v = 0
            for _ in range(254): v = v << 1 | out()
            if v < P: return v
    return fe

def round_constants():
    f = grain(); rc = []
    for r in range(RF + RP):
        full = r < RF // 2 or r >= RF // 2 + RP
        rc.append([f() for _ in range(T)] if full else [f(), 0, 0, 0])
    return rc
RC = round_constants()

M4 = [[5, 7, 1, 3], [4, 6, 1, 1], [1, 3, 5, 7], [1, 1, 4, 6]]
def ext(s): return [sum(m * x for m, x in zip(row, s)) % P for row in M4]
def inte(s):
    t = sum(s); return [(d * x + t) % P for d, x in zip(DIAG, s)]
def perm(s):
    s = ext(s)
    for r in range(RF + RP):
        s = [(x + c) % P for x, c in zip(s, RC[r])]
        if r < RF // 2 or r >= RF // 2 + RP: s = ext([pow(x, 5, P) for x in s])
        else: s[0] = pow(s[0], 5, P); s = inte(s)
    return s
def sponge(xs):
    s = [0, 0, 0, len(xs) << 64]
    for i in range(0, max(len(xs), 1), 3):
        for j, v in enumerate(xs[i:i + 3]): s[j] = (s[j] + v) % P
        s = perm(s)
    return s[0]
def commitment(words, g, nin, nout, salt):
    assert len(words) == 128
    return sponge(list(words) + [g, nin, nout, salt])

if __name__ == "__main__":
    flat = [c for row in RC for c in row]
    bad = 0
    for path in sys.argv[1:]:
        have = {int(h, 16) for h in re.findall(r"(?:0x)?([0-9a-fA-F]{64})", open(path).read())}
        miss = [c for c in flat if c and c not in have]
        md = [d for d in DIAG if d not in have]
        bad += len(miss) + len(md)
        print(path.split("/")[-1], "round constants missing:", len(miss), "of", sum(1 for c in flat if c), "| diagonal missing:", len(md))
    v = int("9a807b615c4d3e2fa0b1c2d3e4f56789fedcba9876543210abcdef0123456789", 16) % P
    ok = hex(sponge([v] * 4)) == "0x2f43a0f83b51a6f5fc839dea0ecec74947637802a579fa9841930a25a0bcec11"
    print("bb HashConsistencyCheck vector:", ok)
    sys.exit(bad > 0 or not ok)
