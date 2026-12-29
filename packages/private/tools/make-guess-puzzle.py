#!/usr/bin/env python3
"""Makes the 'Guess the circuit' puzzle: one hidden 4-input NAND netlist, a commitment to it, and
16 pre-made proofs (one per input). The page shows only the public parts.

The netlist and salt are secret. They are written to SECRET_OUT (outside the repo, mode 600) and are
never printed. Public output: apps/web/public/guess/puzzle.json (commit, shape, 16 proofs, public values).

Needs the pinned toolchain on PATH: nargo 1.0.0 and bb 5.3.0 (see the private-run spike's
scripts/tool-versions.sh). Run from the repo root:
  python3 packages/private/tools/make-guess-puzzle.py <secret-out-path>
"""
import json, os, random, re, subprocess, sys, pathlib, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[3]
CIRC = ROOT / "circuits"
PUB_OUT = ROOT / "apps/web/public/guess/puzzle.json"
SECRET_OUT = pathlib.Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
if SECRET_OUT is None or str(SECRET_OUT).startswith(str(ROOT)):
    sys.exit("usage: make-guess-puzzle.py <secret-out-path outside the repo>")

N_IN, N_OUT, GATES, MAX_GATES = 4, 1, 16, 128
CHAIN, BINDING_ZERO = 1952, 0
ENV = dict(os.environ)


def run(cmd, cwd):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, env=ENV)
    return p


def netlist(rng):
    gates = []
    for i in range(GATES):
        lim = 2 + N_IN + i
        gates.append((rng.randrange(lim), rng.randrange(lim)))
    return gates


def table(gates):
    return [simulate(gates, x) for x in range(1 << N_IN)]


def interesting(gates):
    """A puzzle worth guessing: the output is not constant, depends on every input, and is not a
    single input or its negation."""
    t = table(gates)
    if len(set(t)) < 2:
        return False
    for i in range(N_IN):
        if all(t[x] == t[x ^ (1 << i)] for x in range(1 << N_IN)):
            return False  # ignores input i
    for i in range(N_IN):
        lit = [(x >> i) & 1 for x in range(1 << N_IN)]
        if t == lit or t == [1 - v for v in lit]:
            return False
    return True


def simulate(gates, x):
    sig = [0, 1] + [(x >> j) & 1 for j in range(N_IN)]
    for a, b in gates:
        sig.append(1 - (sig[a] & sig[b]))
    return sig[-1]


def words(gates):
    w = []
    for a, b in gates:
        w.append(a + (b << 24))
    return w + [0] * (MAX_GATES - len(gates))


def write_toml(path, d):
    lines = []
    for k, v in d.items():
        if isinstance(v, list):
            lines.append(f"{k} = [" + ", ".join(f'"{x}"' for x in v) + "]")
        else:
            lines.append(f'{k} = "{v}"')
    path.write_text("\n".join(lines) + "\n")


def main():
    rng = random.Random(int.from_bytes(os.urandom(8), "big"))  # fresh per run; never printed
    gates = netlist(rng)
    while not interesting(gates):
        gates = netlist(rng)
    salt = int.from_bytes(os.urandom(31), "big")
    w = words(gates)

    with tempfile.TemporaryDirectory(prefix="guess-") as tmp:
        tmp = pathlib.Path(tmp)
        # 1. commitment, from the Noir commit circuit (so it matches the proving circuit)
        write_toml(CIRC / "commit" / "Prover_c.toml",
                   {"gates": [str(x) for x in w], "g": str(GATES), "salt": str(salt),
                    "n_in": str(N_IN), "n_out": str(N_OUT)})
        p = run(["nargo", "execute", "--package", "commit", "--prover-name", "Prover_c", "commit_c"], CIRC)
        if p.returncode != 0:
            sys.exit("commit witness failed")
        commit = int(re.findall(r"0x[0-9a-fA-F]+|\b\d{20,}\b", p.stdout)[-1], 0)
        (CIRC / "commit" / "Prover_c.toml").unlink()

        # 2. compile the proving circuit and its verification key (for the tests; the page computes its own)
        if run(["nargo", "compile", "--package", "private_tap"], CIRC).returncode != 0:
            sys.exit("compile failed")
        circ_json = CIRC / "target" / "private_tap.json"
        vk_dir = tmp / "vk"
        vk_dir.mkdir()
        if run(["bb", "write_vk", "-t", "evm", "-b", str(circ_json), "-o", str(vk_dir)], ROOT).returncode != 0:
            sys.exit("write_vk failed")

        proofs = []
        for x in range(1 << N_IN):
            y = simulate(gates, x)
            name = f"x{x}"
            write_toml(CIRC / "private_tap" / f"Prover_{name}.toml",
                       {"gates": [str(v) for v in w], "g": str(GATES), "salt": str(salt), "commit": str(commit),
                        "n_in": str(N_IN), "n_out": str(N_OUT), "x": str(x), "y": str(y),
                        "binding": [str(CHAIN), str(BINDING_ZERO), str(BINDING_ZERO), str(BINDING_ZERO)]})
            p = run(["nargo", "execute", "--package", "private_tap", "--prover-name", f"Prover_{name}", name], CIRC)
            (CIRC / "private_tap" / f"Prover_{name}.toml").unlink()
            if p.returncode != 0:
                sys.exit(f"witness for input {x} failed")
            pdir = tmp / name
            pdir.mkdir()
            wit = CIRC / "target" / f"{name}.gz"
            if run(["bb", "prove", "-t", "evm", "-b", str(circ_json), "-k", str(vk_dir / "vk"),
                    "-w", str(wit), "-o", str(pdir)], ROOT).returncode != 0:
                sys.exit(f"prove for input {x} failed")
            if run(["bb", "verify", "-t", "evm", "-k", str(vk_dir / "vk"), "-p", str(pdir / "proof"),
                    "-i", str(pdir / "public_inputs")], ROOT).returncode != 0:
                sys.exit(f"verify for input {x} failed")
            proofs.append({"x": x, "y": y,
                           "proof": (pdir / "proof").read_bytes().hex(),
                           "publicInputs": (pdir / "public_inputs").read_bytes().hex()})

    # Public part: no netlist, no salt, no gate list.
    PUB_OUT.parent.mkdir(parents=True, exist_ok=True)
    PUB_OUT.write_text(json.dumps({
        "version": 1,
        "circuit": "private_tap",
        "chainId": CHAIN,
        "commit": hex(commit),
        "nIn": N_IN,
        "nOut": N_OUT,
        "proofs": proofs,
    }, indent=1) + "\n")

    # Secret part: outside the repo, owner-only.
    SECRET_OUT.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(SECRET_OUT, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"gates": gates, "salt": str(salt), "commit": str(commit)}, f)
    print(f"wrote public puzzle: {PUB_OUT.relative_to(ROOT)} ({len(proofs)} proofs)")
    print(f"wrote secret file (not in repo): {SECRET_OUT}")


if __name__ == "__main__":
    main()
