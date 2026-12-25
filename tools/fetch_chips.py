#!/usr/bin/env python3
"""Read-only: pick 10 eligible combinational circuits from the 200-sample and record their on-chain
netlist and the processor's own eval() outputs for three inputs each. Uses only eth_call.
Nothing is sent to any chain."""
import json, random, re, subprocess, sys, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[1]
RPC = "https://rpc.xlayer.tech"
SAMPLE = ROOT / "spikes/sealed-proof/product-scope/chain200.json"   # from the earlier product-scope research
OUT = ROOT / "tools/chips/chips.json"

def cast(*args):
    p = subprocess.run(["cast", "call", *args, "--rpc-url", RPC], capture_output=True, text=True, timeout=120)
    if p.returncode != 0:
        raise RuntimeError(p.stderr[-300:])
    return p.stdout.strip()

rows = json.loads(SAMPLE.read_text())
elig = [r for r in rows if r["latch"] == 0 and r["ref"] == 0 and 1 <= r["nIn"] <= 16
        and 1 <= r["nOut"] <= 8 and 1 <= r["gateCount_onchain"] <= 128]
print("eligible in 200-sample:", len(elig), file=sys.stderr)
rng = random.Random(20261226)
pick = rng.sample(elig, 10)
chips = []
for r in pick:
    proc, cid = r["key"].split(":")
    info = cast(proc, "circuitInfo(uint256)(uint32,uint32,uint32,uint32)", cid)
    nin, nout, nstate, gc = [int(v) for v in re.findall(r"\d+", info)][:4]
    assert (nin, nout, nstate) == (r["nIn"], r["nOut"], 0), "chain info changed"
    raw = cast(proc, "netlist(uint256)(bytes)", cid)
    net = bytes.fromhex(raw[2:])
    assert len(net) == 7 * gc, "netlist length does not match gate count"
    evals = []
    for _ in range(3):
        x = rng.randrange(1 << nin)
        nbytes = (nin + 7) // 8 or 1
        inp = x.to_bytes(nbytes, "little")
        out = cast(proc, "eval(uint256,bytes)(bytes)", cid, "0x" + inp.hex())
        ob = bytes.fromhex(out[2:])
        y = int.from_bytes(ob, "little") & ((1 << nout) - 1)
        evals.append({"x": x, "y": y})
    chips.append({"processor": proc, "id": int(cid), "nIn": nin, "nOut": nout, "gates": gc,
                  "netlist_hex": raw[2:], "eval": evals})
    print(f"chip {proc}:{cid} nIn={nin} nOut={nout} gates={gc} evals={[e['y'] for e in evals]}", file=sys.stderr)
OUT.write_text(json.dumps({"source": "X Layer chain 196, read with eth_call only; picked from the 200-sample with seed 20261226",
                           "chips": chips}, indent=1))
print("wrote", OUT)
