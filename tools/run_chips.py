#!/usr/bin/env python3
"""Prove real X Layer chips (test circuits only, local proofs). For each chip:
  - python simulation of its TAP-02 netlist must equal the processor's eval() output (3 inputs)
  - the circuit must accept the processor's output (witness) and reject a flipped output
  - prove and verify each input once; then prove the first input 10 times for timing.
Usage: run_chips.py <out-dir>   (run after run_cases.py: needs out/vk and the compiled circuit)"""
import json, os, pathlib, re, shutil, statistics, subprocess, sys, time
ROOT = pathlib.Path(__file__).resolve().parents[1]
CIRC = ROOT / "circuits"
OUT = pathlib.Path(sys.argv[1]).resolve()
CHIPS = json.loads((ROOT / "tools/chips/chips.json").read_text())["chips"]
MAX_GATES = 128
CHAIN, CONTRACT, CALLER, NONCE = 196, 0x1A7, 0xA11CE, 1
REPS = 10
VK = OUT / "vk" / "vk"


def run(cmd, cwd=CIRC):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)
    return p


def words_from_hex(h):
    b = bytes.fromhex(h)
    assert len(b) % 7 == 0
    words = []
    for i in range(0, len(b), 7):
        assert b[i] == 0, "not a NAND record (latch or ref): chip not combinational"
        a = int.from_bytes(b[i + 1:i + 4], "big")
        c = int.from_bytes(b[i + 4:i + 7], "big")
        words.append(a + (c << 24))
    return words


def simulate(n_in, words, n_out, x):
    gates = [(w & 0xFFFFFF, w >> 24) for w in words]
    sig = [0, 1] + [(x >> j) & 1 for j in range(n_in)]
    for a, b in gates:
        assert a < len(sig) and b < len(sig), "gate reads a future signal"
        sig.append(1 - (sig[a] & sig[b]))
    outs = sig[len(sig) - n_out:]
    return sum(bit << k for k, bit in enumerate(outs))


def write_toml(path, d):
    lines = []
    for k, v in d.items():
        if isinstance(v, list):
            lines.append(f"{k} = [" + ", ".join(f'"{x}"' for x in v) + "]")
        else:
            lines.append(f'{k} = "{v}"')
    path.write_text("\n".join(lines) + "\n")


def main():
    results = {"chips": [], "reps_s": []}
    for ci, chip in enumerate(CHIPS):
        n_in, n_out, g = chip["nIn"], chip["nOut"], chip["gates"]
        words = words_from_hex(chip["netlist_hex"])
        assert len(words) == g
        padded = words + [0] * (MAX_GATES - g)
        salt = int.from_bytes(os.urandom(31), "big")  # never printed
        write_toml(CIRC / "commit" / "Prover_c.toml",
                   {"gates": [str(w) for w in padded], "g": str(g), "salt": str(salt), "n_in": str(n_in), "n_out": str(n_out)})
        p = run(["nargo", "execute", "--package", "commit", "--prover-name", "Prover_c", "chip_commit"])
        assert p.returncode == 0, p.stderr[-1500:]
        commit = int(re.findall(r"0x[0-9a-fA-F]+|\b\d{20,}\b", p.stdout)[-1], 0)
        rec = {"processor": chip["processor"], "id": chip["id"], "nIn": n_in, "nOut": n_out, "gates": g,
               "inputs": []}
        for j, ev in enumerate(chip["eval"]):
            x, y_chain = ev["x"], ev["y"]
            y_py = simulate(n_in, words, n_out, x)
            assert y_py == y_chain, f"chip {ci}: python sim {y_py} != processor eval {y_chain}"
            tag = f"chip{ci}_{j}"
            pubs = {"commit": str(commit), "n_in": str(n_in), "n_out": str(n_out), "x": str(x), "y": str(y_chain),
                    "binding": [str(CHAIN), str(CONTRACT), str(CALLER), str(NONCE)]}
            write_toml(CIRC / "private_tap" / f"Prover_{tag}.toml",
                       {"gates": [str(w) for w in padded], "g": str(g), "salt": str(salt), **pubs})
            neg = dict(pubs, y=str(y_chain ^ 1))
            write_toml(CIRC / "private_tap" / f"Prover_{tag}_neg.toml",
                       {"gates": [str(w) for w in padded], "g": str(g), "salt": str(salt), **neg})
            p = run(["nargo", "execute", "--package", "private_tap", "--prover-name", f"Prover_{tag}", tag])
            assert p.returncode == 0, "circuit rejected processor's own output: " + p.stderr[-1500:]
            p = run(["nargo", "execute", "--package", "private_tap", "--prover-name", f"Prover_{tag}_neg", tag + "_neg"])
            assert p.returncode != 0, "flipped output was accepted"
            pdir = OUT / "chips" / tag
            pdir.mkdir(parents=True, exist_ok=True)
            p = run(["bb", "prove", "-t", "evm", "-b", str(CIRC / "target" / "private_tap.json"),
                     "-k", str(VK), "-w", str(CIRC / "target" / f"{tag}.gz"), "-o", str(pdir)])
            assert p.returncode == 0, p.stderr[-1500:]
            p = run(["bb", "verify", "-t", "evm", "-k", str(VK), "-p", str(pdir / "proof"), "-i", str(pdir / "public_inputs")])
            assert p.returncode == 0, p.stderr[-1500:]
            rec["inputs"].append({"x": x, "y_processor": y_chain, "y_python": y_py, "match": True,
                                  "flipped_rejected": True, "verified": True})
        # timing: repeat proving the first input
        tag = f"chip{ci}_0"
        reps = []
        for k in range(REPS):
            pdir = OUT / "chips" / tag / f"rep{k}"
            pdir.mkdir(parents=True, exist_ok=True)
            t = time.perf_counter()
            p = run(["bb", "prove", "-t", "evm", "-b", str(CIRC / "target" / "private_tap.json"),
                     "-k", str(VK), "-w", str(CIRC / "target" / f"{tag}.gz"), "-o", str(pdir)])
            dt = time.perf_counter() - t
            assert p.returncode == 0, p.stderr[-1500:]
            p = run(["bb", "verify", "-t", "evm", "-k", str(VK), "-p", str(pdir / "proof"), "-i", str(pdir / "public_inputs")])
            assert p.returncode == 0
            reps.append(round(dt, 3))
        rec["rep_prove_s"] = reps
        results["reps_s"].extend(reps)
        rec["proof_bytes"] = (OUT / "chips" / tag / "rep0" / "proof").stat().st_size
        results["chips"].append(rec)
        print(f"chip {ci}: nIn={n_in} nOut={n_out} gates={g} all {len(chip['eval'])} outputs match processor; reps median {statistics.median(reps)} s")
    r = results["reps_s"]
    results["overall"] = {"n": len(r), "min_s": min(r), "median_s": statistics.median(r), "max_s": max(r)}
    (OUT / "chips_summary.json").write_text(json.dumps(results, indent=1))
    print("OVERALL prove time over", len(r), "runs:", results["overall"])


if __name__ == "__main__":
    main()
