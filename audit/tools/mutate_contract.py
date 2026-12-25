#!/usr/bin/env python3
"""Mutation test for PrivateTap.sol. Each mutant is copied into a scratch Foundry project and both test contracts run (project, audit).
Usage: mutate_contract.py <scratch tap-verifier project> <shard> <shards> [forge test args]"""
import pathlib, subprocess, sys, re, os
D = pathlib.Path(sys.argv[1]); SH, N, extra = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4:]
SRC = pathlib.Path(__file__).resolve().parents[2] / "tap-verifier/src/PrivateTap.sol"; T = SRC.read_text()
K = "abi.encode(block.chainid, address(this), owner, commit, x, asker, n)"
REG, CL = 'require(r.block != 0, "unregistered");', 'require(!r.closed, "closed");'
MUT = [
 ("none (control)", "", ""),
 ("_key ignores owner", "return keccak256(abi.encode(owner, commit));", "return keccak256(abi.encode(commit));"),
 ("_key ignores commit", "return keccak256(abi.encode(owner, commit));", "return keccak256(abi.encode(owner));"),
 # register
 ("register: drop duplicate check", 'require(registry[k].block == 0, "registered");', ""),
 ("register: allow nIn = 0", "nIn >= 1 &&", ""), ("register: allow nIn > 16", "nIn <= 16 &&", ""),
 ("register: allow nOut = 0", "nOut >= 1 &&", ""), ("register: allow nOut > 8", " && nOut <= 8", ""),
 ("register: nIn limit 15", "nIn <= 16 &&", "nIn <= 15 &&"), ("register: nOut limit 7", "nOut <= 8, \"shape\"", "nOut <= 7, \"shape\""),
 ("register: drop shape require", 'require(nIn >= 1 && nIn <= 16 && nOut >= 1 && nOut <= 8, "shape");', ""),
 ("register: drop window minimum", "window >= MIN_WINDOW && ", ""), ("register: drop window maximum", " && window <= MAX_WINDOW", ""),
 ("register: minimum exclusive", "window >= MIN_WINDOW", "window > MIN_WINDOW"), ("register: maximum exclusive", "window <= MAX_WINDOW", "window < MAX_WINDOW"),
 ("minimum 9 minutes", "= 10 minutes", "= 9 minutes"), ("maximum 8 days", "= 7 days", "= 8 days"),
 ("register: ignores the asker", "false, allowedAsker);", "false, address(0));"),
 # owner controls
 ("setAllowedAsker: drop registered check", ("fn setAllowedAsker", REG), ""), ("setAllowedAsker: allow when closed", ("fn setAllowedAsker", CL), ""),
 ("setAllowedAsker: does nothing", "r.allowedAsker = allowedAsker;", ""),
 ("close: drop registered check", ("fn close", REG), ""), ("close: allow twice", ("fn close", CL), ""), ("close: does nothing", "r.closed = true;", ""),
 # question id
 ("id: no chain", K, K.replace("block.chainid, ", "")), ("id: no contract", K, K.replace("address(this), ", "")),
 ("id: no owner", K, K.replace("owner, ", "")), ("id: no commit", K, K.replace("commit, ", "")), ("id: no x", K, K.replace("x, ", "")),
 ("id: no asker", K, K.replace("asker, ", "")), ("id: no counter", K, K.replace(", n)", ")")),
 ("id: full 256 bits", ">> 8;", ">> 0;"), ("id: 247 bits", ">> 8;", ">> 9;"), ("ask: counter never moves", "askCount[msg.sender]++", "askCount[msg.sender]"),
 ("ask: one counter for all askers", "askCount[msg.sender]++", "askCount[address(0)]++"),
 # ask
 ("ask: drop unregistered check", ("fn ask", REG), ""), ("ask: allow when closed", ("fn ask", CL), ""),
 ("ask: allow registration block", 'require(r.block < block.number, "too early");', ""),
 ("ask: drop asker check", 'require(r.allowedAsker == address(0) || r.allowedAsker == msg.sender, "asker not allowed");', ""),
 ("ask: never open to all", "r.allowedAsker == address(0) || ", ""),
 ("ask: drop x bound", 'require(x < (uint256(1) << r.nIn), "x too large");', ""), ("ask: x bound off by one", "x < (uint256(1)", "x <= (uint256(1)"),
 ("ask: deadline ignores the window", "block.timestamp + r.window", "block.timestamp + MIN_WINDOW"),
 ("ask: deadline in blocks", "block.timestamp + r.window", "block.number + r.window"),
 ("ask: stores wrong asker", "commit, msg.sender, uint16(x)", "commit, owner, uint16(x)"), ("ask: x cut to 8 bits", "uint16(x)", "uint8(x)"),
 # submit
 ("submit: drop question check", 'require(q.deadline != 0, "no question");', ""), ("submit: drop owner check", 'require(msg.sender == q.owner, "not owner");', ""),
 ("submit: drop answered check", 'require(!q.answered, "answered");', ""), ("submit: drop deadline", 'require(block.timestamp <= q.deadline, "late");', ""),
 ("submit: deadline exclusive", "block.timestamp <= q.deadline", "block.timestamp < q.deadline"),
 ("submit: deadline one second longer", "block.timestamp <= q.deadline", "block.timestamp <= uint256(q.deadline) + 1"),
 ("submit: refuse when closed", 'require(y < (uint256(1) << r.nOut), "y too large");', 'require(y < (uint256(1) << r.nOut), "y too large"); require(!r.closed, "closed");'),
 ("submit: drop y bound", 'require(y < (uint256(1) << r.nOut), "y too large");', ""), ("submit: y bound off by one", "y < (uint256(1)", "y <= (uint256(1)"),
 ("submit: ignore verifier result", 'require(verifier.verify(proof, pi), "bad proof");', "verifier.verify(proof, pi);"),
 ("submit: skip verifier", 'require(verifier.verify(proof, pi), "bad proof");', ""),
 ("submit: never mark answered", "q.answered = true;", ""), ("submit: y not stored", "q.y = uint8(y);", ""),
 ("submit: commit constant", "pi[0] = bytes32(q.commit)", "pi[0] = bytes32(uint256(77))"), ("submit: nIn, nOut swapped", "pi[1] = bytes32(uint256(r.nIn))", "pi[1] = bytes32(uint256(r.nOut))"),
 ("submit: chain id constant 196", "bytes32(block.chainid)", "bytes32(uint256(196))"), ("submit: contract constant 0x1A7", "uint256(uint160(address(this)))", "uint256(0x1A7)"),
 ("submit: caller constant ALICE", "uint256(uint160(msg.sender))", "uint256(0xA11CE)"), ("submit: id missing", "pi[8] = bytes32(id);", ""),
 # view and events
 ("answer: hides answered", "return (q.answered, q.y);", "return (false, q.y);"), ("answer: always answered", "return (q.answered, q.y);", "return (true, q.y);"),
 ("event Registered missing", "emit Registered(msg.sender, commit, nIn, nOut, allowedAsker, window);", ""),
 ("event AllowedAskerChanged missing", "emit AllowedAskerChanged(msg.sender, commit, allowedAsker);", ""), ("event Closed missing", "emit Closed(msg.sender, commit);", ""),
 ("event Asked missing", "emit Asked(id, owner, commit, msg.sender, x, deadline);", ""),
 ("event Answered missing", "emit Answered(id, y);", ""), ("event Answered wrong y", "emit Answered(id, y);", "emit Answered(id, 0);"),
]
def mutate(old, new):
    if isinstance(old, tuple):                      # ("fn name", text): the text occurs in several functions
        i = T.index("function " + old[0][3:] + "("); j = T.index(old[1], i); assert j < T.index("\n    }", i), old
        return T[:j] + new + T[j + len(old[1]):]
    assert T.count(old) == 1, (old, T.count(old)); return T.replace(old, new)
