import json, sys, subprocess, time
d = json.load(open("stop8.json"))
NIN, W, B = 18, 8, 240
R = 1 << NIN
W0 = 2 + NIN
sa, sb = d["sa"], d["sb"]
G = len(sa)
gates = [(row.index(1), sb[i].index(1)) for i, row in enumerate(sa)]
assert all(sa[i].index(1) < W0 + i and sb[i].index(1) < W0 + i for i in range(G)), "not topological"
OUT = W0 + G - 1
# table
tbl = []
limbs = d["table"]
for r in range(R):
    l, k = divmod(r, B)
    tbl.append((int(limbs[l]) >> k) & 1)
# evaluate netlist: signal 0=0, 1=1, 2..19 inputs (bit k-2 of r), then gates
def ev(r):
    s = [0, 1] + [(r >> i) & 1 for i in range(NIN)]
    for p, q in gates:
        s.append(1 - (s[p] & s[q]))
    return s[OUT]
mism = sum(1 for r in range(R) if ev(r) != tbl[r])
print("gates", G, "output", OUT, "netlist-vs-table mismatches:", mism)
# rule formula as in mk.mjs: (a < b) | bit16 | bit17, a = bits 0..7, b = bits 8..15
def rule(r):
    a = r & 0xFF; b = (r >> 8) & 0xFF
    return int(a < b or (r >> 16) & 1 or (r >> 17) & 1)
print("rule-vs-table mismatches:", sum(1 for r in range(R) if rule(r) != tbl[r]))
json.dump({"n_inputs": NIN, "gates": gates, "output": OUT}, open("netlist.json", "w"))
print("wrote netlist.json")
