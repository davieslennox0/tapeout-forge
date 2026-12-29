// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// Local EVM only (vm.chainId sets X Layer testnet, 1952). Nothing is sent to any chain.
/// Each fixture proof is bound to the id of CAROL's first question about that circuit and input.
contract PrivateTapTest is Test {
    address constant TAP_ADDR = address(0x1A7); // must match CONTRACT in tools/run_cases.py
    address constant TAP2_ADDR = address(0x2A2); // a second deployment; proofs for TAP_ADDR must fail here
    address constant ALICE = address(0xA11CE); // must match CALLER in tools/run_cases.py
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA501); // must match ASKER in tools/run_cases.py
    address constant DAVE = address(0xDA7E);
    uint256 constant WINDOW = 1 hours;

    bytes4 constant SUMCHECK = bytes4(keccak256("SumcheckFailed()")); // how the verifier refuses a wrong statement

    HonkVerifier verifier;
    PrivateTap tap;
    PrivateTap tap2;

    function setUp() public {
        vm.chainId(1952); // X Layer testnet, the only chain this contract is for; no fork needed
        require(block.chainid == 1952, "chain");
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

    function _id(string memory name) internal view returns (uint256) {
        return vm.parseUint(vm.parseJsonString(vm.readFile(string.concat("test/fixtures/", name, "/params.json")), ".id"));
    }

    function _answered(PrivateTap t, uint256 id) internal view returns (bool a) {
        (a, ) = t.answer(id);
    }

    function _xOf(PrivateTap t, uint256 id) internal view returns (uint256 x) {
        (, , , , , , x) = t.questions(id);
    }

    function _proof(string memory name) internal view returns (bytes memory) {
        return vm.readFileBinary(string.concat("test/fixtures/", name, "/proof"));
    }

    function _register(PrivateTap t, address who, uint256 c, uint256 nIn, uint256 nOut, address allowed) internal {
        vm.prank(who);
        t.register(c, nIn, nOut, allowed, WINDOW);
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
        tap.register(c, nIn, nOut, address(0), WINDOW);
        uint256 regGas = g0 - gasleft();
        vm.roll(block.number + 1);
        g0 = gasleft();
        uint256 id = _ask(tap, ALICE, c, x);
        uint256 askGas = g0 - gasleft();
        vm.roll(block.number + 1);
        assertEq(id, _id(name), "fixture id");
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
        tap.register(c, nIn, nOut, address(0), WINDOW);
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
        tap.submit(id1, y, _proof("g16")); // the fixture proof answers id1 only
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
        uint256 id1 = _ask(tap, ALICE, c, x); // the one answered
        for (uint256 v = 0; v < (1 << nIn); v++) {
            _ask(tap, ALICE, c, v);
        }
        uint256 later = _ask(tap, ALICE, c, x);
        assertTrue(later != id1);
        assertEq(tap.askCount(CAROL), (1 << nIn) + 2);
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
        assertEq(id, _id("g16"));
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
        tap.submit(_id("g16"), y, _proof("g16"));
    }

    function test_late_answer_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.warp(block.timestamp + WINDOW + 1);
        vm.prank(ALICE);
        vm.expectRevert(bytes("late"));
        tap.submit(id, y, _proof("g16"));
    }

    function test_proof_for_another_id_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        _ask(tap, ALICE, c, x);
        uint256 id2 = _ask(tap, ALICE, c, x); // the fixture proof must not answer it
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
        tap.submit(id2, y, _proof("g16"));
    }

    // A changed salt or a changed gate changes the commitment. A proof for the old commitment must not answer
    // a question on the new one, even with the same input and output.
    function test_proof_for_another_commitment_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        uint256 changed = c + 1; // stands for a changed salt or gate: a different commitment
        _register(tap, ALICE, changed, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, changed, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
        tap.submit(id, y, _proof("g16"));
        assertFalse(_answered(tap, id));
    }

    // The same proof with the output flipped must not answer the question.
    function test_flipped_output_with_real_proof_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
        tap.submit(id, 1 - y, _proof("g16"));
        assertFalse(_answered(tap, id));
    }

    function test_answer_to_a_different_input_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x ^ 1); // the challenge is for x ^ 1; the proof is for x
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
        tap.submit(id, y, _proof("g16"));
    }

    function test_wrong_output_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
        tap.submit(id, y ^ 1, _proof("g16"));
    }

    function test_wrong_chain_rejected() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        vm.roll(block.number + 1);
        vm.chainId(1);
        vm.prank(ALICE);
        vm.expectRevert(SUMCHECK);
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
        vm.expectRevert(); // the error depends on which part of the proof the flipped byte is in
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
        vm.expectRevert(SUMCHECK);
        tap2.submit(id, y, _proof("g16"));
    }

    // answer window

    function test_window_limits() public {
        (uint256 c, uint256 nIn, uint256 nOut, , ) = _params("g16");
        vm.startPrank(ALICE);
        uint256[4] memory bad = [uint256(0), 10 minutes - 1, 7 days + 1, (1 << 24) + 1 hours]; // the last would wrap to 1 hour
        for (uint256 i = 0; i < 4; i++) {
            vm.expectRevert(bytes("window"));
            tap.register(c, nIn, nOut, address(0), bad[i]);
        }
        tap.register(c, nIn, nOut, address(0), 10 minutes);
        tap.register(c + 1, nIn, nOut, address(0), 7 days);
        vm.stopPrank();
        vm.roll(block.number + 1);
        assertEq(_deadline(_ask(tap, ALICE, c, 0)), block.timestamp + 10 minutes);
        assertEq(_deadline(_ask(tap, ALICE, c + 1, 0)), block.timestamp + 7 days);
    }

    function test_deadline_is_by_timestamp_and_inclusive() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        assertEq(_deadline(id), block.timestamp + WINDOW);
        vm.roll(block.number + 1_000_000); // block count does not matter
        vm.warp(block.timestamp + WINDOW); // the last second is still in time
        vm.prank(ALICE);
        tap.submit(id, y, _proof("g16"));
        assertTrue(_answered(tap, id));
    }

    // owner controls: new asks only

    function test_close_keeps_open_question_answerable() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        uint256 deadline = _deadline(id);
        vm.prank(ALICE);
        tap.close(c);
        vm.prank(CAROL);
        vm.expectRevert(bytes("closed"));
        tap.ask(ALICE, c, x);
        assertEq(_deadline(id), deadline);
        vm.prank(ALICE);
        tap.submit(id, y, _proof("g16"));
        assertTrue(_answered(tap, id));
    }

    function test_close_is_final_and_owner_only() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, ) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        vm.startPrank(BOB); // BOB has no registration of c, so he cannot touch ALICE's
        vm.expectRevert(bytes("unregistered"));
        tap.close(c);
        vm.expectRevert(bytes("unregistered"));
        tap.setAllowedAsker(c, BOB);
        vm.stopPrank();
        _ask(tap, ALICE, c, x); // still open
        vm.startPrank(ALICE);
        tap.close(c);
        vm.expectRevert(bytes("closed"));
        tap.close(c);
        vm.expectRevert(bytes("closed"));
        tap.setAllowedAsker(c, BOB);
        vm.expectRevert(bytes("registered"));
        tap.register(c, nIn, nOut, address(0), WINDOW);
        vm.stopPrank();
    }

    function test_asker_change_affects_new_asks_only() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, CAROL);
        uint256 id = _ask(tap, ALICE, c, x);
        vm.prank(ALICE);
        tap.setAllowedAsker(c, DAVE);
        vm.prank(CAROL);
        vm.expectRevert(bytes("asker not allowed"));
        tap.ask(ALICE, c, x);
        vm.prank(DAVE);
        tap.ask(ALICE, c, x);
        vm.prank(ALICE);
        tap.submit(id, y, _proof("g16")); // CAROL's open question is still answerable
        assertTrue(_answered(tap, id));
        vm.prank(ALICE);
        tap.setAllowedAsker(c, address(0)); // open to anyone again
        _ask(tap, ALICE, c, x);
    }

    // reading the answer

    function test_answer_view_before_and_after() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g128"); // the widest output
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 id = _ask(tap, ALICE, c, x);
        (bool a, uint256 got) = tap.answer(id);
        assertFalse(a);
        assertEq(got, 0);
        vm.prank(ALICE);
        tap.submit(id, y, _proof("g128"));
        (a, got) = tap.answer(id);
        assertTrue(a);
        assertEq(got, y);
        (a, got) = tap.answer(id ^ 1); // unknown id
        assertFalse(a);
        assertEq(got, 0);
    }

    // question ids

    function testFuzz_id_is_below_the_field_modulus(address o, uint256 c, uint256 x, address a, uint256 n) public view {
        uint256 id = tap.questionId(o, c, x, a, n);
        assertLt(id, 1 << 248);
        assertLt(id, 21888242871839275222246405745257275088548364400416034343698204186575808495617);
        assertEq(id, uint256(keccak256(abi.encode(block.chainid, TAP_ADDR, o, c, x, a, n))) >> 8);
    }

    function test_every_id_field_matters() public {
        uint256 id = tap.questionId(ALICE, 1, 2, CAROL, 3);
        assertTrue(id != tap.questionId(BOB, 1, 2, CAROL, 3));
        assertTrue(id != tap.questionId(ALICE, 9, 2, CAROL, 3));
        assertTrue(id != tap.questionId(ALICE, 1, 9, CAROL, 3));
        assertTrue(id != tap.questionId(ALICE, 1, 2, DAVE, 3));
        assertTrue(id != tap.questionId(ALICE, 1, 2, CAROL, 9));
        assertTrue(id != tap2.questionId(ALICE, 1, 2, CAROL, 3));
        vm.chainId(1);
        assertTrue(id != tap.questionId(ALICE, 1, 2, CAROL, 3));
    }

    function test_swapped_asks_do_not_void_a_proof() public {
        (uint256 c, uint256 nIn, uint256 nOut, uint256 x, uint256 y) = _params("g16");
        _register(tap, ALICE, c, nIn, nOut, address(0));
        uint256 snap = vm.snapshotState();
        for (uint256 order = 0; order < 2; order++) {
            vm.revertToState(snap);
            uint256 id;
            if (order == 0) id = _ask(tap, ALICE, c, x);
            vm.prank(DAVE);
            uint256 other = tap.ask(ALICE, c, x);
            if (order == 1) id = _ask(tap, ALICE, c, x);
            assertEq(id, _id("g16"));
            assertTrue(other != id);
            vm.prank(ALICE);
            tap.submit(id, y, _proof("g16"));
            assertTrue(_answered(tap, id));
            assertFalse(_answered(tap, other));
        }
    }

    function _deadline(uint256 id) internal view returns (uint256 d) {
        (, d, , , , , ) = tap.questions(id);
    }
}
