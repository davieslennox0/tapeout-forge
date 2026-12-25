#!/usr/bin/env python3
"""Mutation test for the circuits. Column 1: the project's own checks (run_cases.py cases and negatives, run_chips.py
chips and flips, replayed at witness level). Column 2: the audit's checks (bad inputs, lying hints, Poseidon2 KAT).
Usage: mutate_circuit.py <workdir> <shard> <shards> [skip-list]"""
import sys, random, json
from nx import *
W, SH, N = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
M, T, L, H = "private_tap/src/main.nr", "shroud/src/tap02.nr", "tapcommit/src/lib.nr", "shroud/src/poseidon2.nr"
MUT = [
 ("none (control)", M, "", None),
 ("main: drop commitment check", M, 'assert(commitment(gates, g, n_in, n_out, salt) == commit, "wrong commitment");', "let _ = (salt, commit);"),
 ("main: drop x 16-bit range check", M, "x.assert_max_bit_size::<16>();", ""),
 ("main: drop output check", M, 'assert(tap02::pack_bits(out) == y, "wrong output");', "let _ = (out, y);"),
 ("commit: omit last gate word", L, "pre[i] = gates[i];", "pre[i] = if i == 127 { 0 } else { gates[i] };"),
 ("commit: omit gates 1..127", L, "pre[i] = gates[i];", "pre[i] = if i > 0 { 0 } else { gates[i] };"),
 ("commit: omit g", L, "pre[128] = g as Field;", "let _ = g;"),
 ("commit: omit nIn", L, "pre[129] = n_in as Field;", "let _ = n_in;"),
 ("commit: omit nOut", L, "pre[130] = n_out as Field;", "let _ = n_out;"),
 ("commit: omit salt", L, "pre[131] = salt;", "let _ = salt;"),
 ("poseidon2: no length IV", H, "(N as Field) * TWO_POW_64", "0 * (N as Field) * TWO_POW_64"),
 ("poseidon2: overwrite instead of add", H, "                state[j] += cache[j];", "                state[j] = cache[j];"),
 ("poseidon2: skip permutation between blocks", H, "            state = poseidon2_permutation(state);\n            cache = [0; 3];", "            cache = [0; 3];"),
 ("tap02: drop range check on a", T, "(a as Field).assert_max_bit_size::<24>();", ""),
 ("tap02: drop range check on b", T, "(b as Field).assert_max_bit_size::<24>();", ""),
 ("tap02: drop word recombination", T, 'assert(a as Field + (b as Field) * 16777216 == word, "bad gate word");', ""),
 ("tap02: drop nIn <= 16", T, 'assert(n_in <= MAX_IN, "too many inputs");', ""),
 ("tap02: drop g <= 128", T, 'assert(g <= MAX_GATES, "too many gates");', ""),
 ("tap02: drop nOut >= 1", T, 'assert(n_out >= 1, "no outputs");', ""),
 ("tap02: drop nOut <= 8", T, 'assert(n_out <= MAX_OUT, "too many outputs");', ""),
 ("tap02: drop nOut <= g", T, 'assert(n_out <= g, "more outputs than gates");', ""),
 ("tap02: drop a < idx", T, 'assert(x < idx, "NAND reads a future signal");', ""),
 ("tap02: drop b < idx", T, 'assert(y < idx, "NAND reads a future signal");', ""),
 ("tap02: a <= idx (self-read)", T, "assert(x < idx,", "assert(x <= idx,"),
 ("tap02: drop zero padding", T, 'assert(gates[i] == 0, "padding gate must be 0");', ""),
 ("tap02: drop signal 0 = 0", T, 'assert(!sig[0], "signal 0 is the constant 0");', ""),
 ("tap02: drop signal 1 = 1", T, 'assert(sig[1], "signal 1 is the constant 1");', ""),
 ("tap02: drop input signal check", T, 'assert(sig[2 + j] == inputs[j], "wrong input signal");', ""),
 ("tap02: drop unused input = 0", T, 'assert(!inputs[j], "unused input must be 0");', ""),
 ("tap02: drop gate check", T, 'assert(sig[2 + chip.n_in + i] == !(sig[chip.a[i]] & sig[chip.b[i]]), "wrong gate signal");', ""),
 ("tap02: skip gate check on slot 127", T, 'assert(sig[2 + chip.n_in + i] == !(sig[chip.a[i]] & sig[chip.b[i]]), "wrong gate signal");',
    'assert((i == 127) | (sig[2 + chip.n_in + i] == !(sig[chip.a[i]] & sig[chip.b[i]])), "wrong gate signal");'),
]
rng = random.Random(20261225)
CASES = []
for g, nin, nout in ((16, 4, 1), (64, 8, 2), (128, 16, 4)):
    gs = [(rng.randrange(2 + nin + i), rng.randrange(2 + nin + i)) for i in range(g)]; CASES.append((gs, nin, nout, rng.randrange(1 << nin)))
