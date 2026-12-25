# private-run: prove a hidden TAP-02 circuit behind a commitment (test circuits only)

Test circuits only. No mainnet or testnet transaction, no deployment, no publish. The contract ran only in a local EVM forked from X Layer (chain 196) with `forge test --fork-url https://rpc.xlayer.tech`; that fork reads state and sends nothing.

Green run: GitHub Actions run 51827769305 (`private-run spike`, branch `spike/private-run`). Artifact `private-run-out` (summary.json, run.log, forge.log, sizes.log, per-size timing files).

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
- Contract sizes (forge `--sizes`): `HonkVerifier` 18,304 bytes runtime (under the 24,576 limit), `PrivateTap` 1,407 bytes runtime.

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

Not tested: binding to the contract address. It is implemented (public input 6) but no test deploys to a second address and checks rejection.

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

## Not done

- No mainnet or testnet transaction, no deployment.
- Only one run, no variance measurement.
- No end-to-end test with a real TapeOut chip netlist. The test netlists are random NAND circuits (test circuits only).
- No review of the Shroud code beyond the parts used here.
