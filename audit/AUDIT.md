# Security review of private-run

**This is an AI review (Claude), not a professional audit.** Do not treat it as clearance to hold value. The review covers commit `164426e` on `spike/private-run`, dated 2026-12-25. The fixes made afterwards are marked below. The same AI wrote the fixes, so nobody independent has reviewed them.

**Result at `164426e`:** no Critical, High or Medium finding. I could not get a wrong output accepted, reuse a proof, or answer for someone else. There are five Low findings (four about how `PrivateTap` behaves in use, one about weak tests) and five Info notes.

Everything ran locally on test circuits with nargo 1.0.0 (`275d3ab1`), bb 5.3.0, forge 1.7.1 and solc 0.8.30. No transaction was sent. X Layer was only read (block times and gas price).

## Status after the fixes

| Id | Status | What changed |
|---|---|---|
| L1 | **Fixed** | The owner sets the window at registration, from 10 minutes to 7 days. The deadline is a timestamp copied into each question. |
| L2 | **Fixed**, cost gap documented | `close` and `setAllowedAsker` stop new asks; open questions stay answerable. An answer still costs about 19 times more gas than an ask. |
| L3 | **Fixed** | `y` is stored, and `answer(id)` returns `(answered, y)`. |
| L4 | **Fixed** between askers, rest documented | Ids no longer depend on other askers. Two limits remain, described below the table. |
| L5 | **Fixed** | CI runs the audit tests, the lying-prover test, the evaluator tests and all mutants, and fails if an unexpected mutant survives. |
| I1 | **Documented** | Registration still proves nothing. Stated in `PrivateTap.sol` and `RESULTS-private-run.md`. |
| I2 | **Fixed** for this workflow | nargo, bb and forge are pinned with SHA-256, forge-std and the actions by commit. The runner image and the repo's other workflows are not pinned. |
| I3 | **Fixed**, library addresses documented | `tap-verifier/VERIFIER.sha256` is checked on every build. A deployer must still check the two linked library addresses by hand. |
| I4 | **Documented** | Salts still stay on disk after a run. Stated in `RESULTS-private-run.md`. |
| I5 | **Fixed** | Size corrected. The comment in Shroud's file is unchanged and explained in `circuits/shroud/NOTICE.md`. |

No finding is open. What remains of L4:
- `y` is public as soon as `submit` is sent, even if it is late or reverts. No contract can prevent this, because `y` is calldata.
- One asker's own questions are numbered in order. If a single contract asks on behalf of many users and its asks swap places, the ids change.

## Findings

This section describes the code at `164426e`. Line numbers and test names refer to that commit; the tests were later renamed `test_FIXED_*` and `test_DOCUMENTED_*`.

### L1. The answer window is about 50 seconds (Low)
`tap-verifier/src/PrivateTap.sol:38`, `:81`

`DEADLINE` is 50 blocks. X Layer made exactly 100,000 blocks in 100,000 seconds (blocks 79,357,954 to 79,457,954), so the window is about 50 seconds.
1. Someone asks at block N.
2. The owner's prover, RPC or multisig takes more than 50 seconds, or the network is congested.
3. `submit` reverts with `late`, and that id can never be answered.

An always-on bot can meet this. A person or a multisig usually cannot. The contract applies no penalty, so the harm depends on what users read into an unanswered question.
Test: `test_FINDING_deadline_is_50_blocks`, `test_HOLDS_first_block_after_deadline_rejected`.

### L2. Asking is cheap, answering is expensive, and the owner cannot close or restrict (Low)
`PrivateTap.sol:57-63`, `:65-74`

1. The owner registers with `allowedAsker = 0`.
2. An attacker sends many asks. By the project's own figures an ask costs about 161,000 gas and an answer about 2.66 million, roughly 16 times more.
3. The owner must pay for every answer or leave questions unanswered, and cannot tell real askers from spam.
4. The owner cannot stop it: registering again reverts with `registered`, and there is no close function.

Spam does not block other answers, and gas is cheap on X Layer today (0.02 gwei).
Test: `test_FINDING_ask_spam_amplification`.

### L3. Other contracts cannot read the answer (Low)
`PrivateTap.sol:95-96`

