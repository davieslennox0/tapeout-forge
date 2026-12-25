# private-run: prove a hidden TAP-02 circuit behind a commitment (test circuits only)

Test circuits only. No mainnet or testnet transaction, no deployment, no publish. The contract ran only in a local EVM forked from X Layer (chain 196) with `forge test --fork-url https://rpc.xlayer.tech`; that fork reads state and sends nothing.

Round 1 green run: GitHub Actions run 51827769305 (`private-run spike`, branch `spike/private-run`). Artifact `private-run-out` (summary.json, run.log, forge.log, sizes.log, per-size timing files).

## What is proved

"The hidden TAP-02 netlist behind commitment C outputs y on public input x."

- **Private:** the netlist (gate words, gate count `g`) and a random 31-byte salt.
- **Public:** `commit` C, `nIn`, `nOut`, `x`, `y`, and binding = [chain id, contract address, caller, nonce].
- **Commitment:** `C = Poseidon2(gates[0..128) || g || nIn || nOut || salt)`, using Shroud's Poseidon2 sponge. It binds the netlist, the gate count, nIn and nOut, and the salt.
- **Evaluator:** Shroud's `tap02.nr` (MIT, unchanged), with a 16-input, 128-gate, 8-output limit. The netlist is a private witness here; Shroud keeps it public.
- **Binding:** the contract builds the 9 public inputs itself, from `block.chainid`, its own address, `msg.sender` and the caller's nonce. A proof verifies only for those values. Each (caller, nonce) pair can be used once.

## Results

