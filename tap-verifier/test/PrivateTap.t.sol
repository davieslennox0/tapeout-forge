// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// Runs on a local fork of X Layer (forge test --fork-url). Local EVM only: no transaction is sent to any chain.
contract PrivateTapTest is Test {
    address constant TAP_ADDR = address(0x1A7); // must match CONTRACT in tools/run_cases.py
    address constant ALICE = address(0xA11CE); // must match CALLER in tools/run_cases.py
    address constant BOB = address(0xB0B);
    uint256 constant NONCE = 1;

    HonkVerifier verifier;
    PrivateTap tap;

    function setUp() public {
        require(block.chainid == 196, "not an X Layer fork");
        verifier = new HonkVerifier();
        deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(verifier)), TAP_ADDR);
        tap = PrivateTap(TAP_ADDR);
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

    function _accept(string memory name) internal returns (uint256 gasUsed) {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params(name);
        bytes memory proof = _proof(name);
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

    function test_replay_rejected() public {
        _accept("g16");
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        vm.prank(ALICE);
        vm.expectRevert(bytes("replay"));
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
    }

    function test_wrong_output_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y ^ 1, NONCE);
    }

    function test_wrong_caller_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        vm.prank(BOB);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
    }

    function test_wrong_nonce_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE + 1);
    }

    function test_wrong_chain_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        vm.chainId(1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
    }

    function test_tampered_proof_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        proof[proof.length / 2] ^= 0x01;
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(proof, c, nIn, nOut, x, y, NONCE);
    }
}
