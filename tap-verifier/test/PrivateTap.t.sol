// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// Runs on a local fork of X Layer (forge test --fork-url). Local EVM only: nothing is sent to any chain.
/// The fixture proofs use binding nonce 1, so the first ask in each test gets id 1 and is the one answered.
contract PrivateTapTest is Test {
    address constant TAP_ADDR = address(0x1A7); // must match CONTRACT in tools/run_cases.py
    address constant TAP2_ADDR = address(0x2A2); // a second deployment; proofs for TAP_ADDR must fail here
    address constant ALICE = address(0xA11CE); // must match CALLER in tools/run_cases.py
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA501);
    uint256 constant ID1 = 1;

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

    function _answered(PrivateTap t, uint256 id) internal view returns (bool a) {
        (, , , , , a) = t.challenges(id);
    }

    function _xOf(PrivateTap t, uint256 id) internal view returns (uint256 x) {
        (, , x, , , ) = t.challenges(id);
    }

    function _proof(string memory name) internal view returns (bytes memory) {
        return vm.readFileBinary(string.concat("test/fixtures/", name, "/proof"));
    }

    function _register(PrivateTap t, address who, uint256 c, uint256 nIn, uint256 nOut, address allowed) internal {
        vm.prank(who);
        t.register(c, nIn, nOut, allowed);
        vm.roll(block.number + 1);
    }

    function _ask(PrivateTap t, address owner, uint256 c, uint256 x) internal returns (uint256 id) {
        vm.prank(CAROL);
        id = t.ask(owner, c, x);
    }

    function _accept(string memory name) internal returns (uint256 gasUsed) {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params(name);
        bytes memory proof = _proof(name);
        uint256 g0 = gasleft();
        vm.prank(ALICE);
        tap.register(c, nIn, nOut, address(0));
        uint256 regGas = g0 - gasleft();
        vm.roll(block.number + 1);
        g0 = gasleft();
        uint256 id = _ask(tap, ALICE, c, x);
        uint256 askGas = g0 - gasleft();
        vm.roll(block.number + 1);
        require(id == ID1, "first ask must be id 1");
        vm.prank(ALICE);
        g0 = gasleft();
        tap.submit(id, y, proof);
        gasUsed = g0 - gasleft();
        assertTrue(_answered(tap, id));
        console2.log(name, "register gas (delta)", regGas);
        console2.log(name, "ask gas (delta)", askGas);
        console2.log(name, "submit gas (delta)", gasUsed);
        console2.log(name, "proof bytes", proof.length);
    }

    function test_accept_g16() public { _accept("g16"); }
    function test_accept_g64() public { _accept("g64"); }
    function test_accept_g128() public { _accept("g128"); }

    // lock rules, keyed registration, asks

    function test_unregistered_ask_rejected() public {
        (uint256 c, , , uint256 x, ) = _params("g16");
        vm.prank(CAROL);
        vm.expectRevert(bytes("unregistered"));
        tap.ask(ALICE, c, x);
    }

    function test_ask_in_registration_block_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, ) = _params("g16");
        vm.prank(ALICE);
        tap.register(c, nIn, nOut, address(0));
        vm.prank(CAROL);
        vm.expectRevert(bytes("too early"));
        tap.ask(ALICE, c, x);
    }

    function test_disallowed_asker_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, ) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, BOB);
        vm.prank(CAROL);
        vm.expectRevert(bytes("asker not allowed"));
        tap.ask(ALICE, c, x);
        // the allowed asker can ask
        vm.prank(BOB);
        tap.ask(ALICE, c, x);
    }

    function test_x_too_large_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, , ) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        vm.prank(CAROL);
        vm.expectRevert(bytes("x too large"));
        tap.ask(ALICE, c, 1 << nIn); // nIn = 4: the first x that does not fit
    }

    function test_same_x_asked_twice_works() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id1 = _ask(tap, ALICE, c, x);
        uint256 id2 = _ask(tap, ALICE, c, x);
        assertTrue(id1 != id2);
        assertEq(_xOf(tap, id2), x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        tap.submit(id1, y, _proof("g16")); // id1 is answered with the nonce-1 proof
        assertTrue(_answered(tap, id1));
        assertFalse(_answered(tap, id2));
    }

    function test_same_x_across_circuits_works() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        uint256 c2 = c + 1;
        _register(tap, ALICE, c, nIn, nOut, address(0));
        _register(tap, ALICE, c2, nIn, nOut, address(0));
        uint256 idA = _ask(tap, ALICE, c, x);
        uint256 idB = _ask(tap, ALICE, c2, x);
        assertTrue(idA != idB);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        tap.submit(idA, y, _proof("g16"));
        assertTrue(_answered(tap, idA));
    }

    function test_asking_every_input_does_not_block_later_asks() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id1 = _ask(tap, ALICE, c, x); // id 1 is the one answered
        for (uint256 v = 0; v < (1 << nIn); v++) {
            _ask(tap, ALICE, c, v);
        }
        uint256 later = _ask(tap, ALICE, c, x);
        assertTrue(later > (1 << nIn));
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        tap.submit(id1, y, _proof("g16"));
        assertTrue(_answered(tap, id1));
    }

    function test_squatting_fails() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        // BOB registers ALICE's commitment first; the key includes the owner, so it does not block ALICE
        _register(tap, BOB, c, nIn, nOut, address(0));
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        assertEq(id, ID1);
        vm.prank(BOB);
        vm.expectRevert(bytes("not owner"));
        tap.submit(id, y, _proof("g16"));
        vm.prank(ALICE);
        tap.submit(id, y, _proof("g16"));
        assertTrue(_answered(tap, id));
    }

    // answers

    function test_someone_elses_answer_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(BOB);
        vm.expectRevert(bytes("not owner"));
        tap.submit(id, y, _proof("g16"));
    }

    function test_second_answer_rejected() public {
        _accept("g16");
        (, , , , uint256 y) = _params("g16");
        vm.prank(ALICE);
        vm.expectRevert(bytes("answered"));
        tap.submit(ID1, y, _proof("g16"));
    }

    function test_late_answer_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + tap.DEADLINE() + 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("late"));
        tap.submit(id, y, _proof("g16"));
    }

    function test_proof_for_another_id_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        _ask(tap, ALICE, c, x); // id 1
        uint256 id2 = _ask(tap, ALICE, c, x); // id 2; the nonce-1 proof must not answer it
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(id2, y, _proof("g16"));
    }

    function test_answer_to_a_different_input_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x ^ 1); // the challenge is for x ^ 1; the proof is for x
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(id, y, _proof("g16"));
    }

    function test_wrong_output_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(id, y ^ 1, _proof("g16"));
    }

    function test_wrong_chain_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.chainId(1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(id, y, _proof("g16"));
    }

    function test_tampered_proof_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        bytes memory proof = _proof("g16");
        proof[proof.length / 2] ^= 0x01;
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap.submit(id, y, proof);
    }

    // a valid proof for one deployment must fail on another

    function test_valid_proof_on_second_address_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0)); // the proof is valid on TAP_ADDR (test_accept_g16)
        _register(tap2, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap2, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert();
        tap2.submit(id, y, _proof("g16"));
    }
}
