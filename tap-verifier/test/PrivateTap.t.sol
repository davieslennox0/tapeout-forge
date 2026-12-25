// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// Runs on a local fork of X Layer (forge test --fork-url). Local EVM only: nothing is sent to any chain.
contract PrivateTapTest is Test {
    address constant TAP_ADDR = address(0x1A7); // must match CONTRACT in tools/run_cases.py
    address constant TAP2_ADDR = address(0x2A2); // a second deployment; proofs for TAP_ADDR must fail here
    address constant ALICE = address(0xA11CE); // must match CALLER in tools/run_cases.py
    address constant BOB = address(0xB0B);
    uint256 constant NONCE = 1;

    HonkVerifier verifier;
    PrivateTap tap;
    PrivateTap tap2;

    function setUp() public {
        require(block.chainid == 196, "not an X Layer fork");
        verifier = new HonkVerifier();
        deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(verifier)), TAP_ADDR);
        deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(verifier)), TAP2_ADDR);
        tap = PrivateTap(TAP_ADDR);
        tap2 = PrivateTap(TAP2_ADDR);
    }

    function _params(string memory name) internal view returns (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) {
        string memory j = vm.readFile(string.concat("test/fixtures/", name, "/params.json"));
        c = vm.parseUint(vm.parseJsonString(j, ".commit"));
        nIn = vm.parseUint(vm.parseJsonString(j, ".n_in"));
        nOut = vm.parseUint(vm.parseJsonString(j, ".n_out"));
        x = vm.parseUint(vm.parseJsonString(j, ".x"));
        y = vm.parseUint(vm.parseJsonString(j, ".y"));
    }

    function _proof(string memory name) internal view returns (bytes memory) {
        return vm.readFileBinary(string.concat("test/fixtures/", name, "/proof"));
    }

    /// Owner registers, a block passes, the challenge input is posted, a block passes.
    function _lock(PrivateTap t, uint256 c, uint256 nIn, uint256 nOut, uint256 x) internal {
        vm.prank(ALICE);
        t.register(c, nIn, nOut);
        vm.roll(block.number + 1);
        t.postInput(x);
        vm.roll(block.number + 1);
    }

    function _accept(string memory name) internal returns (uint256 gasUsed) {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params(name);
        bytes memory proof = _proof(name);
        _lock(tap, c, nIn, nOut, x);
        vm.prank(ALICE);
        uint256 g0 = gasleft();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
        gasUsed = g0 - gasleft();
        assertTrue(tap.nonceUsed(ALICE, NONCE));
        console2.log(name, "submit gasleft delta (excludes tx intrinsic gas)", gasUsed);
        console2.log(name, "proof bytes", proof.length);
    }

    function test_accept_g16() public { _accept("g16"); }
    function test_accept_g64() public { _accept("g64"); }
    function test_accept_g128() public { _accept("g128"); }

    // 1. lock rules and challenge flow

    function test_unregistered_commitment_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        vm.prank(ALICE);
        tap.postInput(x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("unregistered"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_someone_elses_commitment_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.prank(BOB);
        vm.expectRevert(bytes("not owner"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_commitment_registered_after_input_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        vm.prank(ALICE);
        tap.postInput(x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        tap.register(c, nIn, nOut);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("registered after input"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_late_answer_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.roll(block.number + tap.DEADLINE() + 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("late"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_answer_to_a_different_input_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        // the challenge posted is x ^ 1; the proof answers x
        _lock(tap, c, nIn, nOut, x ^ 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("no challenge"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_shape_mismatch_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.prank(ALICE);
        vm.expectRevert(bytes("shape mismatch"));
        tap.submit(_proof("g16"), c, nIn + 1, nOut, x, y, NONCE);
    }

    // 2. proof-level rejections

    function test_replay_rejected() public {
        _accept("g16");
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        vm.prank(ALICE);
        vm.expectRevert(bytes("replay"));
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_wrong_output_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.prank(ALICE);
        vm.expectRevert(); // the verifier reverts (SumcheckFailed) on a wrong statement; it does not return false
        tap.submit(_proof("g16"), c, nIn, nOut, x, y ^ 1, NONCE);
    }

    function test_wrong_nonce_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.prank(ALICE);
        vm.expectRevert(); // the verifier reverts (SumcheckFailed) on a wrong statement; it does not return false
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE + 1);
    }

    function test_wrong_chain_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _lock(tap, c, nIn, nOut, x);
        vm.chainId(1);
        vm.prank(ALICE);
        vm.expectRevert(); // the verifier reverts (SumcheckFailed) on a wrong statement; it does not return false
        tap.submit(_proof("g16"), c, nIn, nOut, x, y, NONCE);
    }

    function test_tampered_proof_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        proof[proof.length / 2] ^= 0x01;
        _lock(tap, c, nIn, nOut, x);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
    }

    // 3. a valid proof for one deployment must fail on another

    function test_valid_proof_on_second_address_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        // the proof is valid on TAP_ADDR (checked by test_accept_g16)...
        _lock(tap, c, nIn, nOut, x);
        // ...but the same proof, registered and challenged on TAP2_ADDR, must be rejected
        vm.prank(ALICE);
        tap2.register(c, nIn, nOut);
        vm.roll(block.number + 1);
        tap2.postInput(x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(); // the verifier reverts (SumcheckFailed) on a wrong statement; it does not return false
        tap2.submit(proof, c, nIn, nOut, x, y, NONCE);
    }
}
