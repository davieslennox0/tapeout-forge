#!/usr/bin/env python3
"""Makes one 'Guess the circuit' puzzle.

Picks one of the eight rules at random (artifacts/rules.json), builds a NAND netlist for it, commits to the
netlist with a fresh salt, and makes 16 proofs (one per input). The rule is never printed and never written
to the repo: the secret file (rule, netlist, salt) goes to the path given on the command line, which must be
outside the repo and is written owner-only.

Public output: apps/web/public/guess/puzzle.json (commitment, shape, 16 proofs with public values).

Needs the pinned toolchain on PATH: nargo 1.0.0 and bb 5.3.0. Run from the repo root:
  python3 packages/private/tools/make-guess-puzzle.py <secret-out-path-outside-the-repo>
"""
import json, os, pathlib, re, secrets, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
CIRC = ROOT / "circuits"
RULES = json.loads((ROOT / "packages/private/artifacts/rules.json").read_text())
PUB_OUT = ROOT / "apps/web/public/guess/puzzle.json"
N_IN, N_OUT, MAX_GATES = 4, 1, 128
CHAIN = 1952


def run(cmd, cwd):
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True)


def nand_netlist(table):
    """Sum of products, built from NAND gates. Signals: 0,1 constants; 2..5 inputs; each gate adds one.
    The last gate is the output."""
    gates = []
    nxt = [2 + N_IN]

    def nand(a, b):
        gates.append((a, b))
        nxt[0] += 1
        return nxt[0] - 1

    def neg(a):
        return nand(a, a)

    def AND(a, b):
        return neg(nand(a, b))

    def OR(a, b):
        return nand(neg(a), neg(b))

    terms = []
    for x in range(1 << N_IN):
        if table[x] != 1:
            continue
        term = None
        for j in range(N_IN):
            lit = (2 + j) if (x >> j) & 1 else neg(2 + j)
            term = lit if term is None else AND(term, lit)
        terms.append(term)
    if not terms:
        raise SystemExit("constant rule: not used")
    out = terms[0]
    for t in terms[1:]:
        out = OR(out, t)
    # make sure the output is the last gate
    if out != nxt[0] - 1:
        out = neg(neg(out))
    return gates


def evaluate(gates, x):
    sig = [0, 1] + [(x >> j) & 1 for j in range(N_IN)]
    for a, b in gates:
        sig.append(1 - (sig[a] & sig[b]))
    return sig[-1]


def write_toml(path, d):
    lines = []
    for k, v in d.items():
        if isinstance(v, list):
            lines.append(f"{k} = [" + ", ".join(f'"{x}"' for x in v) + "]")
        else:
            lines.append(f'{k} = "{v}"')
    path.write_text("\n".join(lines) + "\n")


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: make-guess-puzzle.py <secret-out-path-outside-the-repo>")
    secret_out = pathlib.Path(sys.argv[1]).resolve()
    if str(secret_out).startswith(str(ROOT)):
        sys.exit("refusing: the secret file must be outside the repo")

    rule = RULES[secrets.randbelow(len(RULES))]
    table = rule["table"]
    gates = nand_netlist(table)
    if len(gates) > MAX_GATES:
        sys.exit("netlist too large for the circuit")
    assert all(evaluate(gates, x) == table[x] for x in range(16)), "netlist does not match its rule"
    salt = int.from_bytes(os.urandom(31), "big")
    words = [str(a + (b << 24)) for a, b in gates] + ["0"] * (MAX_GATES - len(gates))

    with tempfile.TemporaryDirectory(prefix="guess-") as tmp:
        tmp = pathlib.Path(tmp)
        write_toml(CIRC / "commit" / "Prover_c.toml", {"gates": words, "g": str(len(gates)), "salt": str(salt),
                                                      "n_in": str(N_IN), "n_out": str(N_OUT)})
        p = run(["nargo", "execute", "--package", "commit", "--prover-name", "Prover_c", "commit_c"], CIRC)
        (CIRC / "commit" / "Prover_c.toml").unlink(missing_ok=True)
        if p.returncode != 0:
            sys.exit("commit witness failed")
        commit = int(re.findall(r"0x[0-9a-fA-F]+", p.stdout)[-1], 16)

        if run(["nargo", "compile", "--package", "private_tap"], CIRC).returncode != 0:
            sys.exit("compile failed")
        circ_json = CIRC / "target" / "private_tap.json"
        vk_dir = tmp / "vk"
        vk_dir.mkdir()
        if run(["bb", "write_vk", "-t", "evm", "-b", str(circ_json), "-o", str(vk_dir)], ROOT).returncode != 0:
            sys.exit("write_vk failed")

        proofs = []
        for x in range(1 << N_IN):
            y = table[x]
            name = f"x{x}"
            write_toml(CIRC / "private_tap" / f"Prover_{name}.toml",
                       {"gates": words, "g": str(len(gates)), "salt": str(salt), "commit": str(commit),
                        "n_in": str(N_IN), "n_out": str(N_OUT), "x": str(x), "y": str(y),
                        "binding": [str(CHAIN), "0", "0", "0"]})
            p = run(["nargo", "execute", "--package", "private_tap", "--prover-name", f"Prover_{name}", name], CIRC)
            (CIRC / "private_tap" / f"Prover_{name}.toml").unlink(missing_ok=True)
            if p.returncode != 0:
                sys.exit(f"witness for input {x} failed")
            pdir = tmp / name
            pdir.mkdir()
            if run(["bb", "prove", "-t", "evm", "-b", str(circ_json), "-k", str(vk_dir / "vk"),
                    "-w", str(CIRC / "target" / f"{name}.gz"), "-o", str(pdir)], ROOT).returncode != 0:
                sys.exit(f"prove for input {x} failed")
            if run(["bb", "verify", "-t", "evm", "-k", str(vk_dir / "vk"), "-p", str(pdir / "proof"),
                    "-i", str(pdir / "public_inputs")], ROOT).returncode != 0:
                sys.exit(f"verify for input {x} failed")
            proofs.append({"x": x, "y": y, "proof": (pdir / "proof").read_bytes().hex(),
                           "publicInputs": (pdir / "public_inputs").read_bytes().hex()})

    PUB_OUT.parent.mkdir(parents=True, exist_ok=True)
    PUB_OUT.write_text(json.dumps({"version": 2, "circuit": "private_tap", "chainId": CHAIN,
                                   "commit": hex(commit), "nIn": N_IN, "nOut": N_OUT, "proofs": proofs},
                                  indent=1) + "\n")
    fd = os.open(secret_out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"rule": rule["id"], "gates": gates, "salt": str(salt), "commit": hex(commit)}, f)
    # Deliberately silent about which rule was chosen.
    print(f"wrote public puzzle: {PUB_OUT.relative_to(ROOT)} ({len(proofs)} proofs)")
    print("wrote secret file outside the repo (owner-only)")


if __name__ == "__main__":
    main()
