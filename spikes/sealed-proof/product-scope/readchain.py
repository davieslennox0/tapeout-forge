import json, re, subprocess, sys, time
RPC = "https://rpc.xlayer.tech"
keys = json.load(open("sample_keys.json"))
a = json.load(open("src/data/analysis.json"))["circuits"]

def cast(*args):
    for attempt in range(3):
        p = subprocess.run(["cast", "call", *args, "--rpc-url", RPC], capture_output=True, text=True, timeout=60)
        if p.returncode == 0:
            return p.stdout.strip()
        time.sleep(2)
    raise RuntimeError(p.stderr[-300:])

def parse(b, nin, nout):
    """TAP-02 gate stream: returns counts and whether constants / REF / LATCH appear."""
    i = 0; nand = latch = ref = 0; consts = False; refs = []
    n_sig = 2 + nin
    while i < len(b):
        op = b[i]
        if op == 0:
            if i + 7 > len(b): raise ValueError("truncated NAND")
            x = int.from_bytes(b[i+1:i+4],"big"); y = int.from_bytes(b[i+4:i+7],"big")
            if x < 2 or y < 2: consts = True
            nand += 1; i += 7; n_sig += 1
        elif op == 1:
            if i + 4 > len(b): raise ValueError("truncated LATCH")
            d = int.from_bytes(b[i+1:i+4],"big")
            if d < 2: consts = True
            latch += 1; i += 4; n_sig += 1
        elif op == 2:
            if i + 31 > len(b): raise ValueError("truncated REF")
            nIn = b[i+29]; nOut = b[i+30]
            ins = [int.from_bytes(b[i+31+3*k:i+34+3*k],"big") for k in range(nIn)]
            if any(s < 2 for s in ins): consts = True
            refs.append(b[i+1:i+21].hex()); ref += 1
            i += 31 + 3*nIn; n_sig += nOut
        else:
            raise ValueError(f"unknown opcode {op}")
    return dict(nand=nand, latch=latch, ref=ref, consts=consts, refs=refs, total_signals=n_sig, consumed=i==len(b))

out = []
for k, key in enumerate(keys):
    proc, cid = key.split(":")
    t = a[key]
    info = cast(proc, "circuitInfo(uint256)(uint32,uint32,uint32,uint32)", cid)
    nin, nout, nstate, gcount = [int(x) for x in re.findall(r"\d+", info)][:4]
    raw = cast(proc, "netlist(uint256)(bytes)", cid)
    b = bytes.fromhex(raw[2:])
    p = parse(b, nin, nout)
    rec = dict(key=key, nIn=nin, nOut=nout, nState=nstate, gateCount_onchain=gcount, bytes=len(b),
               nand=p["nand"], latch=p["latch"], ref=p["ref"], consts=p["consts"], consumed=p["consumed"],
               tapescope_nIn=t["nIn"], tapescope_nOut=t["nOut"], tapescope_gates=t["gateCount"])
    out.append(rec)
    if k % 50 == 0: print("done", k, file=sys.stderr)
json.dump(out, open("chain200.json","w"), indent=1)
print("wrote", len(out))
