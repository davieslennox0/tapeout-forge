// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// AI security review tests. Run with audit/run_contract_audit.sh (local EVM, chain id 196, no network).
/// test_FIXED_* check the fix of a finding. test_DOCUMENTED_* show behaviour that is accepted and documented.
/// test_HOLDS_* check a property the project's own tests do not cover.
contract OwnerContract {
    function reg(PrivateTap t, uint256 c, uint256 i, uint256 o) external { t.register(c, i, o, address(0), 1 hours); }
}
contract AskerContract {
    function read(PrivateTap t, uint256 id) external view returns (bool, uint256) { return t.answer(id); }
}

contract AuditTest is Test {
    address constant TAP = address(0x1A7);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA501);
    uint256 constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 constant W = 1 hours;
    bytes4 constant GE_FIELD = bytes4(keccak256("ValueGeFieldOrder()"));
    bytes4 constant SUMCHECK = bytes4(keccak256("SumcheckFailed()"));
    bytes4 constant VERIFY = bytes4(keccak256("verify(bytes,bytes32[])"));
    PrivateTap tap;
    uint256 id; // the question the fixture proof answers
    uint256 c; uint256 nIn; uint256 nOut; uint256 x; uint256 y; bytes proof;

    function setUp() public {
        HonkVerifier v = new HonkVerifier();
        deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(v)), TAP);
        tap = PrivateTap(TAP);
        string memory j = vm.readFile("test/fixtures/g16/params.json");
        c = vm.parseUint(vm.parseJsonString(j, ".commit")); nIn = vm.parseUint(vm.parseJsonString(j, ".n_in"));
        nOut = vm.parseUint(vm.parseJsonString(j, ".n_out")); x = vm.parseUint(vm.parseJsonString(j, ".x"));
        y = vm.parseUint(vm.parseJsonString(j, ".y")); proof = vm.readFileBinary("test/fixtures/g16/proof");
        id = vm.parseUint(vm.parseJsonString(j, ".id"));
    }

    function _reg(address who, uint256 com) internal { vm.prank(who); tap.register(com, nIn, nOut, address(0), W); vm.roll(block.number + 1); }
    function _ask(address owner, uint256 com, uint256 v) internal returns (uint256) { vm.prank(CAROL); return tap.ask(owner, com, v); }

    // ---- findings after the fixes ----

    /// L1: the deadline is in seconds, chosen by the owner, and copied into the question.
    function test_FIXED_L1_window_in_seconds() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        (, uint64 d,,,,,) = tap.questions(id); assertEq(d, block.timestamp + W);
        assertEq(tap.MIN_WINDOW(), 600); assertEq(tap.MAX_WINDOW(), 604800);
    }
    /// L2: an owner under spam can restrict or close. Answering still costs far more than asking.
    function test_FIXED_L2_owner_can_stop_spam() public {
        _reg(ALICE, c);
        uint256 g = gasleft(); _ask(ALICE, c, x); uint256 askGas = g - gasleft();
        vm.prank(ALICE); tap.setAllowedAsker(c, BOB);
        vm.prank(CAROL); vm.expectRevert(bytes("asker not allowed")); tap.ask(ALICE, c, x);
        vm.prank(ALICE); tap.close(c);
        vm.prank(BOB); vm.expectRevert(bytes("closed")); tap.ask(ALICE, c, x);
        vm.prank(ALICE); g = gasleft(); tap.submit(id, y, proof); uint256 submitGas = g - gasleft();
        emit log_named_uint("ask gas", askGas); emit log_named_uint("submit gas", submitGas);
        assertGt(submitGas, 10 * askGas);
    }
    /// L3: another contract can read the answer.
    function test_FIXED_L3_answer_readable_by_contracts() public {
        AskerContract k = new AskerContract(); _reg(ALICE, c); _ask(ALICE, c, x);
        (bool a, uint256 v) = k.read(tap, id); assertFalse(a); assertEq(v, 0);
        vm.prank(ALICE); tap.submit(id, y, proof);
        (a, v) = k.read(tap, id); assertTrue(a); assertEq(v, y);
    }
    /// L4: asks of different askers can change places.
    function test_FIXED_L4_other_askers_do_not_change_the_id() public {
        _reg(ALICE, c); vm.prank(BOB); tap.ask(ALICE, c, x ^ 1); assertEq(_ask(ALICE, c, x), id);
        vm.prank(ALICE); tap.submit(id, y, proof);
    }
    /// L4, what is left: ONE asker's own questions depend on their order (matters for a contract that asks for many users).
    function test_DOCUMENTED_L4_same_asker_order_matters() public {
        _reg(ALICE, c); _ask(ALICE, c, x ^ 1); assertTrue(_ask(ALICE, c, x) != id);
    }
    /// L4: y of a late submit is in the calldata although no answer is recorded.
    function test_DOCUMENTED_L4_late_submit_records_nothing() public {
        _reg(ALICE, c); _ask(ALICE, c, x); vm.warp(block.timestamp + W + 1);
        vm.prank(ALICE); vm.expectRevert(bytes("late")); tap.submit(id, y, proof);
        (bool a, uint256 v) = tap.answer(id); assertFalse(a); assertEq(v, 0);
    }
    /// I1: registration proves nothing.
    function test_DOCUMENTED_I1_unanswerable_registrations_accepted() public {
        _reg(ALICE, c + P); uint256 q = _ask(ALICE, c + P, x);
        vm.prank(ALICE); vm.expectRevert(GE_FIELD); tap.submit(q, y, proof);
    }
    function test_DOCUMENTED_I1_wrong_shape_registration_accepted() public {
        vm.prank(ALICE); tap.register(c, nIn + 1, nOut, address(0), W); vm.roll(block.number + 1); _ask(ALICE, c, x);
        vm.prank(ALICE); vm.expectRevert(SUMCHECK); tap.submit(id, y, proof);
    }
    function test_DOCUMENTED_I1_copied_commitment_registers() public {
        _reg(ALICE, c); _reg(BOB, c);
        (uint48 b,,,,,) = tap.registry(keccak256(abi.encode(BOB, c))); assertGt(b, 0);
    }

    // ---- properties that hold ----

    /// The verifier receives exactly the nine expected values, for another chain, address, owner, shape and question.
    function test_HOLDS_exact_public_inputs() public {
        vm.chainId(5);
        address at = address(0xBEEF); deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(tap.verifier())), at);
        PrivateTap t = PrivateTap(at);
        vm.prank(BOB); t.register(77, 9, 3, address(0), W); vm.roll(block.number + 1);
        vm.prank(CAROL); uint256 q = t.ask(BOB, 77, 300);
        bytes32[] memory pi = new bytes32[](9);
        pi[0] = bytes32(uint256(77)); pi[1] = bytes32(uint256(9)); pi[2] = bytes32(uint256(3)); pi[3] = bytes32(uint256(300));
        pi[4] = bytes32(uint256(6)); pi[5] = bytes32(uint256(5)); pi[6] = bytes32(uint256(0xBEEF)); pi[7] = bytes32(uint256(0xB0B)); pi[8] = bytes32(q);
        bytes memory call_ = abi.encodeWithSelector(VERIFY, bytes(hex"1234"), pi);
        vm.mockCall(address(tap.verifier()), abi.encodeWithSelector(VERIFY), abi.encode(true));
        vm.expectCall(address(tap.verifier()), call_, 1);
        vm.prank(BOB); t.submit(q, 6, hex"1234");
        (, uint256 v) = t.answer(q); assertEq(v, 6);
    }
    /// The widest shape: the top bits of x and y survive storage.
    function test_HOLDS_widest_x_and_y() public {
        vm.prank(ALICE); tap.register(c, 16, 8, address(0), W); vm.roll(block.number + 1);
        uint256 q = _ask(ALICE, c, 65535); (,,,,,, uint16 xx) = tap.questions(q); assertEq(xx, 65535);
        vm.mockCall(address(tap.verifier()), abi.encodeWithSelector(VERIFY), abi.encode(true));
        vm.prank(ALICE); vm.expectRevert(bytes("y too large")); tap.submit(q, 256, "");
        vm.prank(ALICE); tap.submit(q, 255, ""); (, uint256 v) = tap.answer(q); assertEq(v, 255);
    }
    function test_HOLDS_owner_change_events() public {
        _reg(ALICE, c);
        vm.expectEmit(TAP); emit PrivateTap.AllowedAskerChanged(ALICE, c, BOB); vm.prank(ALICE); tap.setAllowedAsker(c, BOB);
        vm.expectEmit(TAP); emit PrivateTap.Closed(ALICE, c); vm.prank(ALICE); tap.close(c);
    }
    function test_HOLDS_owner_controls_need_registration() public {
        vm.prank(ALICE); vm.expectRevert(bytes("unregistered")); tap.close(c);
        vm.prank(ALICE); vm.expectRevert(bytes("unregistered")); tap.setAllowedAsker(c, BOB);
    }

    function test_HOLDS_y_plus_modulus_rejected() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        uint256[4] memory bad = [y + P, y + 256, y | (1 << 255), uint256(1) << nOut];
        for (uint256 i; i < 4; i++) { vm.prank(ALICE); vm.expectRevert(bytes("y too large")); tap.submit(id, bad[i], proof); }
    }
    function test_HOLDS_other_owner_cannot_use_proof() public {
        _reg(BOB, c); uint256 q = _ask(BOB, c, x);
        vm.prank(BOB); vm.expectRevert(SUMCHECK); tap.submit(q, y, proof);
    }
    function test_HOLDS_last_second_accepted() public {
        _reg(ALICE, c); _ask(ALICE, c, x); vm.warp(block.timestamp + W);
        vm.prank(ALICE); tap.submit(id, y, proof);
    }
    function test_HOLDS_first_second_after_deadline_rejected() public {
        _reg(ALICE, c); _ask(ALICE, c, x); vm.warp(block.timestamp + W + 1);
        vm.prank(ALICE); vm.expectRevert(bytes("late")); tap.submit(id, y, proof);
    }
    function test_HOLDS_unknown_id_rejected() public { vm.prank(ALICE); vm.expectRevert(bytes("no question")); tap.submit(7, y, proof); }
    function test_HOLDS_unknown_id_from_zero_rejected() public { vm.prank(address(0)); vm.expectRevert(bytes("no question")); tap.submit(7, y, proof); }
    function test_HOLDS_reregistration_rejected() public {
        _reg(ALICE, c); vm.prank(ALICE); vm.expectRevert(bytes("registered")); tap.register(c, nIn, nOut, address(0), W);
    }
    function test_HOLDS_shape_limits() public {
        uint256[2][4] memory bad = [[uint256(0), 1], [uint256(17), 1], [uint256(4), 0], [uint256(4), 9]];
        for (uint256 i; i < 4; i++) { vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, bad[i][0], bad[i][1], address(0), W); }
        vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, 256 + 4, 1, address(0), W);   // no uint8 truncation
        vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, 4, 256 + 1, address(0), W);
        vm.prank(ALICE); tap.register(c, 16, 8, address(0), W);
    }
    function test_HOLDS_asker_and_events() public {
        vm.expectEmit(TAP); emit PrivateTap.Registered(ALICE, c, nIn, nOut, address(0), W); _reg(ALICE, c);
        vm.expectEmit(TAP); emit PrivateTap.Asked(id, ALICE, c, CAROL, x, block.timestamp + W); _ask(ALICE, c, x);
        (address o, uint64 d, bool a,, uint256 cc, address asker, uint16 xx) = tap.questions(id);
        assertEq(o, ALICE); assertEq(cc, c); assertEq(xx, x); assertEq(asker, CAROL); assertEq(d, block.timestamp + W); assertFalse(a);
        vm.expectEmit(TAP); emit PrivateTap.Answered(id, y); vm.prank(ALICE); tap.submit(id, y, proof);
    }
    function test_HOLDS_every_proof_word_matters() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        for (uint256 w = 0; w < proof.length / 32; w += 5) {      // one flipped bit in every fifth word
            bytes memory p = proof; p[w * 32 + 31] ^= 0x01;
            vm.prank(ALICE); vm.expectRevert(); tap.submit(id, y, p);
        }
        vm.prank(ALICE); vm.expectRevert(); tap.submit(id, y, bytes.concat(proof, bytes32(0)));
        vm.prank(ALICE); vm.expectRevert(); tap.submit(id, y, "");
    }
    function test_HOLDS_contract_can_own_and_be_asked() public {
        OwnerContract o = new OwnerContract(); o.reg(tap, c, nIn, nOut); vm.roll(block.number + 1);
        assertTrue(_ask(address(o), c, x) != 0);
    }
    function test_HOLDS_verifier_rejecting_with_false_is_respected() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        vm.mockCall(address(tap.verifier()), abi.encodeWithSelector(VERIFY), abi.encode(false));
        vm.prank(ALICE); vm.expectRevert(bytes("bad proof")); tap.submit(id, y, proof);
    }
}
