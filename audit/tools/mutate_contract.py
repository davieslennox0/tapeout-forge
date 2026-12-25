#!/usr/bin/env python3
"""Mutation test for PrivateTap.sol. Each mutant is copied into a scratch Foundry project and both test contracts run (project, audit).
Usage: mutate_contract.py <scratch tap-verifier project> <shard> <shards> [forge test args]"""
import pathlib, subprocess, sys, re, os
D = pathlib.Path(sys.argv[1]); SH, N, extra = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:]
SRC = pathlib.Path(__file__).resolve().parents[2] / "tap-verifier/src/PrivateTap.sol"; T = SRC.read_text()
MUT = [
 ("none (control)", "", ""),
 ("_key ignores owner", "abi.encode(owner, commit)", "abi.encode(commit)"),
 ("_key ignores commit", "abi.encode(owner, commit)", "abi.encode(owner)"),
 ("register: drop duplicate check", 'require(registry[k].block == 0, "registered");', ""),
 ("register: allow nIn = 0", "nIn >= 1 &&", ""), ("register: allow nIn > 16", "nIn <= 16 &&", ""),
 ("register: allow nOut = 0", "nOut >= 1 &&", ""), ("register: allow nOut > 8", " && nOut <= 8", ""),
 ("register: nIn limit 15", "nIn <= 16", "nIn <= 15"), ("register: nOut limit 7", "nOut <= 8", "nOut <= 7"),
 ("register: drop shape require", 'require(nIn >= 1 && nIn <= 16 && nOut >= 1 && nOut <= 8, "shape");', ""),
 ("ask: drop unregistered check", 'require(r.block != 0, "unregistered");', ""),
 ("ask: allow registration block", 'require(r.block < block.number, "too early");', ""),
 ("ask: drop asker check", 'require(r.allowedAsker == address(0) || r.allowedAsker == msg.sender, "asker not allowed");', ""),
 ("ask: never open to all", "r.allowedAsker == address(0) || ", ""),
 ("ask: drop x bound", 'require(x < (uint256(1) << r.nIn), "x too large");', ""),
 ("ask: x bound off by one", "x < (uint256(1)", "x <= (uint256(1)"),
 ("ask: ids start at 0", "++nextId", "nextId++"), ("ask: id reused", "id = ++nextId", "id = 1"),
 ("ask: stores wrong asker", "Challenge(owner, commit, x, msg.sender,", "Challenge(owner, commit, x, owner,"),
 ("submit: drop challenge check", 'require(c.block != 0, "no challenge");', ""),
 ("submit: drop owner check", 'require(msg.sender == c.owner, "not owner");', ""),
 ("submit: drop answered check", 'require(!c.answered, "answered");', ""),
 ("submit: drop deadline", 'require(block.number <= uint256(c.block) + DEADLINE, "late");', ""),
 ("submit: deadline < instead of <=", "block.number <= uint256(c.block)", "block.number < uint256(c.block)"),
 ("submit: deadline one block longer", "+ DEADLINE,", "+ DEADLINE + 1,"), ("deadline 49", "DEADLINE = 50", "DEADLINE = 49"),
 ("submit: ignore verifier result", 'require(verifier.verify(proof, pi), "bad proof");', "verifier.verify(proof, pi);"),
 ("submit: skip verifier", 'require(verifier.verify(proof, pi), "bad proof");', ""),
 ("submit: never mark answered", "c.answered = true;", ""),
 ("submit: chain id constant 196", "bytes32(block.chainid)", "bytes32(uint256(196))"),
 ("submit: contract constant 0x1A7", "uint160(address(this))", "uint160(0x1A7)"),
 ("submit: caller constant ALICE", "uint256(uint160(msg.sender))", "uint256(0xA11CE)"),
 ("submit: id constant 1", "pi[8] = bytes32(id)", "pi[8] = bytes32(uint256(1))"),
 ("submit: y from low byte only", "pi[4] = bytes32(y)", "pi[4] = bytes32(y & 0xff)"),
 ("event Registered missing", "emit Registered(msg.sender, commit, nIn, nOut, allowedAsker);", ""),
 ("event Asked missing", "emit Asked(id, owner, commit, msg.sender, x);", ""),
 ("event Answered missing", "emit Answered(id, y);", ""), ("event Answered wrong y", "emit Answered(id, y);", "emit Answered(id, 0);"),
]
def kills(o, name):
    """failing tests of one test contract, read from that contract's own section of the forge output"""
    m = re.search(r"Ran \d+ tests? for test/\S+:" + name + r"\n(.*?)Suite result", o, re.S)
    if not m: return None
    return sorted(set(re.findall(r"\[FAIL.*?\] (\w+)\(", m.group(1))))
def show(k): return "NOT RUN" if k is None else "KILLED by " + ", ".join(k[:2]) if k else "SURVIVES"
for i, (n, a, b) in enumerate(MUT):
    if i % N != SH: continue
    if a: assert T.count(a) == 1, (n, T.count(a))
    (D / "src/PrivateTap.sol").write_text(T.replace(a, b) if a else T)
    r = subprocess.run(["forge", "test", "--chain-id", "196", "--dynamic-test-linking", *extra], cwd=D, capture_output=True, text=True); o = r.stdout + r.stderr
    p, q = kills(o, "PrivateTapTest"), kills(o, "AuditTest")
    print(f"{n} | project: {show(p)} | audit: {show(q)}" + ("" if p is not None else " " + o[-300:]), flush=True)
(D / "src/PrivateTap.sol").write_text(T)