Versions (from the run): nargo 1.0.0 (noirc `1.0.0+275d3ab1`, the same build that Shroud's circuits record), bb 5.3.0 (the version of `@aztec/bb.js` Shroud uses), forge 1.11.0, solc 0.8.30.

| | 16 gates (nIn 4, nOut 1) | 64 gates (nIn 8, nOut 2) | 128 gates (nIn 16, nOut 4) |
|---|---|---|---|
| Witness (nargo execute) | 0.36 s | 0.26 s | 0.26 s |
| Prove (`bb prove -t evm`, UltraHonk, ZK) | 0.31 s | 0.31 s | 0.33 s |
| Prover peak memory (`/usr/bin/time`) | 34.7 MB | 34.7 MB | 34.7 MB |
| Proof size | 8,000 B | 8,000 B | 8,000 B |
| Public inputs | 288 B (9 fields) | 288 B | 288 B |
| Verify (bb, native) | 5 ms | 5 ms | 5 ms |
| `submit` gas, forge gasleft delta (excludes intrinsic) | 2,517,473 | 2,517,269 | 2,517,353 |
| Estimated full tx gas (+21,000 intrinsic, +~122,000 proof calldata) | ~2.66 M | ~2.66 M | ~2.66 M |

- The estimated tx gas is my arithmetic from the measured delta, not a broadcast. The calldata term assumes EIP-2028 pricing (16 gas per non-zero byte, 4 per zero byte) on the 8,000-byte proof.
- Each figure is one run on a 4-core GitHub runner. I did not repeat a run to get variance.
- The three sizes look the same because the circuit always evaluates all 128 gate slots (unused slots are NAND(0,0) padding). Proving time, proof size and gas do not depend on the real gate count. The 128-gate case is the same circuit as the 16-gate case; only the private witness differs.
- Contract sizes (forge `--sizes`): `HonkVerifier` 18,304 bytes runtime (under the 24,576 limit), `PrivateTap` 5,086 bytes runtime (round 4; it was 1,407 in round 1 and 3,580 in round 3).

## Rejection checks

Witness-level (`nargo execute` must fail; a fresh witness is needed for each case, all four failed as expected for each size):

| Case | 16 | 64 | 128 |
|---|---|---|---|
| Wrong output y (y XOR 1) | rejected | rejected | rejected |
| Changed gate (gate 0 becomes NAND(a,a)) | rejected | rejected | rejected |
| Wrong salt | rejected | rejected | rejected |
| Wrong nIn (+1, or -1 at nIn 16) | rejected | rejected | rejected |

On-chain (forge, 9 tests, all passed on the fork):
- `test_accept_g16`, `_g64`, `_g128`: an honest proof is accepted and the nonce is marked used.
- `test_replay_rejected`: the same caller reusing a nonce reverts with `replay`.
- `test_wrong_output_rejected`: a valid proof with y XOR 1 is rejected.
- `test_wrong_caller_rejected`: the same proof sent from another address is rejected (binding).
- `test_wrong_nonce_rejected`: a different nonce is rejected (binding).
- `test_wrong_chain_rejected`: the same proof on another chain id is rejected (binding).
- `test_tampered_proof_rejected`: one flipped byte in the proof is rejected.

Contract-address binding: now tested (round 2, below).

## What an observer still learns

- **Commitment C.** A salted Poseidon2 hash of the netlist, gate count, nIn and nOut. It does not reveal the gates. The salt is 31 random bytes.
- **nIn and nOut, in clear.** They are public by your spec, so anyone learns the input and output widths.
- **Gate count g: hidden, but bounded.** g is inside C, and the proof has the same size and cost for every g. The observer learns that g ≤ 128 and the circuit's shape (the 16-input, 8-output, 128-slot family). Proof size and proving time show nothing about the real g; I measured the same numbers for 16, 64 and 128 gates.
- **Size limit.** The circuit is fixed at 16 inputs, 128 gates and 8 outputs. Any netlist larger than that cannot be proved, and every netlist costs the same whatever its size.
- **Each (x, y) pair submitted.** x and y are public, so every submission reveals the circuit's output at that input. Over many submissions an observer learns the function at those points, and can compare that with other chips that share the same nIn and nOut. The proof does not hide the function at the points that are asked about.
- **Who and when.** Caller address, nonce, chain and contract are public; a submission links a caller to a commitment and inputs.
- **Not established here:** I did not prove that the UltraHonk proof is zero-knowledge in practice. bb's `evm` target is documented as ZK; I relied on that and did not test it.
- **Reuse of salt or netlist.** If the same netlist and salt are reused in another commitment, that link is visible.

## Software and licence

- Shroud (martinvibes/Shroud, MIT, Copyright (c) 2026 martinvibes). `circuits/shroud/src/tap02.nr` and `poseidon2.nr` are unmodified; `LICENSE` and `NOTICE.md` are kept in `circuits/shroud/`.
- Build and test logs: `run.log` (per-case values), `forge.log` (contract test output and gas), `sizes.log` (contract sizes).

## Reproduce

1. Install nargo 1.0.0 (`noirup -v 1.0.0`), bb 5.3.0 (`bbup -v 5.3.0`), Foundry.
2. From the repo root: `bash scripts/run.sh`. It writes netlists, commitments, witnesses and proofs under `out/`; the salts are generated and not printed.
3. `cd tap-verifier && forge test -vv --fork-url https://rpc.xlayer.tech`.

The salts and netlists are random per run, so the commitment values differ between runs. The image identity here is the bb verification key (`out/vk/vk`), not a RISC Zero image ID.

## Round 2: lock, challenge flow, real chips, GateWars (green run 51830562999)

### Lock and challenge, round 2 (SUPERSEDED by round 3 below: challenges keyed by x)

- `register(commit, nIn, nOut)`: the caller becomes the owner; the block number is stored. A commitment can be registered once. nIn is limited to 1-16 and nOut to 1-8.
- `postInput(x)`: anyone can post a challenge input (x < 2^16, once per x). The block number is stored.
- `submit(...)` checks, in order: the commitment is registered; the caller is its owner; nIn and nOut match the registration; x was posted; the commitment was registered strictly before x was posted; the submission is within DEADLINE = 50 blocks of the posting; the nonce is unused; then the proof is verified against the 9 public inputs.
- Design note: the challenge is keyed by x, not by commitment. Anyone can post an x that a registered commitment then has to answer, and an x posted before a registration cannot be used by that commitment. Each x can be posted once, so the first poster of a given x "claims" it.

Tests (15, all passing on the fork):

| Test | Result |
|---|---|
| Unregistered commitment | rejected (`unregistered`) |
| Someone else's commitment | rejected (`not owner`) |
| Commitment registered after the input was posted | rejected (`registered after input`) |
| Late answer (past 50 blocks) | rejected (`late`) |
| Answer to a different input | rejected (`no challenge`) |
| Shape mismatch (nIn + 1) | rejected (`shape mismatch`) |
| Replay (same caller, same nonce) | rejected (`replay`) |
| Wrong output, wrong nonce, wrong chain, tampered proof | rejected by the verifier |
| Valid g16 proof sent to a second PrivateTap address (0x2A2) | rejected by the verifier |
| Honest accept, g16 / g64 / g128 | accepted |

- For wrong statements, the verifier reverts with `SumcheckFailed()` rather than returning `false`. The four tests that check these cases therefore match any revert, not the message `bad proof`.
- The accept path now includes register and post. Its gas is about 2.67 M including the transaction overhead (forge test gas). The `submit` gasleft delta is 2,519,723 to 2,519,915, which excludes intrinsic gas.

### Real X Layer chips (tools/fetch_chips.py, tools/run_chips.py)

- Source: 200-circuit sample from `spikes/sealed-proof/product-scope/chain200.json`. 120 were eligible (combinational: no LATCH or REF; 1-16 inputs; 1-8 outputs; 1-128 gates). 10 were picked with `random.Random(20261226)`.
- Read with `eth_call` only from https://rpc.xlayer.tech: `circuitInfo`, `netlist` and `eval(uint256,bytes)`. The three inputs per chip were chosen at random by the same seeded generator.
- For each chip: a Python simulation of the netlist must equal the processor's `eval()` output on all three inputs; the circuit must accept the processor's output; a flipped output must be rejected; and the proof must verify.

| Processor | id | nIn | nOut | gates | processor outputs (3 inputs) | matches |
|---|---|---|---|---|---|---|
| 0x87bf...f9a6 | 4193 | 4 | 4 | 20 | 10, 3, 5 | yes |
| 0x87bf...f9a6 | 1155 | 10 | 5 | 60 | 20, 5, 16 | yes |
| 0x75e0...e6e3 | 1 | 3 | 2 | 9 | 3, 2, 3 | yes |
| 0x87bf...f9a6 | 1124 | 2 | 1 | 5 | 1, 1, 1 | yes |
| 0x6091...05d6 | 58 | 2 | 1 | 3 | 1, 1, 1 | yes |
| 0x87bf...f9a6 | 326 | 8 | 8 | 88 | 159, 92, 68 | yes |
| 0xb78f...5a00 | 7 | 8 | 4 | 51 | 13, 14, 14 | yes |
| 0xca6f...7340 | 1 | 3 | 2 | 9 | 1, 1, 2 | yes |
| 0x69f6...62ca | 1147 | 2 | 1 | 20 | 1, 1, 1 | yes |
| 0x4783...b7d386 | 5 | 4 | 7 | 93 | 7, 102, 127 | yes |

- All 30 input checks match, and all 30 flipped outputs are rejected. The 30 proofs verify.
- Limit: three inputs per chip, not exhaustive. A match on three inputs shows the circuit computes what the processor computes on those inputs; it is not a full equivalence check.

### Repeat proving (10 chips × 10 proofs of the first input)

- 100 proofs, each verified: min 0.311 s, median 0.315 s, max 0.409 s (the max is a single outlier; the next-largest is 0.322 s).
- Per-chip medians are all between 0.312 s and 0.318 s. Proof size is 8,000 bytes for every chip. The circuit is the same for all chips, so the times do not depend on the chip.

### GateWars (read-only; nothing changed or sent)

Source: `/root/ryu/gatewars` (README.md, contracts/Arena.sol, contracts/CircuitRegistry.sol).

- **Today's strategy shape:** a 6-input, 1-output combinational circuit. The inputs are the last three moves of each player (bit0 = own move t-1, bit3 = opponent move t-1). Output 1 means cooperate. Records are NAND only (LATCH and REF rejected). At most 88 gates. The history starts all-cooperate.
- **How it runs:** `CircuitRegistry.submitCircuit` evaluates the circuit on all 64 inputs and stores the result as a `uint64` table. Matches (20 rounds) read that table. `CircuitSubmitted` emits the table, and `MatchPlayed` emits both players' moves.
- **Would it fit this circuit?** Yes. 6 inputs ≤ 16, 1 output ≤ 8, 88 gates ≤ 128.
- **Could one proof cover a whole match without revealing each move?** It can be built, but it would not hide much:
  - The strategy's whole function is already public as the 64-bit table, emitted at submission. Any observer can compute every move from it, so hiding the gate netlist does not hide the strategy.
  - Each move is already public in `MatchPlayed`.
  - A match proof would need 40 evaluations plus the history update, which means a much larger circuit. I did not build or time it. My estimate, unmeasured: a prove time several times the 0.3 s single-evaluation figure, and a proof of about the same size, because UltraHonk proofs grow slowly with circuit size.
  - To hide moves, the game's design would have to change (for example, moves committed and revealed at settlement, with only the score public). That is a product change, not a circuit change.
- **Gas and cost on BSC (estimate):**
  - Verify: about 2.67 M gas, the same EVM work as on X Layer. Not run on BSC; BSC's EVM version support for this verifier (Cancun opcodes) is unchecked.
  - BSC gas price (eth_gasPrice, read-only): 0.05 gwei.
  - BNB/USD (Chainlink `0x0567F...`, read-only): $465.60.
  - Cost: 2.67 M × 0.05 gwei = 0.0001335 BNB ≈ $0.062 per verification, plus the game's own gas.

## Round 3: keyed registration, ask/answer, challenge ids (green run 51832266902; deadline, ids and controls SUPERSEDED by round 4)

The round-2 design keyed challenges by x. Anyone could post all 65,536 inputs and block them for everyone. That is fixed:

- **Registration** is keyed by (owner, commit): `register(commit, nIn, nOut, allowedAsker)`. Nobody can take a commitment someone else registered. `allowedAsker = 0` means anyone may ask.
- **Ask:** `ask(owner, commit, x)` in a block after the registration, from an allowed caller, with x < 2^nIn. It returns a new challenge id. Each ask has its own storage slot, so no ask affects another. The asker, x, the commitment, the owner and the block are stored.
- **Answer:** `submit(id, y, proof)`. Only the owner can answer, once per id, within 50 blocks of the ask. Owner, commitment, nIn, nOut and x come from storage. The challenge id is the proof's nonce (the last public input); the old nonce mapping is removed.

Tests (20, all passing on the fork). Kept from round 2: the honest accepts for 16/64/128 gates, unregistered, someone else's answer, wrong output, wrong chain, tampered proof, valid proof on a second address. Replaced or added:

| Test | Result |
|---|---|
| Same x asked twice (one circuit) | both ids are created; the first is answered |
| Same x across two circuits | both asks succeed; the first is answered |
| Asking every input of a 4-input circuit, then asking again | the earlier answer still works; the later ask gets a new id |
| Squatting: BOB registers ALICE's commitment first | ALICE's registration still succeeds; BOB cannot answer ALICE's challenge (`not owner`) |
| Disallowed asker | rejected (`asker not allowed`); the allowed asker succeeds |
| x too large (x = 2^nIn) | rejected (`x too large`) |
| Second answer to the same id | rejected (`answered`) |
| Late answer (51 blocks after the ask) | rejected (`late`) |
| Proof for another id (nonce 1 proof sent for id 2) | rejected by the verifier |
| Answer to a different input (challenge x^1, proof for x) | rejected by the verifier |
| Ask in the same block as the registration | rejected (`too early`) |

- Wrong statements still revert in the verifier (`SumcheckFailed`), so those tests match any revert.
- The ids of the honest accepts are 1, because the fixture proofs use nonce 1; the tests assert this.

### Gas (forge test, gasleft deltas; excludes the 21,000 intrinsic and calldata)

| Call | Gas |
|---|---|
| `register` | 53,246 |
| `ask` | 139,709 (g16); 139,721 (g128) |
| `submit`, 8,000-byte proof | 2,502,752 (g128), 2,502,800 (g16), 2,502,740 (g64) |

- Rough transaction totals: register about 75,000 gas; ask about 161,000 gas; submit about 2.66 M (proof calldata about 122,000 on top of the delta, plus 21,000 intrinsic).
- Test-level gas, which includes setup, is in forge's output but is not a per-call figure.

### Other round-3 changes

- `tools/__pycache__` is removed from git, and `__pycache__/` is in `.gitignore`.
- Repeat proving on the new runner (round 3 run): 100 proofs, min 0.365 s, median 0.369 s, max 0.501 s. Round 2 gave 0.311 / 0.315 / 0.409 s. The gap is run-to-run runner variance; the circuit did not change.
- Griefing is limited to gas: anyone can ask, and the asker pays for each ask. An ask cannot block other asks, and it cannot make a commitment unanswerable.

## Round 4: fixes after the AI security review (green run 51841264857)

`audit/AUDIT.md` holds the review and the status of each finding. It is an AI review, not a professional audit.

### What changed

- **Answer window.** `register(commit, nIn, nOut, allowedAsker, window)`: the owner sets the window in seconds, from 10 minutes to 7 days. `ask` copies the deadline into the question, as a timestamp. The last second still counts.
- **Owner controls.** `setAllowedAsker(commit, asker)` changes who may ask. `close(commit)` stops new asks for good; the same owner cannot register that commitment again. Both affect new asks only, and open questions stay answerable.
- **Reading the answer.** `answer(id)` returns `(answered, y)`. It returns `(false, 0)` for an unanswered or unknown id, so check `answered` first.
- **Question ids.** `keccak256(chain id, contract, owner, commit, x, asker, asker's own counter)`, shifted right by 8 to 248 bits so that it is always below the field modulus. Asks from different askers can swap places without voiding a proof. One asker's own questions still depend on their order.
- **Pinned build.** nargo, bb and forge are downloaded by version and checked against the publishers' SHA-256 values. forge-std and the GitHub actions are pinned by commit. See `scripts/tool-versions.sh`.
- **Verifier hash.** `tap-verifier/VERIFIER.sha256` records the generated contract and the verification key. `scripts/run.sh` fails if they differ. The circuit logic did not change, so the hashes equal those of the reviewed version.

### Know before use

- **`y` becomes public even if the answer fails.** `y` is plain calldata of `submit`. Once the transaction is sent anyone can read it, even if it is late or reverts and no answer is recorded. Check the deadline and simulate the call first.
- **Registering proves nothing.** A commitment can be unanswerable, have the wrong shape, or be copied from another owner. Only an answered question shows that the owner knows a netlist behind it.
- **Answering costs far more than asking,** about 2.66 M against 0.14 M gas. An owner under spam can restrict or close the registration, or leave questions unanswered; the contract has no penalty for that.
- **Linked libraries.** The verifier links `RelationsLib` and `ZKTranscriptLib`. The recorded hash covers their source, not their deployed addresses. Check those when deploying.
- **Secrets on disk.** The tools leave salts and netlists in plain text in `circuits/*/Prover_*.toml` and witnesses in `circuits/target/`. Git ignores them and CI does not upload them. Delete them if you ever use a circuit that matters.

### Tests and gas

- 29 project tests and 25 audit tests pass. Mutation results are in `audit/AUDIT.md`.
- Wrong statements are now matched to the verifier's own `SumcheckFailed()` error instead of any revert.
- Gas (gasleft deltas, first call, excludes the 21,000 intrinsic and calldata): `register` 54,056; `ask` 119,882 (g16); `submit` 2,501,283 (g16), 2,501,247 (g64), 2,501,209 (g128).
- Contract sizes: `PrivateTap` 5,086 bytes, `HonkVerifier` 18,304, `RelationsLib` 7,972, `ZKTranscriptLib` 6,151 (runtime).

## Not done

- No mainnet or testnet transaction, no deployment.
- Only one run per size and one run of the chip set, apart from the 100 repeat proofs.
- The 10 real chips were checked on 3 inputs each, not exhaustively.
- No match-level proof for GateWars was built.
- BSC verification was not run; the BSC figure is an estimate.
- No professional audit. The AI review covered the two Shroud files used here, not the rest of Shroud.
