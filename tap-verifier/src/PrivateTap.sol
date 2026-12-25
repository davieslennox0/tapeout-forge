// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHonkVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// Accepts a proof that the hidden TAP-02 netlist behind `commit` outputs `y` on input `x`.
///
/// Flow:
///  1. register(commit, nIn, nOut): the caller becomes the owner. Only the owner can submit.
///  2. postInput(x): anyone posts a challenge input, which must be after the registration.
///  3. submit(...): the proof must answer that exact x, before DEADLINE blocks have passed,
///     for a commitment that was registered before x was posted.
///
/// Public inputs, in the circuit's order: [commit, nIn, nOut, x, y, chainId, this, msg.sender, nonce].
/// The proof verifies only for those values, so it is bound to this chain, this contract,
/// this caller and this nonce. Each (caller, nonce) can be used once.
contract PrivateTap {
    struct Reg {
        address owner;
        uint64 block;
        uint32 nIn;
        uint32 nOut;
    }

    uint256 public constant DEADLINE = 50; // blocks after a challenge is posted
    uint256 public constant MAX_X = 1 << 16;

    IHonkVerifier public immutable verifier;
    mapping(uint256 => Reg) public registry; // commit => registration (owner == 0 means unregistered)
    mapping(uint256 => uint256) public challengedAt; // x => block where the input was posted (0 = not posted)
    mapping(address => mapping(uint256 => bool)) public nonceUsed;

    event Registered(address indexed owner, uint256 commit, uint256 nIn, uint256 nOut);
    event InputPosted(uint256 x, uint256 blockNumber);
    event Proven(address indexed caller, uint256 commit, uint256 nIn, uint256 nOut, uint256 x, uint256 y, uint256 nonce);

    constructor(IHonkVerifier v) {
        verifier = v;
    }

    function register(uint256 commit, uint256 nIn, uint256 nOut) external {
        require(registry[commit].owner == address(0), "registered");
        require(nIn >= 1 && nIn <= 16 && nOut >= 1 && nOut <= 8, "shape");
        registry[commit] = Reg(msg.sender, uint64(block.number), uint32(nIn), uint32(nOut));
        emit Registered(msg.sender, commit, nIn, nOut);
    }

    function postInput(uint256 x) external {
        require(x < MAX_X, "x too large");
        require(challengedAt[x] == 0, "already posted");
        challengedAt[x] = block.number;
        emit InputPosted(x, block.number);
    }

    function submit(bytes calldata proof, uint256 commit, uint256 nIn, uint256 nOut, uint256 x, uint256 y, uint256 nonce) external {
        Reg memory r = registry[commit];
        require(r.owner != address(0), "unregistered");
        require(r.owner == msg.sender, "not owner");
        require(r.nIn == nIn && r.nOut == nOut, "shape mismatch");
        uint256 t = challengedAt[x];
        require(t != 0, "no challenge");
        require(r.block < t, "registered after input");
        require(block.number <= t + DEADLINE, "late");
        require(!nonceUsed[msg.sender][nonce], "replay");

        bytes32[] memory pi = new bytes32[](9);
        pi[0] = bytes32(commit);
        pi[1] = bytes32(nIn);
        pi[2] = bytes32(nOut);
        pi[3] = bytes32(x);
        pi[4] = bytes32(y);
        pi[5] = bytes32(block.chainid);
        pi[6] = bytes32(uint256(uint160(address(this))));
        pi[7] = bytes32(uint256(uint160(msg.sender)));
        pi[8] = bytes32(nonce);
        require(verifier.verify(proof, pi), "bad proof");
        nonceUsed[msg.sender][nonce] = true;
        emit Proven(msg.sender, commit, nIn, nOut, x, y, nonce);
    }
}