def kills(o, name):
    """failing tests of one test contract, read from that contract's own section of the forge output"""
    m = re.search(r"Ran \d+ tests? for test/\S+:" + name + r"\n(.*?)Suite result", o, re.S)
    if not m: return None
    return sorted(set(re.findall(r"\[FAIL.*?\] (\w+)\(", m.group(1))))
def show(k): return "NOT RUN" if k is None else "KILLED by " + ", ".join(k[:2]) if k else "SURVIVES"
MUTANTS = [(n, mutate(a, b) if a else T) for n, a, b in MUT]      # fails early if a pattern is stale
bad = 0
for i, (n, src) in enumerate(MUTANTS):
    if i % N != SH: continue
    (D / "src/PrivateTap.sol").write_text(src)
    r = subprocess.run(["forge", "test", "--chain-id", "196", *extra], cwd=D, capture_output=True, text=True); o = r.stdout + r.stderr
    p, q = kills(o, "PrivateTapTest"), kills(o, "AuditTest")
    print(f"{n} | project: {show(p)} | audit: {show(q)}" + ("" if p is not None else " " + o[-300:]), flush=True)
    # the control must pass both suites; every mutant must build and be caught by at least one
    if (p != [] or q != []) if i == 0 else (p is None or q is None or not (p or q)): bad += 1; print("  ^ UNEXPECTED", flush=True)
(D / "src/PrivateTap.sol").write_text(T)
sys.exit(bad > 0)
