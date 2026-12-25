import json, collections, importlib.util, sys
sys.argv=["x"]
spec = importlib.util.spec_from_file_location("rc", "readchain.py")
src = open("readchain.py").read().split("out = []")[0]   # reuse cast() and parse() only
ns = {}; exec(src, ns); cast, parse = ns["cast"], ns["parse"]
import re
R = json.load(open("chain200.json"))

def blockers(nin, nout, nstate, p):
    b = set()
    if nout != 1: b.add("multi_output")
    if p["consts"]: b.add("constants")
    if nin == 0: b.add("zero_inputs")
    if nin > 20: b.add("over_20_inputs")
    if nstate > 0 or p["latch"] > 0: b.add("latch")
    if p["ref"] > 0: b.add("ref")
    return b

memo = {}
def target_features(addr, cid, depth=0):
    """Blockers of a referenced circuit (its own blockers, plus its REF targets, to depth 4)."""
    key = f"{addr}:{cid}"
    if key in memo: return memo[key]
    info = cast(addr, "circuitInfo(uint256)(uint32,uint32,uint32,uint32)", str(cid))
    nin, nout, nstate, gc = [int(x) for x in re.findall(r"\d+", info)][:4]
    raw = cast(addr, "netlist(uint256)(bytes)", str(cid))
    p = parse(bytes.fromhex(raw[2:]), nin, nout)
    own = blockers(nin, nout, nstate, p)
    if p["ref"] and depth < 4:
        for ra in p["refs"]:
            pass  # refs are addresses only; need ids: re-parse below
    memo[key] = own
    return own

# Detailed REF handling: re-parse to get (addr, id) pairs for REF gates
def ref_targets(b, nin):
    i = 0; n_sig = 2 + nin; out = []
    while i < len(b):
        op = b[i]
        if op == 0: i += 7; n_sig += 1
        elif op == 1: i += 4; n_sig += 1
        else:
            nI = b[i+29]; nO = b[i+30]
            out.append(("0x" + b[i+1:i+21].hex(), int.from_bytes(b[i+21:i+29], "big")))
            i += 31 + 3*nI; n_sig += nO
    return out

def closure_blockers(addr, cid, depth=0, seen=None):
    seen = seen if seen is not None else set()
    key = f"{addr}:{cid}"
    if key in seen or depth > 4: return set()
    seen.add(key)
    info = cast(addr, "circuitInfo(uint256)(uint32,uint32,uint32,uint32)", str(cid))
    nin, nout, nstate, gc = [int(x) for x in re.findall(r"\d+", info)][:4]
    raw = cast(addr, "netlist(uint256)(bytes)", str(cid))
    b = bytes.fromhex(raw[2:])
    p = parse(b, nin, nout)
    own = blockers(nin, nout, nstate, p)
    own.discard("ref")
    if p["ref"]:
        for ta, tid in ref_targets(b, nin):
            own |= closure_blockers(ta, tid, depth+1, seen)
    return own

rows = []
for r in R:
    proc, cid = r["key"].split(":")
    raw = cast(proc, "netlist(uint256)(bytes)", cid)
    b = bytes.fromhex(raw[2:])
    p = parse(b, r["nIn"], r["nOut"])
    bl = blockers(r["nIn"], r["nOut"], r["nState"], p)
    if p["ref"]:
        # expansion view: what would remain if REF were inlined
        rb = set()
        for ta, tid in ref_targets(b, r["nIn"]):
            rb |= closure_blockers(ta, tid)
        exp = (bl - {"ref"}) | rb
    else:
        exp = bl
    rows.append(dict(key=r["key"], blockers=sorted(bl), after_ref_expansion=sorted(exp), gates=r["gateCount_onchain"], nIn=r["nIn"], nOut=r["nOut"]))
json.dump(rows, open("classified.json","w"), indent=1)

N = len(rows)
supported = [x for x in rows if not x["blockers"]]
print("supported now:", len(supported), f"({100*len(supported)/N:.1f}%)")
cnt = collections.Counter(tuple(x["blockers"]) for x in rows)
print("blocker combinations (count):")
for k,v in cnt.most_common(): print("  ", k or "(none)", v)
print("\nIf ONLY this one feature is added (circuits blocked solely by it become supported):")
for f in ["multi_output","constants","ref","over_20_inputs","latch","zero_inputs"]:
    n = sum(1 for x in rows if set(x["blockers"]) <= {f} and f in x["blockers"]) + len(supported)
    print(f"  {f}: {n} ({100*n/N:.1f}%)")
print("\nREF expansion (inline referenced circuits; checks their blockers too):")
ref_rows=[x for x in rows if "ref" in x["blockers"]]
print("  REF circuits in sample:", len(ref_rows))
for x in ref_rows: print("  ", x["key"], "after expansion:", x["after_ref_expansion"])
