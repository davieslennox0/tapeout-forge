"""Ground truth for the Step 1 wallet-rule experiment (8-bit amount and limit).

old:    block if amount > limit, or not approved, or frozen
safe:   allow = amount <= limit and approved and not frozen   (equivalent)
loose:  limit comparison uses bits 7:1 only                   (looser)

Run: python3 exhaustive.py
"""


def old(a, l, ap, fr):
    return not ((a > l) or (not ap) or fr)


def safe(a, l, ap, fr):
    return (a <= l) and ap and not fr


def loose(a, l, ap, fr):
    return not (((a >> 1) > (l >> 1)) or (not ap) or fr)


def inputs():
    for a in range(256):
        for l in range(256):
            for ap in (0, 1):
                for fr in (0, 1):
                    yield a, l, ap, fr


def differs(f):
    diffs = [x for x in inputs() if f(*x) != old(*x)]
    return len(diffs), (diffs[0] if diffs else None)


def looser(f):
    cex = [x for x in inputs() if f(*x) and not old(*x)]
    return len(cex), (cex[0] if cex else None)


if __name__ == "__main__":
    total = 256 * 256 * 2 * 2
    print("inputs:", total)
    print("safe differs from old:", differs(safe))
    print("loose differs from old:", differs(loose))
    print("safe looser (count, first):", looser(safe))
    print("loose looser (count, first):", looser(loose))
