// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHonkVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// Accepts a proof that the hidden TAP-02 netlist behind `commit` outputs `y` on an asked input `x`.
///
/// Flow:
///  1. register(commit, nIn, nOut, allowedAsker, window): registrations are keyed by (owner, commit), so nobody
///     can take a commitment that someone else registered. allowedAsker = 0 means anyone may ask. `window` is
///     how many seconds the owner has to answer each question.
///  2. ask(owner, commit, x): in a block after the registration, an allowed caller asks about input x.
///     Returns the question id. The deadline is fixed at this moment and never changes.
///  3. submit(id, y, proof): only the owner answers, once per id, up to and including the deadline.
///     The question id is the proof's nonce, so a proof answers exactly one question.
///  4. answer(id) returns (answered, y), for other contracts as well.
///
/// The owner can change the allowed asker or close the registration for good. Both affect new asks only:
/// questions already asked stay answerable until their own deadline.
///
/// Public inputs, in the circuit's order: [commit, nIn, nOut, x, y, chainId, this, msg.sender, id].
/// A proof verifies only for those values, so it is bound to this chain, this contract, the owner
/// who answers, and that question.
///
/// PRIVACY: y is plain calldata of submit(). It becomes public as soon as the transaction is sent, even if
/// submit() reverts (late, wrong id, bad proof) and no answer is recorded. Check the deadline and simulate first.
///
/// Registering proves nothing: a commitment can be unanswerable or copied from another owner. Only an
/// answered question shows that the owner knows a netlist behind the commitment.
contract PrivateTap {
    struct Reg {
        uint48 block; // block of the registration (0 = none)
        uint24 window; // seconds to answer; MAX_WINDOW fits in 24 bits
        uint8 nIn;
        uint8 nOut;
        bool closed;
        address allowedAsker;
    }

    struct Question {
        address owner;
        uint64 deadline; // last timestamp at which submit is accepted (0 = no such question)
        bool answered;
        uint8 y; // valid only if answered; nOut <= 8, so y fits
        uint256 commit;
        address asker;
        uint16 x; // nIn <= 16, so x fits
    }

    uint256 public constant MIN_WINDOW = 10 minutes;
    uint256 public constant MAX_WINDOW = 7 days;

    IHonkVerifier public immutable verifier;
    mapping(bytes32 => Reg) public registry; // keccak256(owner, commit) => registration
    mapping(uint256 => Question) public questions; // id => question
    mapping(address => uint256) public askCount; // asker => questions asked so far

    event Registered(
        address indexed owner, uint256 commit, uint256 nIn, uint256 nOut, address allowedAsker, uint256 window
    );
    event AllowedAskerChanged(address indexed owner, uint256 commit, address allowedAsker);
    event Closed(address indexed owner, uint256 commit);
    event Asked(
        uint256 indexed id, address indexed owner, uint256 commit, address asker, uint256 x, uint256 deadline
    );
    event Answered(uint256 indexed id, uint256 y);

    constructor(IHonkVerifier v) {
        verifier = v;
    }

    function _key(address owner, uint256 commit) internal pure returns (bytes32) {
        return keccak256(abi.encode(owner, commit));
    }

    function register(uint256 commit, uint256 nIn, uint256 nOut, address allowedAsker, uint256 window) external {
        bytes32 k = _key(msg.sender, commit);
        require(registry[k].block == 0, "registered");
        require(nIn >= 1 && nIn <= 16 && nOut >= 1 && nOut <= 8, "shape");
        require(window >= MIN_WINDOW && window <= MAX_WINDOW, "window");
        registry[k] = Reg(uint48(block.number), uint24(window), uint8(nIn), uint8(nOut), false, allowedAsker);
        emit Registered(msg.sender, commit, nIn, nOut, allowedAsker, window);
    }

    /// Change who may ask from now on (0 = anyone). Open questions are not affected.
    function setAllowedAsker(uint256 commit, address allowedAsker) external {
        Reg storage r = registry[_key(msg.sender, commit)];
        require(r.block != 0, "unregistered");
        require(!r.closed, "closed");
        r.allowedAsker = allowedAsker;
        emit AllowedAskerChanged(msg.sender, commit, allowedAsker);
    }

    /// Stop new asks for good. Open questions stay answerable until their deadline.
    function close(uint256 commit) external {
        Reg storage r = registry[_key(msg.sender, commit)];
        require(r.block != 0, "unregistered");
        require(!r.closed, "closed");
        r.closed = true;
        emit Closed(msg.sender, commit);
    }

    /// The id of question number `n` (counting from 0) of `asker`. It does not depend on other askers, so asks
    /// from different askers can change places without changing any id. The hash is cut to 248 bits
    /// because the verifier rejects public inputs at or above the field modulus (about 2^253.6).
    function questionId(address owner, uint256 commit, uint256 x, address asker, uint256 n)
        public
        view
        returns (uint256)
    {
        return uint256(keccak256(abi.encode(block.chainid, address(this), owner, commit, x, asker, n))) >> 8;
    }

    function ask(address owner, uint256 commit, uint256 x) external returns (uint256 id) {
        Reg memory r = registry[_key(owner, commit)];
        require(r.block != 0, "unregistered");
        require(!r.closed, "closed");
        require(r.block < block.number, "too early");
        require(r.allowedAsker == address(0) || r.allowedAsker == msg.sender, "asker not allowed");
        require(x < (uint256(1) << r.nIn), "x too large");
        id = questionId(owner, commit, x, msg.sender, askCount[msg.sender]++);
        uint256 deadline = block.timestamp + r.window;
        questions[id] = Question(owner, uint64(deadline), false, 0, commit, msg.sender, uint16(x));
        emit Asked(id, owner, commit, msg.sender, x, deadline);
    }

    /// WARNING: y is public once this is sent, even if the call reverts. See PRIVACY above.
    function submit(uint256 id, uint256 y, bytes calldata proof) external {
        Question storage q = questions[id];
        require(q.deadline != 0, "no question");
        require(msg.sender == q.owner, "not owner");
        require(!q.answered, "answered");
        require(block.timestamp <= q.deadline, "late");
        Reg memory r = registry[_key(q.owner, q.commit)];
        require(y < (uint256(1) << r.nOut), "y too large");

        bytes32[] memory pi = new bytes32[](9);
        pi[0] = bytes32(q.commit);
        pi[1] = bytes32(uint256(r.nIn));
        pi[2] = bytes32(uint256(r.nOut));
        pi[3] = bytes32(uint256(q.x));
        pi[4] = bytes32(y);
        pi[5] = bytes32(block.chainid);
        pi[6] = bytes32(uint256(uint160(address(this))));
        pi[7] = bytes32(uint256(uint160(msg.sender)));
        pi[8] = bytes32(id);
        require(verifier.verify(proof, pi), "bad proof");
        q.answered = true;
        q.y = uint8(y);
        emit Answered(id, y);
    }

    /// (false, 0) for an unanswered or unknown question; check `answered` before using y.
    function answer(uint256 id) external view returns (bool answered, uint256 y) {
        Question storage q = questions[id];
        return (q.answered, q.y);
    }
}
