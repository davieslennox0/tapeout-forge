"""Buyer-side recomputation of the public journal hashes.

public_hash   = SHA-256(TAP-02 gate bytes of the public netlist)
circuit_commit = SHA-256("sealed-circuit/v1" || n_inputs (1 B) || TAP-02 gate bytes of the
                 private netlist || 32-byte salt)

TAP-02 gate bytes: for each NAND gate in order, 0x00 || a (u24 BE) || b (u24 BE).
Signals: 0 and 1 are constants, 2..2+n are inputs, then one signal per gate. The output is
the last signal. Netlist JSON: {"n_inputs": n, "gates": [[a, b], ...], "output": s}.

Usage: python3 recompute.py private.json public.json salt.hex
"""
import hashlib, json, sys


def tap02(nl):
    out = b""
    for a, b in nl["gates"]:
        out += b"\x00" + a.to_bytes(3, "big") + b.to_bytes(3, "big")
    return out


def public_hash(nl):
    return hashlib.sha256(tap02(nl)).hexdigest()


def circuit_commit(nl, salt):
    h = hashlib.sha256()
    h.update(b"sealed-circuit/v1" + bytes([nl["n_inputs"]]) + tap02(nl) + salt)
    return h.hexdigest()


if __name__ == "__main__":
    priv = json.load(open(sys.argv[1]))
    pub = json.load(open(sys.argv[2]))
    salt = bytes.fromhex(open(sys.argv[3]).read().strip())
    assert len(salt) == 32
    assert priv["n_inputs"] == pub["n_inputs"], "input counts differ"
    print("public_hash", public_hash(pub))
    print("circuit_commit", circuit_commit(priv, salt))
