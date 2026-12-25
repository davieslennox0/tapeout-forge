// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHonkVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// Accepts a proof that the hidden TAP-02 netlist behind `commit` outputs `y` on an asked input `x`.
///
/// Flow:
///  1. register(commit, nIn, nOut, allowedAsker): registrations are keyed by (owner, commit), so nobody
///     can take a commitment that someone else registered. allowedAsker = 0 means anyone may ask.
///  2. ask(owner, commit, x): in a block after the registration, an allowed caller asks about input x.
///     Returns a unique challenge id. Asks do not touch any state shared with other asks.
///  3. submit(id, y, proof): only the owner answers, once per id, within DEADLINE blocks of the ask.
///     The challenge id is the proof's nonce, so a proof answers exactly one challenge.
///
/// Public inputs, in the circuit's order: [commit, nIn, nOut, x, y, chainId, this, msg.sender, id].
/// A proof verifies only for those values, so it is bound to this chain, this contract, the owner
/// who answers, and that challenge id.
contract PrivateTap {
    struct Reg {
        uint64 block;
        uint8 nIn;
        uint8 nOut;
        address allowedAsker;
    }

    struct Challenge {
        address owner;
        uint256 commit;
        uint256 x;
        address asker;
        uint64 block;
        bool answered;
    }

    uint256 public constant DEADLINE = 50; // blocks after an ask within which the owner must answer

    IHonkVerifier public immutable verifier;
    mapping(bytes32 => Reg) public registry; // keccak256(owner, commit) => registration (block 0 = none)
    mapping(uint256 => Challenge) public challenges; // id => challenge (block 0 = none)
    uint256 public nextId;

    event Registered(address indexed owner, uint256 commit, uint256 nIn, uint256 nOut, address allowedAsker);
    event Asked(uint256 indexed id, address indexed owner, uint256 commit, address asker, uint256 x);
    event Answered(uint256 indexed id, uint256 y);

    constructor(IHonkVerifier v) {
        verifier = v;
    }

    function _key(address owner, uint256 commit) internal pure returns (bytes32) {
        return keccak256(abi.encode(owner, commit));
    }

    function register(uint256 commit, uint256 nIn, uint256 nOut, address allowedAsker) external {
        bytes32 k = _key(msg.sender, commit);
        require(registry[k].block == 0, "registered");
        require(nIn >= 1 && nIn <= 16 && nOut >= 1 && nOut <= 8, "shape");
        registry[k] = Reg(uint64(block.number), uint8(nIn), uint8(nOut), allowedAsker);
        emit Registered(msg.sender, commit, nIn, nOut, allowedAsker);
    }

    function ask(address owner, uint256 commit, uint256 x) external returns (uint256 id) {
        Reg memory r = registry[_key(owner, commit)];
        require(r.block != 0, "unregistered");
        require(r.block < block.number, "too early");
        require(r.allowedAsker == address(0) || r.allowedAsker == msg.sender, "asker not allowed");
        require(x < (uint256(1) << r.nIn), "x too large");
        id = ++nextId;
        challenges[id] = Challenge(owner, commit, x, msg.sender, uint64(block.number), false);
        emit Asked(id, owner, commit, msg.sender, x);
    }

    function submit(uint256 id, uint256 y, bytes calldata proof) external {
        Challenge storage c = challenges[id];
        require(c.block != 0, "no challenge");
        require(msg.sender == c.owner, "not owner");
        require(!c.answered, "answered");
        require(block.number <= uint256(c.block) + DEADLINE, "late");
        Reg memory r = registry[_key(c.owner, c.commit)];

        bytes32[] memory pi = new bytes32[](9);
        pi[0] = bytes32(c.commit);
        pi[1] = bytes32(uint256(r.nIn));
        pi[2] = bytes32(uint256(r.nOut));
        pi[3] = bytes32(c.x);
        pi[4] = bytes32(y);
        pi[5] = bytes32(block.chainid);
        pi[6] = bytes32(uint256(uint160(address(this))));
        pi[7] = bytes32(uint256(uint160(msg.sender)));
        pi[8] = bytes32(id);
        require(verifier.verify(proof, pi), "bad proof");
        c.answered = true;
        emit Answered(id, y);
    }
}
