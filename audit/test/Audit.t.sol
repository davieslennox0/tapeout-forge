// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {HonkVerifier} from "../src/HonkVerifier.sol";
import {PrivateTap} from "../src/PrivateTap.sol";

/// AI security review tests. Run with audit/run_contract_audit.sh (local EVM, chain id 196, no network).
/// test_FINDING_* demonstrate a weakness (they pass while the weakness exists).
/// test_HOLDS_* check a property the project's own tests do not cover.
contract OwnerContract {
    function reg(PrivateTap t, uint256 c, uint256 i, uint256 o) external { t.register(c, i, o, address(0)); }
}

contract AuditTest is Test {
    address constant TAP = address(0x1A7);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA501);
    uint256 constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    PrivateTap tap;
    uint256 c; uint256 nIn; uint256 nOut; uint256 x; uint256 y; bytes proof;

    function setUp() public {
        HonkVerifier v = new HonkVerifier();
        deployCodeTo("PrivateTap.sol:PrivateTap", abi.encode(address(v)), TAP);
        tap = PrivateTap(TAP);
        string memory j = vm.readFile("test/fixtures/g16/params.json");
        c = vm.parseUint(vm.parseJsonString(j, ".commit")); nIn = vm.parseUint(vm.parseJsonString(j, ".n_in"));
        nOut = vm.parseUint(vm.parseJsonString(j, ".n_out")); x = vm.parseUint(vm.parseJsonString(j, ".x"));
        y = vm.parseUint(vm.parseJsonString(j, ".y")); proof = vm.readFileBinary("test/fixtures/g16/proof");
    }

    function _reg(address who, uint256 com) internal { vm.prank(who); tap.register(com, nIn, nOut, address(0)); vm.roll(block.number + 1); }
    function _ask(address owner, uint256 com, uint256 v) internal returns (uint256) { vm.prank(CAROL); return tap.ask(owner, com, v); }

    // ---- findings ----

    /// A question costs the asker far less than an answer costs the owner, and the owner cannot close or restrict it.
    function test_FINDING_ask_spam_amplification() public {
        _reg(ALICE, c);
        _ask(ALICE, c, x); // id 1, warms nothing across transactions; measured below on a fresh id
        vm.cool(TAP);
        uint256 g = gasleft(); vm.prank(CAROL); tap.ask(ALICE, c, x ^ 1); uint256 askGas = g - gasleft();
        vm.cool(TAP);
        g = gasleft(); vm.prank(ALICE); tap.submit(1, y, proof); uint256 submitGas = g - gasleft();
        emit log_named_uint("ask gas", askGas); emit log_named_uint("submit gas", submitGas);
        assertGt(submitGas, 10 * askGas);
        vm.prank(ALICE); vm.expectRevert(bytes("registered")); tap.register(c, nIn, nOut, BOB); // cannot restrict later
    }

    /// If two asks swap places (reorg, or ordering before the ask is final) the prepared proof is useless for either id.
    /// y was already in the calldata of the reverted transaction, although no answer is recorded.
    function test_FINDING_reordered_asks_void_proof_but_reveal_y() public {
        _reg(ALICE, c);
        uint256 snap = vm.snapshotState();
        assertEq(_ask(ALICE, c, x), 1); assertEq(_ask(ALICE, c, x ^ 1), 2);
        vm.prank(ALICE); tap.submit(1, y, proof);           // works in the original order
        vm.revertToState(snap);
        assertEq(_ask(ALICE, c, x ^ 1), 1); assertEq(_ask(ALICE, c, x), 2);
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y, proof);
        vm.prank(ALICE); vm.expectRevert(); tap.submit(2, y, proof);
        (,,,,, bool a) = tap.challenges(2); assertFalse(a);
    }

    /// y is only in an event. No storage slot written by submit holds it, so another contract cannot read the answer.
    function test_FINDING_answer_not_readable_by_contracts() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        vm.startStateDiffRecording(); vm.prank(ALICE); tap.submit(1, y, proof);
        Vm.AccountAccess[] memory acc = vm.stopAndReturnStateDiff(); uint256 writes;
        for (uint256 i; i < acc.length; i++) for (uint256 k; k < acc[i].storageAccesses.length; k++) {
            Vm.StorageAccess memory s = acc[i].storageAccesses[k];
            if (s.isWrite && s.account == TAP) { writes++; assertEq(uint256(s.previousValue ^ s.newValue), uint256(1) << 224); }
        }
        assertEq(writes, 1); // the single write only flips the answered flag
    }

    /// register() takes any number: one that is not a field element, or a shape that is not the committed one.
    /// It can be asked about (the asker pays) and can never be answered.
    function test_FINDING_unanswerable_registrations_accepted() public {
        _reg(ALICE, c + P); _ask(ALICE, c + P, x);
        vm.prank(ALICE); vm.expectRevert(bytes4(keccak256("ValueGeFieldOrder()"))); tap.submit(1, y, proof);
    }
    function test_FINDING_wrong_shape_registration_accepted() public {
        vm.prank(ALICE); tap.register(c, nIn + 1, nOut, address(0)); vm.roll(block.number + 1); _ask(ALICE, c, x);
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y, proof);
    }

    /// Anyone can register somebody else's commitment under their own name.
    function test_FINDING_copied_commitment_registers() public {
        _reg(ALICE, c); _reg(BOB, c);
        (uint64 b,,,) = tap.registry(keccak256(abi.encode(BOB, c))); assertGt(b, 0);
    }

    /// 50 blocks. X Layer makes one block a second, so this is about 50 seconds.
    function test_FINDING_deadline_is_50_blocks() public { assertEq(tap.DEADLINE(), 50); }

    // ---- properties that hold ----

    function test_HOLDS_y_plus_modulus_rejected() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        vm.prank(ALICE); vm.expectRevert(bytes4(keccak256("ValueGeFieldOrder()"))); tap.submit(1, y + P, proof);
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y + 256, proof);
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y | (1 << 255), proof);
    }
    function test_HOLDS_other_owner_cannot_use_proof() public {
        _reg(BOB, c); assertEq(_ask(BOB, c, x), 1);     // same commit, x and id; only the caller differs
        vm.prank(BOB); vm.expectRevert(); tap.submit(1, y, proof);
    }
    function test_HOLDS_last_block_of_deadline_accepted() public {
        _reg(ALICE, c); _ask(ALICE, c, x); vm.roll(block.number + 50);
        vm.prank(ALICE); tap.submit(1, y, proof);
    }
    function test_HOLDS_first_block_after_deadline_rejected() public {
        _reg(ALICE, c); _ask(ALICE, c, x); vm.roll(block.number + 51);
        vm.prank(ALICE); vm.expectRevert(bytes("late")); tap.submit(1, y, proof);
    }
    function test_HOLDS_unknown_id_rejected() public { vm.prank(ALICE); vm.expectRevert(bytes("no challenge")); tap.submit(7, y, proof); }
    function test_HOLDS_unknown_id_from_zero_rejected() public { vm.prank(address(0)); vm.expectRevert(bytes("no challenge")); tap.submit(7, y, proof); }
    function test_HOLDS_reregistration_rejected() public {
        _reg(ALICE, c); vm.prank(ALICE); vm.expectRevert(bytes("registered")); tap.register(c, nIn, nOut, address(0));
    }
    function test_HOLDS_shape_limits() public {
        uint256[2][4] memory bad = [[uint256(0), 1], [uint256(17), 1], [uint256(4), 0], [uint256(4), 9]];
        for (uint256 i; i < 4; i++) { vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, bad[i][0], bad[i][1], address(0)); }
        vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, 256 + 4, 1, address(0));   // no uint8 truncation
        vm.prank(ALICE); vm.expectRevert(bytes("shape")); tap.register(c, 4, 256 + 1, address(0));
        vm.prank(ALICE); tap.register(c, 16, 8, address(0));
    }
    function test_HOLDS_asker_and_events() public {
        vm.expectEmit(TAP); emit PrivateTap.Registered(ALICE, c, nIn, nOut, address(0)); _reg(ALICE, c);
        vm.expectEmit(TAP); emit PrivateTap.Asked(1, ALICE, c, CAROL, x); _ask(ALICE, c, x);
        (address o, uint256 cc, uint256 xx, address asker, uint64 b, bool a) = tap.challenges(1);
        assertEq(o, ALICE); assertEq(cc, c); assertEq(xx, x); assertEq(asker, CAROL); assertEq(b, block.number); assertFalse(a);
        vm.expectEmit(TAP); emit PrivateTap.Answered(1, y); vm.prank(ALICE); tap.submit(1, y, proof);
    }
    function test_HOLDS_every_proof_word_matters() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        for (uint256 w = 0; w < proof.length / 32; w += 5) {      // one flipped bit in every fifth word
            bytes memory p = proof; p[w * 32 + 31] ^= 0x01;
            vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y, p);
        }
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y, bytes.concat(proof, bytes32(0)));
        vm.prank(ALICE); vm.expectRevert(); tap.submit(1, y, "");
    }
    function test_HOLDS_contract_can_own_and_be_asked() public {
        OwnerContract o = new OwnerContract(); o.reg(tap, c, nIn, nOut); vm.roll(block.number + 1);
        assertEq(_ask(address(o), c, x), 1);
    }
    function test_HOLDS_verifier_rejecting_with_false_is_respected() public {
        _reg(ALICE, c); _ask(ALICE, c, x);
        vm.mockCall(address(tap.verifier()), abi.encodeWithSelector(bytes4(keccak256("verify(bytes,bytes32[])"))), abi.encode(false));
        vm.prank(ALICE); vm.expectRevert(bytes("bad proof")); tap.submit(1, y, proof);
    }
}