CHIPS = json.loads((ROOT / "tools/chips/chips.json").read_text())["chips"]

def project(c):
    for gs, nin, nout, x in CASES:
        w, g, salt = words(gs), len(gs), 123456789; y = out(signals(nin, gs, x), nout); com = c.commit(w, g, salt, nin, nout)
        if not c.prove_ok(w, g, salt, com, nin, nout, x, y)[0]: return "honest case"
        a0 = w[0] & 0xFFFFFF
        for nm, a in (("wrong_output", (w, g, salt, com, nin, nout, x, y ^ 1)), ("changed_gate", ([a0 + (a0 << 24)] + w[1:], g, salt, com, nin, nout, x, y)),
                      ("wrong_salt", (w, g, salt + 1, com, nin, nout, x, y)), ("wrong_nIn", (w, g, salt, com, nin + 1 if nin < 16 else nin - 1, nout, x, y))):
            if c.prove_ok(*a)[0]: return nm
    for ch in CHIPS:
        b = bytes.fromhex(ch["netlist_hex"]); gs = [(int.from_bytes(b[i+1:i+4], "big"), int.from_bytes(b[i+4:i+7], "big")) for i in range(0, len(b), 7)]
        w = words(gs); com = c.commit(w, len(gs), 5, ch["nIn"], ch["nOut"])
        for e in ch["eval"]:
            a = (w, len(gs), 5, com, ch["nIn"], ch["nOut"], e["x"])
            if not c.prove_ok(*a, e["y"])[0]: return "chip"
            if c.prove_ok(*a, e["y"] ^ 1)[0]: return "chip flip"
    return None

