"""Z3 containment check for the Step 1 experiment: is the candidate looser than the original?

Requires: pip install z3-solver. Asks Z3 for an input where the candidate allows
and the original blocks. unsat = not looser; sat = counterexample printed.
"""
import z3


def rule(a, l, ap, fr, kind):
    if kind == "old":
        return z3.Not(z3.Or(z3.UGT(a, l), z3.Not(ap), fr))
    if kind == "safe":
        return z3.And(z3.ULE(a, l), ap, z3.Not(fr))
    if kind == "loose":
        return z3.Not(z3.Or(z3.UGT(z3.LShR(a, 1), z3.LShR(l, 1)), z3.Not(ap), fr))
    raise ValueError(kind)


def check(kind):
    a, l = z3.BitVecs("a l", 8)
    ap, fr = z3.Bools("ap fr")
    s = z3.Solver()
    s.add(rule(a, l, ap, fr, kind), z3.Not(rule(a, l, ap, fr, "old")))
    r = s.check()
    return r, (s.model() if r == z3.sat else None)


if __name__ == "__main__":
    print("safe looser?", check("safe")[0])
    r, m = check("loose")
    print("loose looser?", r, m)
