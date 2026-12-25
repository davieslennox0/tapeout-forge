#!/usr/bin/env python3
"""private-run spike: test circuits only.

Builds random test netlists (16, 64, 128 gates), commits to each, creates the witnesses,
checks the rejection cases, proves and verifies, exports the Solidity verifier and writes the
fixtures the contract tests read. The salt and netlists are generated here and never printed.
"""
import json, os, random, re, shutil, subprocess, sys, time, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
CIRC = ROOT / "circuits"
OUT = pathlib.Path(sys.argv[1]).resolve()
OUT.mkdir(parents=True, exist_ok=True)
PRIV = CIRC / "private_tap"
MAX_GATES = 128
# binding: chain id, contract address, caller (the contract tests use the same values); the nonce is the question id
CHAIN, CONTRACT, CALLER, ASKER = 196, 0x1A7, 0xA11CE, 0xCA501
# (gates, nIn, nOut)
CASES = [(16, 4, 1), (64, 8, 2), (128, 16, 4)]
summary = {"cases": [], "tools": {}}


def run(cmd, cwd, timed=None):
    full = cmd
    tfile = None
    if timed:
        tfile = OUT / f"{timed}.time"
        full = ["/usr/bin/time", "-v", "-o", str(tfile)] + cmd
    t = time.time()
    p = subprocess.run(full, cwd=cwd, capture_output=True, text=True)
    dt = time.time() - t
    rss = None
    if tfile and tfile.exists():
        m = re.search(r"Maximum resident set size \(kbytes\): (\d+)", tfile.read_text())
        rss = int(m.group(1)) if m else None
    return p, dt, rss


def question_id(commit, x, n=0):
    """PrivateTap.questionId: keccak256(chain, contract, owner, commit, x, asker, asker's counter) >> 8."""
    data = b"".join(v.to_bytes(32, "big") for v in (CHAIN, CONTRACT, CALLER, commit, x, ASKER, n))
    p = subprocess.run(["cast", "keccak", "0x" + data.hex()], capture_output=True, text=True, check=True)
    return int(p.stdout.strip(), 16) >> 8


def tap02_bytes(gates):
    out = bytearray()
    for a, b in gates:
        out += bytes([0]) + a.to_bytes(3, "big") + b.to_bytes(3, "big")
    return bytes(out)


def words_from_tap02(bs):
    assert len(bs) % 7 == 0
    return [int.from_bytes(bs[i + 1:i + 4], "big") + (int.from_bytes(bs[i + 4:i + 7], "big") << 24)
            for i in range(0, len(bs), 7)]


def simulate(n_in, gates, n_out, x):
    sig = [0, 1] + [(x >> j) & 1 for j in range(n_in)]
    for a, b in gates:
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


def netlist(g, n_in, n_out, rng):
    gates = []
    for i in range(g):
        lim = 2 + n_in + i
        gates.append((rng.randrange(lim), rng.randrange(lim)))
    return gates


