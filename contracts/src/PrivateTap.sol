// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHonkVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// Accepts a proof that the hidden TAP-02 netlist behind `commit` outputs `y` on input `x`.
/// Public inputs, in the circuit's order: [commit, nIn, nOut, x, y, chainId, this, msg.sender, nonce].
/// A proof verifies only for those exact values, so it is bound to this chain, this contract,
/// this caller and this nonce. Each (caller, nonce) can be used once.
contract PrivateTap {
    IHonkVerifier public immutable verifier;
    mapping(address => mapping(uint256 => bool)) public nonceUsed;

    event Proven(address indexed caller, uint256 commit, uint256 nIn, uint256 nOut, uint256 x, uint256 y, uint256 nonce);

    constructor(IHonkVerifier v) {
        verifier = v;
    }

    function submit(bytes calldata proof, uint256 commit, uint256 nIn, uint256 nOut, uint256 x, uint256 y, uint256 nonce) external {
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