`submit` stores only `answered = true`. `y` appears only in the `Answered` event, which contracts cannot read. A contract that asks a question learns that it was answered, not what the answer was. The only storage write is the flag bit.
Test: `test_FINDING_answer_not_readable_by_contracts`.

### L4. Reordered asks void a prepared proof and still reveal `y` (Low)
`PrivateTap.sol:71`, `:93`

Ids come from one global counter.
1. Ask A gets id 1 and ask B gets id 2. The owner proves A for id 1.
2. A reorg swaps the two asks.
3. The proof fails for both ids, and the owner must prove again inside the same window.
4. `y` was plain calldata in the reverted transaction, so it is public although no answer was recorded. The same is true of a late answer.

The mechanism is demonstrated locally. That X Layer reorgs this way in practice is **unproven**.
Test: `test_FINDING_reordered_asks_void_proof_but_reveal_y`.

### L5. The project's tests miss most broken constraints (Low)
`tools/run_cases.py:131-146`, `tap-verifier/test/PrivateTap.t.sol`

The project's checks miss 26 of 30 circuit mutants (23 of them real defects) and 18 of 38 contract mutants. The code is correct today, but a later mistake would pass CI. For example, removing the gate check lets a prover claim any output, and every project test still passes. The full list is below. Six negative contract tests also use a bare `expectRevert()`, so they would pass on any revert.

### Info
- **I1. Registration proves nothing.** `PrivateTap.sol:57-63` accepts a commitment at or above the field modulus, a shape that is not the committed one, or a commitment copied from someone else. Such entries can be asked about but never answered, so the asker wastes gas. Tests: `test_FINDING_unanswerable_registrations_accepted`, `_wrong_shape_registration_accepted`, `_copied_commitment_registers`.
- **I2. The build is not pinned.** `.github/workflows/private-run.yml:24-31` pipes installers from moving branches into bash, without checksums. Actions and Foundry use moving tags, and `scripts/run.sh:9` installs an unpinned forge-std and hides failures. A compromised source could change the generated verifier. No compromise was seen.
- **I3. No reference verifier.** `HonkVerifier.sol` is generated and ignored by git, and no hash is recorded. It also links two external libraries (`RelationsLib`, `ZKTranscriptLib`). A deployer has nothing to compare the verifier or the library addresses with. Values reproduced here: `vk` SHA-256 `1b704a58…bffd0`, `HonkVerifier.sol` SHA-256 `9aea616b…46938`, `VK_HASH` `0x076842f7…3ea161`.
- **I4. Salts stay on disk.** `tools/run_cases.py:109-124` and `tools/run_chips.py:63-81` leave the salt and netlist in plain text in `circuits/*/Prover_*.toml` (mode 0644), and witnesses in `circuits/target/`. Git ignores them and CI does not upload them. This is fine for test circuits, not for a real one.
- **I5. Stale text.** `RESULTS-private-run.md` gives `PrivateTap` as 1,407 bytes; the latest CI run says 3,580. `circuits/shroud/src/tap02.nr:3-6` still says the netlist is a public input.

## Checked and holds

**Circuit**
- **Lying prover.** I changed only the two unconstrained functions, `split_gate` and `signals`, and confirmed the verification key stayed identical. All 12 forged runs were rejected, each by the expected constraint (`tools/hint_forgery.py`).
- **Evaluator against TAP-02.** 656 circuits agree with an independent evaluator, and the flipped output was rejected every time. They include nIn 0, 1, 15 and 16, g = 1, g = nOut = 8, and g = 128. All 262 truth-table rows of the official NAND vectors match. All four ill-formed vectors that can be written as NAND words are rejected.
- **Bounds.** g = 0, g = 129, nOut = 0, nOut = 9, nOut > g, nIn = 17, forward and self references, non-zero padding, gate words of 2^48 or more, and x bits beyond nIn are all rejected. Index sums stay at or below 145, so u32 cannot wrap.
- **Redundant constraints.** The two 24-bit range checks (`tap02.nr:33-34`) and `nIn <= 16` (`:53`) are backed up by the index checks and the array bound. Removing them changes nothing; keep them.
- **Poseidon2.** I regenerated all 88 round constants with the Grain generator. They match the tables in nargo and bb, as does the internal diagonal. My own sponge matches bb's published hash vector and every commitment tested. The input is always 132 words, and the length is in the capacity (132 · 2^64), so there is no padding ambiguity. There is no application-specific domain tag; nothing else here hashes 132 words, so I found no way to exploit that.
- **Third-party code.** `tap02.nr` and `poseidon2.nr` are byte-identical to upstream Shroud.