def main():
    rng = random.Random(20261225)
    # the verifier is generated once from the compiled circuit
    p, dt, _ = run(["nargo", "compile"], CIRC)
    assert p.returncode == 0, p.stderr[-2000:]
    tv = subprocess.run(["bb", "--version"], capture_output=True, text=True)
    summary["tools"]["bb"] = tv.stdout.strip()
    summary["tools"]["nargo"] = subprocess.run(["nargo", "--version"], capture_output=True, text=True).stdout.strip()
    vk_dir = OUT / "vk"
    vk_dir.mkdir(exist_ok=True)
    p, dt, _ = run(["bb", "write_vk", "-t", "evm",
                    "-b", str(CIRC / "target" / "private_tap.json"), "-o", str(vk_dir)], CIRC)
    assert p.returncode == 0, p.stderr[-2000:]
    sol = ROOT / "tap-verifier" / "src" / "HonkVerifier.sol"
    p, dt, _ = run(["bb", "write_solidity_verifier", "-k", str(vk_dir / "vk"), "-o", str(sol)], CIRC)
    assert p.returncode == 0, p.stderr[-2000:]
    summary["verifier_bytes"] = sol.stat().st_size

    for g, n_in, n_out in CASES:
        name = f"g{g}"
        rec = {"gates": g, "n_in": n_in, "n_out": n_out, "rejections": {}}
        gates = netlist(g, n_in, n_out, rng)
        raw = tap02_bytes(gates)
        words = words_from_tap02(raw) + [0] * (MAX_GATES - g)
        assert len(words) == MAX_GATES
        salt = int.from_bytes(os.urandom(31), "big")  # never printed
        x = rng.randrange(1 << n_in)
        y = simulate(n_in, gates, n_out, x)
        rec["x"], rec["y"] = x, y

        # 1. commitment (computed by the Noir commit tool, so it matches the circuit)
        write_toml(CIRC / "commit" / "Prover_c.toml",
                   {"gates": [str(w) for w in words], "g": str(g), "salt": str(salt),
                    "n_in": str(n_in), "n_out": str(n_out)})
        p, dt, _ = run(["nargo", "execute", "--package", "commit", "--prover-name", "Prover_c", "commit_c"], CIRC)
        assert p.returncode == 0, p.stderr[-2000:]
        m = re.findall(r"0x[0-9a-fA-F]+|\b\d{20,}\b", p.stdout)
        commit = int(m[-1], 0)
        rec["commit_hex"] = hex(commit)
        qid = question_id(commit, x)

        def priv_toml(tag, gw=words, gg=g, s=salt, c=commit, ni=n_in, no=n_out, xx=x, yy=y, bind=None):
            bind = bind or [CHAIN, CONTRACT, CALLER, qid]
            write_toml(PRIV / f"Prover_{tag}.toml",
                       {"gates": [str(w) for w in gw], "g": str(gg), "salt": str(s), "commit": str(c),
                        "n_in": str(ni), "n_out": str(no), "x": str(xx), "y": str(yy),
                        "binding": [str(b) for b in bind]})
            return ["nargo", "execute", "--package", "private_tap", "--prover-name", f"Prover_{tag}", tag]

        # 2. honest witness
        p, dt, _ = run(priv_toml(f"{name}_good"), CIRC, timed=None)
        assert p.returncode == 0, "honest witness failed: " + p.stderr[-2000:]
        rec["witness_s"] = round(dt, 2)

        # 3. rejection cases: each must fail to produce a witness
        bad = list(words)
        a0 = bad[0] & 0xFFFFFF
        bad[0] = a0 + (a0 << 24)  # gate 0 becomes NAND(a, a)
        cases = {
            "wrong_output": priv_toml(f"{name}_neg_out", yy=y ^ 1),
            "changed_gate": priv_toml(f"{name}_neg_gate", gw=bad),
            "wrong_salt": priv_toml(f"{name}_neg_salt", s=salt + 1),
            "wrong_nIn": priv_toml(f"{name}_neg_nin", ni=n_in + 1 if n_in < 16 else n_in - 1),
        }
        for key, cmd in cases.items():
            p, _, _ = run(cmd, CIRC)
            ok_reject = p.returncode != 0
            rec["rejections"][key] = "rejected" if ok_reject else "ACCEPTED (bug)"
            if not ok_reject:
                raise SystemExit(f"{name}: {key} was accepted by the circuit")

        # 4. prove (succinct UltraHonk, keccak for EVM), verify
        pdir = OUT / name
        pdir.mkdir(exist_ok=True)
        p, dt, rss = run(["bb", "prove", "-t", "evm",
                           "-b", str(CIRC / "target" / "private_tap.json"),
                           "-k", str(vk_dir / "vk"),
                           "-w", str(CIRC / "target" / f"{name}_good.gz"),
                           "-o", str(pdir)], CIRC, timed=f"{name}_prove")
        assert p.returncode == 0, p.stderr[-2000:]
        rec["prove_s"], rec["prove_peak_rss_mb"] = round(dt, 1), (rss // 1024 if rss else None)
        rec["proof_bytes"] = (pdir / "proof").stat().st_size
        rec["public_inputs_bytes"] = (pdir / "public_inputs").stat().st_size
        p, dt, _ = run(["bb", "verify", "-t", "evm",
                        "-k", str(vk_dir / "vk"), "-p", str(pdir / "proof"), "-i", str(pdir / "public_inputs")], CIRC)
        rec["verify_ok"] = p.returncode == 0
        rec["verify_s"] = round(dt, 3)
        assert p.returncode == 0, p.stderr[-2000:]

        # 5. fixtures for the contract tests: proof bytes and the public values
        fx = ROOT / "tap-verifier" / "test" / "fixtures" / name
        fx.mkdir(parents=True, exist_ok=True)
        shutil.copy(pdir / "proof", fx / "proof")
        (fx / "params.json").write_text(json.dumps({"commit": str(commit), "n_in": str(n_in),
                                                    "n_out": str(n_out), "x": str(x), "y": str(y),
                                                    "id": str(qid)}))
        summary["cases"].append(rec)
        print(f"{name}: prove {rec['prove_s']} s, rss {rec['prove_peak_rss_mb']} MB, proof {rec['proof_bytes']} B, verify ok={rec['verify_ok']}")

    (OUT / "summary.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