def audit(c, name, apply):
    r = random.Random(3); nin, nout, g = 4, 2, 20
    gs = [(r.randrange(2 + nin + i), r.randrange(2 + nin + i)) for i in range(g)]; x = 9; w = words(gs); y = out(signals(nin, gs, x), nout)
    C = lambda w=w, g=g, i=nin, o=nout, s=7: commitment(w, g, i, o, s)
    if not c.prove_ok(w, g, 7, C(), nin, nout, x, y)[0]: return "independent commitment"
    big = [(r.randrange(18 + i), r.randrange(18 + i)) for i in range(128)]; bw = words(big)
    if c.prove_ok(w, g, 7, C(), nin, nout, x, y ^ 1)[0]: return "flipped output"
    if not c.prove_ok(bw, 128, 7, C(bw, 128, 16, 2), 16, 2, 5, out(signals(16, big, 5), 2))[0]: return "independent commitment, 128 gates"
    bw4 = words([(i % 6, i % 5) for i in range(128)])
    chg = bw[:127] + [bw[127] ^ 1]
    def anyy(*a): return any(c.prove_ok(*a, v)[0] for v in range(1 << 2))
    neg = {
     "gate 127 not bound": lambda: any(c.prove_ok(chg, 128, 7, C(bw, 128, 16, 1), 16, 1, 5, v)[0] for v in (0, 1)),
     "g not bound": lambda: anyy(w[:19] + [0] * 109, 19, 7, C(w[:19] + [0] * 109, 20), nin, nout, x),
     "nIn not bound": lambda: anyy(w, g, 7, C(), nin + 1, nout, x),
     "nOut not bound": lambda: anyy(w, g, 7, C(), nin, 1, x),
     "x bit 16": lambda: anyy(bw, 128, 7, C(bw, 128, 16, 2), 16, 2, 1 << 16),
     "x beyond nIn": lambda: anyy(w, g, 7, C(), nin, nout, x + 16),
     "forward a": lambda: anyy(words([(7, 0)] + [(6, 6)] * 3), 4, 7, C(words([(7, 0)] + [(6, 6)] * 3), 4), nin, nout, x),
     "forward b": lambda: anyy(words([(0, 7)] + [(6, 6)] * 3), 4, 7, C(words([(0, 7)] + [(6, 6)] * 3), 4), nin, nout, x),
     "self a": lambda: anyy(words([(6, 0)] + [(6, 6)] * 3), 4, 7, C(words([(6, 0)] + [(6, 6)] * 3), 4), nin, nout, x),
     "nonzero padding": lambda: anyy(w[:127] + [1], g, 7, C(w[:127] + [1]), nin, nout, x),
     "g=0": lambda: anyy([0] * 128, 0, 7, C([0] * 128, 0, nin, 1), nin, 1, 0),
     "nOut=0": lambda: anyy(w, g, 7, C(o=0), nin, 0, x),
     "nOut>g": lambda: anyy(words([(1, 1)]), 1, 7, C(words([(1, 1)]), 1), nin, 2, x),
     "nOut=9": lambda: any(c.prove_ok(w, g, 7, C(o=9), nin, 9, x, v)[0] for v in (out(signals(nin, gs, x), 9), out(signals(nin, gs, x), 9) & 255)),
     "nIn=17": lambda: anyy(w, g, 7, C(i=17), 17, nout, x),
     "g=129": lambda: anyy(bw, 129, 7, C(bw, 129, 16, 2), 16, 2, 5),
     "g=129, nIn=4: output reads an unconstrained signal": lambda: anyy(bw4, 129, 7, C(bw4, 129, 4, 1), 4, 1, 5),
     "gate word >= 2^48": lambda: anyy([(1 << 48)] + w[1:], g, 7, C([(1 << 48)] + w[1:]), nin, nout, x),
    }
    for nm, f in neg.items():
        if f(): return nm
    for k in (0, 1, 3, 9, 133):              # lying hints; 133 is the last gate slot when nIn = 4
        c2 = Circ(W + "/lie"); apply(c2); lying_signals(c2, k); assert c2.compile()[0]
        for _ in range(9999):
            gg = 128 if k == 133 else 24; gs2 = [(r.randrange(6 + i), r.randrange(max(0, i), 6 + i)) for i in range(gg)]; x2 = r.randrange(16)
            h, l = out(signals(4, gs2, x2), 4), out(signals(4, gs2, x2, k), 4)
            if h != l: break
        if c2.prove_ok(words(gs2), gg, 7, commitment(words(gs2), gg, 4, 4, 7), 4, 4, x2, l)[0]: return f"lying signal {k}"
    for ex in ("(((v & 0xFFFFFF) as u32) ^ 1, (v >> 24) as u32)", "(((v & 0xFFFFFF) as u32) + 16777216, ((v >> 24) as u32) - 1)"):
        c2 = Circ(W + "/lie"); apply(c2); lying_split(c2, ex); c2.compile(); gs2 = [(1 + i % 3, 2 + i % 4) for i in range(24)]
        if any(c2.prove_ok(words(gs2), 24, 7, commitment(words(gs2), 24, 4, 2, 7), 4, 2, 11, v)[0] for v in range(4)): return "lying split"
    return None

SKIP = set(open(sys.argv[4]).read().split('\n')) if len(sys.argv) > 4 else set()   # names already done
TODO = [m for m in MUT if m[0] not in SKIP]
# removing these changes nothing: the index checks and the array bound already imply them (see AUDIT.md)
REDUNDANT = {"tap02: drop range check on a", "tap02: drop range check on b", "tap02: drop nIn <= 16"}
bad = 0
for i, (name, f, old, new) in enumerate(TODO):
    if i % N != SH: continue
    def apply(c):
        if new is not None: c.sub(f, old, new)
    c = Circ(W + "/m"); apply(c); ok, e = c.compile()
    if not ok: print(f"{name} | DOES NOT COMPILE {e[-200:]!r}", flush=True); bad += 1; continue
    try: p = project(c)
    except AssertionError as z: p = "commit tool fails"
    try: a = audit(c, name, apply)
    except AssertionError as z: a = f"error {z}"
    print(f"{name} | project: {'KILLED by ' + p if p else 'SURVIVES'} | audit: {'KILLED by ' + a if a else 'survives'}", flush=True)
    if (p or a) if new is None else (not a and name not in REDUNDANT) or str(a).startswith("error"): bad += 1; print("  ^ UNEXPECTED", flush=True)
sys.exit(bad > 0)
