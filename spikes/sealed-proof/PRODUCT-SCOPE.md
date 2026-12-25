# Product scope: sealed proofs for X Layer circuits (research only)

Read-only research. No guest change, no deployment, no transaction, no spend.

## 1. Sample

- Source of the list: TapeScope index (third-party), snapshot at block 77,861,937. 12,298 circuits in the index.
- Sampling: uniform random, 200 circuits, `random.seed(20261225)`, `random.sample` over the sorted keys (processor:id). Keys in `sample_keys.json`.
- Every sampled circuit was re-read from X Layer (chain 196, RPC https://rpc.xlayer.tech) with `circuitInfo` and `netlist`. Chain values matched the index for nIn, nOut and gate count in 200/200. Every gate stream parsed to its exact end.
- Sample covers 40 processors.
- Sampling error: the 95% margin on the 28.5% supported figure is about +/-6 percentage points.
- The index itself was not checked for completeness; the sample is only as good as the index.

## 2. What the sample contains

- LATCH: 55 circuits (27.5%). nState > 0 in 59.
- REF: 4 circuits (all four also have LATCH or zero inputs).
- Constants (signal 0 or 1 used as a gate input): 18 circuits.
- nOut > 1: 122 circuits.
- nIn > 20: 5 circuits (inputs 30, 40, 88, 888).
- nIn = 0: 4 circuits.
- Gates: min 1, median 23, max 5000.

## 3. Coverage

"Supported now" means what the current spike prover accepts. The check is `check_shape` and `miter.rs` in `spikes/sealed-proof/common`: single output (the last signal), NAND gates only, no LATCH, no REF, no constants, 1 to 20 inputs.

| Scenario | Circuits | % |
|---|---|---|
| Supported now | 57 | 28.5% |
| + multiple outputs | 128 | 64.0% |
| + multiple outputs + constants | 136 | 68.0% |
| + ... + REF expansion | 136 | 68.0% |
| + ... + more than 20 inputs + no-input circuits | 141 | 70.5% |
| + LATCH (all features) | 200 | 100.0% |

One-at-a-time, the same features alone: multiple outputs 64.0%, constants 29.5%, REF 28.5%, more than 20 inputs 28.5%, LATCH 36.0%.

Notes:
- REF expansion alone adds nothing in this sample: the 4 REF circuits are also blocked by LATCH or having zero inputs. Their REF targets were followed on chain.
- LATCH is the largest single blocker after multiple outputs: 55 of the 200 use it. Supporting it needs a sequential proof (unrolling or an invariant), which is not implemented.
- Blocker combinations (count): multiple outputs only 71; none 57; LATCH and multiple outputs 30; LATCH only 15; constants, LATCH and multiple outputs 10; constants and multiple outputs 6; multiple outputs and more than 20 inputs 5; LATCH, REF and zero inputs 4; constants only 2.

## 4. Forgeout optimizer on the 57 supported circuits

Script: `optimize_supported.ts`. For each circuit: `dedupe(nl)` and `optimize(nIn, truthTable, "area")` from `packages/core`. The optimizer output is checked against the original truth table. Raw output: `optimizer.txt`.

- Smaller: 43 of 57.
- Same: 14.
- Larger: 0.
- Failed: 0.
- Total gates: 5,987 before, 206 after the best of the two (96.6%). This total is dominated by one 5,000-gate circuit that reduces to 1 gate.

These 43 are already smaller than their on-chain netlists, so they don't need a bounty for size.

## 5. RISC Zero Groth16 verifier on X Layer

Not confirmed. I found no verifier deployed on X Layer.
- `deployment.toml` in risc0/risc0-ethereum (contracts/deployment.toml, copy in `risc0-deployment.toml`) lists 15 chains. Chain 196 is not one of them.
- The router `0x8EaB2D97Dfce405A1692a21b3ff3A172d593D319` and the Groth16 verifier `0x54aCE3ED46529B4d4F3770C8Bad5dDC48717B9bF` both have no code on X Layer (`eth_getCode` returns `0x`). The same check on public Ethereum RPC returned code for the router, so the method works.
- This does not rule out a verifier at another address, or a deployment not listed in risc0-ethereum. Kailua's docs say you may need to deploy your own verifier when no official one exists for a chain.

## Caveats

- Sample of 200, read at one time. Circuits can change on chain only if their processor changes, but the sample is a snapshot.
- Supported = what the spike prover accepts today. That is not a claim about bounty value.
- Optimizer size numbers are gate counts only. They are not proof sizes or proving times.
