"""Buyer-side recomputation of the public journal values, from public rule definition
and private netlist + salt (the buyer must be given netlist and salt by the prover).

rule_hash      = SHA-256("sealed-rule/v1" || name || n_inputs (1 B) || packed table)
  table: 2^n rows; row r is bit (r % 8) of byte (r // 8), LSB first;
         bit i of r is the value of input i (netlist signal 2 + i).
circuit_commit = SHA-256("sealed-circuit/v1" || netlist_bytes || salt)
  netlist_bytes: n_inputs (1 B) || output (u16 BE) || gate count (u32 BE)
                 || for each gate: a (u16 BE) || b (u16 BE)

Usage: python3 recompute.py netlist.json salt.hex
"""
import hashlib, json, struct, sys


def stop8_bit(r):
    a, b = r & 0xFF, (r >> 8) & 0xFF
    return a < b or ((r >> 16) & 1) == 1 or ((r >> 17) & 1) == 1


def table_bytes(n, f):
    rows = 1 << n
    out = bytearray((rows + 7) // 8)
    for r in range(rows):
        if f(r):
            out[r // 8] |= 1 << (r % 8)
    return bytes(out)


def rule_hash(name, n, f):
    h = hashlib.sha256()
    h.update(b"sealed-rule/v1" + name.encode() + bytes([n]) + table_bytes(n, f))
    return h.hexdigest()


def netlist_bytes(nl):
    out = bytes([nl["n_inputs"]]) + struct.pack(">HI", nl["output"], len(nl["gates"]))
    for a, b in nl["gates"]:
        out += struct.pack(">HH", a, b)
    return out


def circuit_commit(nl, salt):
    return hashlib.sha256(b"sealed-circuit/v1" + netlist_bytes(nl) + salt).hexdigest()


if __name__ == "__main__":
    nl = json.load(open(sys.argv[1]))
    salt = bytes.fromhex(open(sys.argv[2]).read().strip())
    assert len(salt) == 32
    print("rule_hash", rule_hash("stop8", 18, stop8_bit))
    print("circuit_commit", circuit_commit(nl, salt))