**Verifier**
- **Right contract.** It is the ZK version (`BaseZKHonkVerifier`). My key equals the one from CI run 51832599490.
- **Trusted setup.** The G2 point equals Aztec's published `g2.dat` (the Ignition ceremony setup). Soundness needs at least one honest participant in that ceremony.
- **Public inputs.** The order matches the circuit. Any value at or above the modulus reverts with `ValueGeFieldOrder`. `y + p`, `y + 256` and `y | 2^255` are all rejected. (The new contract refuses such a `y` before calling the verifier.)
- **Changed proofs.** One flipped bit in every fifth word, an extra word, and an empty proof are all rejected.

**Contract**
- Another owner, id, address or chain cannot use a proof.
- `verify` is a static call, so it cannot re-enter and change state.
- An ask in the registration block is refused. Asks and answers in one block cause no problem.
- A contract can own a registration and be asked (tested). From reading, its answers bind to its own address; I did not prove one end to end.

**Secrets**
- The salt is 31 bytes from `os.urandom`, new for each circuit.
- None of the 6 salts from my local run appears in the files CI would upload, the fixtures or the run log. The logs of the last two CI runs print no salt, and none is committed in the reviewed paths.
- Ten proofs of one statement all differ. Across 136 proofs, 15 words never change, and all 15 are zero.

### Published advisories

