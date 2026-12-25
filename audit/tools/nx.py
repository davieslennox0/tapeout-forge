"""Shared helpers: compile a copy of circuits/, run it with noir-execute, forge hints."""
import os, pathlib, random, shutil, subprocess, sys, json
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from poseidon2_check import commitment
P = 21888242871839275222246405745257275088548364400416034343698204186575808495617
ROOT = pathlib.Path(__file__).resolve().parents[2]
BIND = (196, 0x1A7, 0xA11CE, 1)

def signals(nin, gates, x, lie=None):
    """Honest signal list; lie = index whose value is flipped, later gates follow the lie."""
    s = [0, 1] + [(x >> i) & 1 for i in range(nin)]
    if lie is not None and lie < len(s): s[lie] ^= 1
    for a, b in gates:
        s.append(1 - (s[a] & s[b]))
        if lie == len(s) - 1: s[-1] ^= 1
    return s
def out(s, nout): return sum(v << k for k, v in enumerate(s[len(s) - nout:]))
def words(gates): return [a + (b << 24) for a, b in gates] + [0] * (128 - len(gates))

class Circ:
    def __init__(self, work):
        self.w = pathlib.Path(work); shutil.rmtree(self.w, ignore_errors=True)
        shutil.copytree(ROOT / "circuits", self.w, ignore=shutil.ignore_patterns("target", "Prover_*"))
    def sub(self, rel, old, new, count=1):
        f = self.w / rel; t = f.read_text(); assert t.count(old) == count, (rel, old, t.count(old)); f.write_text(t.replace(old, new))
    def compile(self):
        r = subprocess.run(["nargo", "compile"], cwd=self.w, capture_output=True, text=True); return r.returncode == 0, r.stderr
    def ex(self, art, d, save=None):
        f = self.w / f"p_{art}.toml"
        f.write_text("\n".join(f"{k} = " + ("[" + ", ".join(f'"{x}"' for x in v) + "]" if isinstance(v, (list, tuple)) else f'"{v}"') for k, v in d.items()) + "\n")
        c = ["noir-execute", "--artifact-path", f"target/{art}.json", "--prover-file", str(f)]
        if save: c += ["--output-dir", str(self.w / "wit"), "--witness-name", save]
        r = subprocess.run(c, cwd=self.w, capture_output=True, text=True); return r.returncode == 0, r.stdout + r.stderr
    def prove_ok(self, w, g, salt, com, nin, nout, x, y, save=None):
        return self.ex("private_tap", dict(gates=w, g=g, salt=salt, commit=com, n_in=nin, n_out=nout, x=x, y=y, binding=BIND), save)
    def commit(self, w, g, salt, nin, nout):
        ok, o = self.ex("commit", dict(gates=w, g=g, salt=salt, n_in=nin, n_out=nout)); assert ok, o[-300:]
        import re; return int(re.findall(r"0x[0-9a-fA-F]+", o)[0], 16)

SG = "    ((v & 0xFFFFFF) as u32, (v >> 24) as u32)\n"
SIG_LOOP = "        sig[2 + chip.n_in + i] = !(sig[chip.a[i]] & sig[chip.b[i]]);\n"
def lying_signals(c, k):
    """Prover lies about signal k and evaluates every later gate from the lie. Only hint code changes."""
    c.sub("shroud/src/tap02.nr", "    for i in 0..MAX_GATES {\n" + SIG_LOOP + "    }\n    sig\n",
          f"    if {k} < 2 + chip.n_in {{ sig[{k}] = !sig[{k}]; }}\n    for i in 0..MAX_GATES {{\n" + SIG_LOOP +
          f"        if 2 + chip.n_in + i == {k} {{ sig[{k}] = !sig[{k}]; }}\n    }}\n    sig\n")
def lying_split(c, expr): c.sub("shroud/src/tap02.nr", SG, "    " + expr + "\n")