| Advisory | Affects this project? |
|---|---|
| [GHSA-2hc8-mq24-76v2](https://github.com/AztecProtocol/aztec-packages/security/advisories/GHSA-2hc8-mq24-76v2) (High, bb native verifier) | No. Fixed in 5.2.1, and the fix is in 5.3.0. Solidity verifiers and non-recursive circuits are not affected. |
| [GHSA-73xc-j27q-wg75](https://github.com/AztecProtocol/aztec-packages/security/advisories/GHSA-73xc-j27q-wg75) (Medium, bb native crash) | No. Fixed in 5.2.1. |
| Missing Libra boundary check, [commit 58bf73a](https://github.com/AztecProtocol/aztec-packages/commit/58bf73a), reportedly [used to drain Payy](https://github.com/xochi-fi/pxe-bridge/issues/26) | No. The fix is in 5.3.0, and the generated contract has the extra opening (`SMALL_IPA_BOUNDARY_OPENING_IDX`). |
| [Noir advisories](https://github.com/noir-lang/noir/security/advisories), including [GHSA-cp84-xrj5-49vg](https://github.com/noir-lang/noir/security/advisories/GHSA-cp84-xrj5-49vg) (Critical, Field to u128 cast) | None names 1.0.0. Those that list a patched version were fixed in 1.0.0-beta.22 or earlier; a few list none. |

bb [v6.0.0](https://github.com/AztecProtocol/aztec-packages/releases/tag/v6.0.0) adds soundness hardening that is not marked as part of 5.3.0. I read the notes for the proving-system commits. They concern native or recursive verifiers and other proof types, not this Solidity verifier. Watch for new advisories.

## Mutation tests

Each mutant breaks one thing. "Project" is the project's own checks; "audit" is the tests in this folder. CI runs both.

### After the fixes

**Contract: 72 mutants of the new `PrivateTap.sol`. None survives both suites.** Survive the project's tests, caught by the audit's (18):
- `register`: nIn = 0, nIn > 16, nOut = 0 or nOut > 8 allowed; whole shape check removed; nOut limit 7 (6).
- `ask`: wrong asker stored (1).
- `submit`: unknown-id check removed, y bound removed, y bound off by one, verifier's `false` ignored, contract address fixed, caller fixed (6).
- Events: `Registered`, `AllowedAskerChanged`, `Closed`, `Asked` or `Answered` missing; `Answered` with the wrong y (6).

**Circuit: 30 mutants. Three survive both suites,** and all three are redundant: the 24-bit range check on a, the 24-bit range check on b, and nIn ≤ 16. The index checks and the array bound already imply them, so removing one changes nothing. Keep them. The circuit did not change, so the project's own replayed checks still miss the same 26; the audit's checks catch the other 23.

### At `164426e`

- Contract: 18 of 38 mutants survived the project's tests; none survived both.
- Circuit: 26 of 30 survived the project's checks; the same three redundant ones survived both. Making `binding` private was run end to end and was caught.

## Not checked
- The soundness and zero-knowledge of UltraHonk itself, the bb prover, and the Noir compiler. I relied on them.
- Statistical leakage in proofs beyond the comparison above, and timing of a real prover.
- X Layer's reorg behaviour, sequencer ordering rules and congestion.
- A full read of all 2,491 lines of the generated verifier. I read the public-input, transcript-input, pairing and Libra parts.
- Every one of the 65,536 inputs, or every circuit: the evaluator evidence is testing plus reading, not a formal proof.
- GitHub Actions was not used for the review itself; it runs the checks since the fixes.

## Reproduce
Install the pinned tools with `scripts/install-tools.sh <dir>` and put `<dir>` on `PATH`. The build also needs GNU time. CI runs all of this in `.github/workflows/private-run.yml`.
- Contract tests: `audit/run_contract_audit.sh <empty dir>`
- Contract mutants: `audit/tools/mutate_contract.py <that dir>/tap-verifier 0 1`
- Lying prover: `audit/tools/hint_forgery.py <dir> 0 1`
- Circuit mutants: `audit/tools/mutate_circuit.py <dir> 0 1`
- Evaluator: `audit/tools/diff_eval.py <compiled circuits copy> 0 1 600 77` and `tap02_vectors.py <same> <vectors.json>`

## Findings table

| Id | Severity | Finding | Where | Evidence | Status |
|---|---|---|---|---|---|
| L1 | Low | Answer window is about 50 seconds | `PrivateTap.sol:38` | Test and block times | Fixed |
| L2 | Low | Cheap asks force costly answers; no close or restrict | `PrivateTap.sol:57-74` | Test | Fixed; cost gap documented |
| L3 | Low | Contracts cannot read `y` | `PrivateTap.sol:95-96` | Test | Fixed |
| L4 | Low | Reordered asks void the proof and reveal `y` | `PrivateTap.sol:71` | Test; real reorgs unproven | Fixed between askers; rest documented |
| L5 | Low | Tests miss 23 real circuit defects and 18 contract mutants | `run_cases.py`, `PrivateTap.t.sol` | Mutation runs | Fixed |
| I1 | Info | Unanswerable or copied registrations accepted | `PrivateTap.sol:57-63` | Tests | Documented |
| I2 | Info | Unpinned installers, actions and forge-std | `private-run.yml:24-36` | Read | Fixed |
| I3 | Info | No recorded verifier hash or library addresses | `.gitignore:23` | Read | Fixed; library addresses documented |
| I4 | Info | Salt and netlist left on disk in plain text | `run_cases.py:109-124` | Seen locally | Documented |
| I5 | Info | Stale size and comment | `RESULTS-private-run.md`, `tap02.nr:3-6` | CI log | Fixed |

## Claims

Verdicts at `164426e`, with the effect of the fixes.

| Claim | Verdict |
|---|---|
| A. No wrong output accepted | **Holds**, assuming UltraHonk and the setup are sound |
| B. One commitment, one circuit | **Holds**, assuming Poseidon2 is collision resistant |
| C. Nothing else leaks | **Fails narrowly.** The netlist and gate count stay hidden, if UltraHonk is zero-knowledge. But `y` from a reverted or late answer is public too (L4). Unchanged, now documented. |
| D. No proof reuse | **Holds** |
| E. Nobody can block or answer for others | **Holds in the contract's logic.** Nobody can answer for the owner or block an ask. The short window and spam made it weak in practice (L1, L2); the longer window and `close` address that. |
| F. Evaluator matches TAP-02 | **Holds** in every test |

## Three most important fixes (all done)
1. Make the answer window longer and set it in seconds, and let the owner close a registration or change who may ask (L1, L2).
2. Store `y` with the challenge so contracts can read it, and derive the id from the owner, commitment, asker, x and a per-asker counter so that reordering asks does not void proofs (L3, L4).
3. Add the tests in `audit/` to CI, and pin the tools and the verifier hash (L5, I2, I3).
