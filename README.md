# Forgeout

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

A compiler/optimizer/equivalence-checker for [TapeOut](https://tapeout.net) circuits on X Layer.
Built for the X Layer TapeOut Accelerate hackathon (Oct 16 - Dec 7 2026).

**[Watch the 2-minute demo](https://github.com/davieslennox0/tapeout-forge/releases/download/demo-video-v4/forgeout-demo-v4.mp4)** - real site, a real optimizer run, real onchain calldata; how it was made: [`docs/video2/`](docs/video2/).

## What it does

Given a boolean spec, an existing TapeOut netlist, or a FabX task reference, Forge returns a
smaller or shallower NAND/LATCH circuit that is checked equivalent to the input (exhaustively up to 20 inputs; the
result is provably minimal only up to 3 inputs and heuristic above that), with an independently re-checked
equivalence result, and can register the result on-chain (ForgeRegistry) or build a (dry-run)
tape-out submission. It is infrastructure for other TapeOut builders, not a consumer app.

Terminology: in this repository "tape-out" means creating a circuit on the TapeOut protocol on X Layer (an on-chain
NFT), not silicon. Silicon is mentioned only in the Silicon export section, with its required wording.

## Quick start

Prerequisites: Node 22, pnpm 9, `iverilog` (the silicon package's tests need it), Python 3, and
[Foundry](https://getfoundry.sh) for the contract tests and the scripts. Optional: `yosys-abc` (the CLI uses it when present).

```
pnpm install
pnpm test                                   # vitest across packages (63 tests; some read X Layer, read-only; the fuzz test is CPU-heavy)
cd contracts && forge install foundry-rs/forge-std && forge test --fork-url https://rpc.xlayer.tech   # read-only fork, no key
# run the CLI from the repo root (the package's bin is a TypeScript file, so use tsx):
printf '(a&b)|(a&c)|(b&c)\n' > maj.expr
pnpm exec tsx packages/cli/src/index.ts optimize maj.expr --format expr --objective area
pnpm exec tsx packages/cli/src/index.ts replay           # prints the committed FabX replay table
python3 packages/core/scripts/verify_independent.py      # offline independent re-check of the 22 results
pnpm --filter @forgeout/web build                        # static web app in apps/web/dist
```

The CLI is named `forge` in the usage text; it is unrelated to Foundry's `forge` binary.

## Scripts that spend real funds

`scripts/tapeout.sh`, `register.sh`, `deploy-registry.sh` and `go-live.sh` can broadcast real transactions on X Layer (chain 196)
with real OKB. They are **dry-run by default**, sign only through a Foundry keystore account (`KEYSTORE_ACCOUNT` or `KEY_FILE`; a raw
`--private-key` is never accepted) and need `--broadcast` plus a typed confirmation. Know the limits before using them:

- **Confirmations.** `--broadcast` always asks for typed confirmations (chain id, contract, total cost). They are skipped only by `go-live.sh --unattended`, which sets `AUTO_CONFIRM` and an internal flag together; a hand-exported `AUTO_CONFIRM=1` is refused by `tapeout.sh`, `register.sh` and `deploy-registry.sh`.
- **Spend cap.** Before anything is sent, `tapeout.sh` checks the circuit's fees plus a worst-case gas reserve (mint, tape-out and register, 1.5x the live gas price) against the budget; `go-live.sh` passes it what is left of `--max-okb`, so a run stops before the step that would overshoot (tested end to end on a fork). `deploy-registry.sh` has its own cap (default 0.01 OKB). The reserve uses bounds taken from measured gas, not an on-chain guarantee, so still fund the wallet with only what you are willing to spend.
- `scripts/deploy-web.sh` and `scripts/finalize-release.sh` are operator-only: they edit the Caddy config of the host they run on and wipe a web root. Do not run them on a machine you do not operate.
- `scripts/test-go-live.sh` broadcasts to a local Anvil fork only and refuses to run against anything else.
- The runbooks in `docs/GO-LIVE.md` and `docs/USER-STEPS.md` were written for the project owner's own wallet; substitute your own keystore account name.

## Users, and how to reach them

Circuit builders and FabX Proof-of-Design miners on X Layer (to be reached via the FabX/TapeOut
Discord and the task-bank community; no outreach is claimed yet, where "my circuit beats the reference" is a concrete,
checkable claim this tool produces); contracts that depend on a circuit and want a checkable
equivalence proof before trusting it with funds; processor creators as ecosystem partners (a
shared registry of best-known circuits is more tape-out volume for them). **Why they might pay and
keep using it (hypothesis, UNVALIDATED)**: verification and headroom are the product, not raw gas savings (X Layer gas is
cheap) - a wrong "my circuit is equivalent" claim costs real money once funds depend on it, and
FabX's winner-take-the-bonus scoring means a beaten incumbent has to find out fast, not guess.

## Status (honest, as of 2026-10-26 - see BUILD.md for the full history)

- **Core engine** (packages/core): netlist parse/serialize, exhaustive + SAT equivalence
  checking, exact synthesis (proven minimal, nIn<=3), ABC-assisted optimization, cost/FabX C+q
  reporting. 63 vitest tests (core 43, chain 8, silicon 9, cli 3) and 8 Foundry tests (run against an X Layer fork) pass as of 2026-10-26; a fuzz test caught a real `optimize()` bug on 2026-10-18 (docs/NEW.md).
- **Real FabX replay** (docs/FABX-REPLAY.md): across the 46/100 FabX tasks that have a complete,
  verifiable spec (the other 54 are sampled-only - fitting them would be overfitting, so they
  are excluded, not guessed at): **beat 22, tie 11, lose 13**. Every beat independently
  re-verified by a second, from-scratch, fully offline tool with zero shared code and zero
  network calls - run it yourself:
  ```
  python3 packages/core/scripts/verify_independent.py
  ```
  reads only the committed snapshot at `packages/core/scripts/tasks.json` (real vectors + our
  already-built netlist hex, captured once from api.fabx.tech - see that file's own header).
  Prints one line per task and exits non-zero on any mismatch. Last run: 22/22 tasks,
  25,856 output-bit comparisons, **0 mismatches**.
- **LATCH semantics: RESOLVED, not a gap anymore.** Forward feedback (a gate reading a later
  latch) is real and allowed, confirmed three ways: Nandout's vendored `NetlistVM.sol` source,
  the real deployed contract's selectors/bytecode (`step(uint256,bytes,bytes)`), and a live
  on-chain test against circuit id=49 over 3 ticks. `netlist.ts`/`simulate.ts` updated
  accordingly (docs/NEW.md).
- **ForgeRegistry** (contracts/): an ownerless on-chain registry, ABI-verified against the real
  deployed processor on a fork, with real measured gas for n=3..6 (docs/GAS-VERIFY.md).
- **Tape-out dry run** (docs/TAPEOUT-DRYRUN.md): real calldata + real fees for all 22 real beats.
  The apparent mint-gating restriction found during the dry run turned out NOT to be a real
  barrier: it was an artifact of the specific test address's own on-chain code (an EIP-7702
  delegation designator failing an ERC1155 receiver check), not a Genesis-NFT/allowlist gate -
  4/4 plain-EOA addresses tested mint successfully (docs/NEW.md).
- **Real on-chain tape-outs (2026-10-26):** the canonical ForgeRegistry (v2) is on X Layer at
  `0xD304F09ba30c41196a6a3C66EBb117184306A06F`. Five showcase circuits (ids 6 to 10) are taped out on the OrderGuard
  processor and registered there with real depths (an earlier registry, v1 `0xAFDd108b0efCC1FF4d1e1d32579F80501774912d`, is superseded: its entries were registered at depth 0): GC-012, GC-037, GC-050, GC-014, GC-046 (docs/TAPEOUTS.md). Four additional test
  registrations (ids 11 to 14: GC-007, GC-016, GC-013, GC-022, from a separate test wallet) exist in v1 only. Four are
  verified on-chain via processor.eval; GC-046 (8 inputs) is attestation-only, not verified on-chain
  via processor.eval. GC-039 was priced and fork-tested but not taped out. These circuits are on
  OrderGuard, not a FabX PoD processor: no PoD or reward claim is made.
- **Known gaps, still genuinely open**: no proven-exact synthesis above 3 inputs (13/46 real
  tasks still lose outright); FabX's hidden reward variables (F, K_task, n, m) remain publicly
  undefined, so no real $FAB payout can be predicted - this tool only ever reports C and q.

## Revenue (UNVALIDATED - see BUILD.md section 5)

No pricing or paying users yet. Because FabX's vectors and circuits are public and only the
single lowest-cost design wins (winner-take-the-bonus, not proportional), a one-off optimization
has little standalone pricing power. Candidate value: batch coverage/speed across all tasks,
monitoring for new tasks or beaten incumbents, registry listings, a paid API/CI tier for large
circuits, and a watchtower/challenge service if FabX's challenge mechanism turns out to be
rewarded (currently unknown). Needs at least one real builder conversation before the demo.

## Demo video

[forgeout-demo-v4.mp4](https://github.com/davieslennox0/tapeout-forge/releases/download/demo-video-v4/forgeout-demo-v4.mp4) (2:07): why gates cost money, the three steps (optimize, prove, record it on X Layer), real benchmark numbers (circuit #9, circuit #3968), a real terminal run, and the silicon path. One continuous voice track; one continuous real screen/terminal recording per segment, retimed to the voice, not scripted animation. Narration is synthetic (Kokoro). How it was made, and the one disclosed deviation from the shot list: [`docs/video2/`](docs/video2/).

Earlier cuts, superseded by v4: [demo-video-v3](https://github.com/davieslennox0/tapeout-forge/releases/tag/demo-video-v3) (real footage, fixed scene timing) and [demo-video](https://github.com/davieslennox0/tapeout-forge/releases/tag/demo-video) (the original, animated/drawn scenes) - see [`docs/video/`](docs/video/) for how that one was made.

## Try it

**Web app** (apps/web): a static site, the whole TS engine running in your browser - nothing is
sent anywhere. Paste a truth table, boolean expression, or netlist hex and get the optimized
circuit, cost report, and a downloadable netlist hex; browse the 22 real verified-beat circuits
with their real netlist hex and ready-to-copy tape-out calldata; check the registry (ForgeRegistry is live on X Layer at
`0xD304F09ba30c41196a6a3C66EBb117184306A06F` (v2, canonical); the five showcase circuits are registered there: GC-012, GC-037, GC-050, GC-014, GC-046; v1 is superseded, see docs/TAPEOUTS.md).
Build it yourself: `pnpm --filter @forgeout/web build` (output in `apps/web/dist`). **The
browser build does not include ABC** (`yosys-abc` is a native binary; it can't run in a
browser) - `optimize()` falls back to its own Shannon-decomposition/exact-synthesis path there,
exactly as it does anywhere ABC happens to be missing from `PATH`. The CLI is the only place ABC
actually runs.

**CLI** (packages/cli, `forge`):
```
forge optimize <file> --format hex|csv|expr|netlist [--nin N] [--nout N] --objective area|depth|balanced [--cref N] [--count-buffers] [--out path]
forge verify-onchain --processor <addr> --id <n> --inputs <hex> [--netlist-hex <file> --nin N --nout N]
forge replay                                     (prints the committed table from docs/FABX-REPLAY.md; it does not re-run the optimizer)
forge calldata <file-or-hex> --nin N --nout M      (dry-run only - never sends a transaction)
```
Examples:
```
forge optimize circuit.expr --format expr --objective area --cref 1728
forge verify-onchain --processor 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 --id 65 --inputs 0x07
forge replay
forge calldata netlist.hex --nin 4 --nout 1
```
Exit codes: 0 on success; 1 on any error or a verification/equivalence failure.
`verify-onchain` and `calldata` are both read-only/dry-run - nothing here ever sends a real
transaction (BUILD.md section 0, rule 4).

## Onchain frontend (DeWEB mirror, live on X Layer)

Optional for the hackathon (BUILD.md section 2), but actually published, on mainnet, as of
2026-11-18: **https://6-2-272.tapekit.org/** (`tape://6.2.272.tape`), an onchain mirror of
forgeout.xyz served entirely from TapeKit's `SiteRegistry` contract - no VPS, no server, nothing
but chain reads once the Service Worker gateway installs.

- **Container**: `0x43Eb520b45AAEDc24ED4cA3Ab29a6b384CF56956` - the ERC-6551 account of GC-012
  (circuit id 6 on the OrderGuard processor, processor number 272 in TapeOut's factory), opened by
  `tools/deweb-publish/deweb-publish.sh` for 0.08 OKB.
- **Files**: `index.html` and the JS bundle (6 chunks, SPA fallback set to `index.html`), both
  verified byte-for-byte against `SiteRegistry.fileInfo` (SHA-256, size and MIME all match the
  local build exactly) immediately after publishing.
- **Name**: `6.2.272.tape` bound via `DomainBinding.bind` for 120 months (the maximum; the fee
  happened to read 0 OKB live at publish time).
- **Contracts** (X Layer, chain 196; same addresses TapeKit uses on Base too): processor factory
  `0x1f09DAeFA827f02CBb40967cc91b259763760761`, container opener
  `0x536adD8F30f03b69f6fbF29d425A816A0dC50106`, SiteRegistry
  `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`, DomainBinding
  `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`.
- **Real cost**: 0.0807 OKB total (0.08 OKB open fee + gas for every file/fallback/bind call).
- **To republish** after a code change: `pnpm --filter @forgeout/web build` with
  `VITE_BASE=./ REVEAL_NETLISTS=true VITE_DEWEB_CONTAINER=0x43Eb520b45AAEDc24ED4cA3Ab29a6b384CF56956`
  set, then `tools/deweb-publish/deweb-publish.sh apps/web/dist --container 0x43Eb520b45AAEDc24ED4cA3Ab29a6b384CF56956 --from <your address> --broadcast`
  (it skips unchanged files by SHA-256, so a small change only republishes what moved).
- **Research**: docs/DEWEB-RESEARCH.md. **Publisher**: tools/deweb-publish/ (generic, not
  Forgeout-specific - built because no open-source DeWEB publishing CLI exists yet, per TapeKit's
  own README).
- **Known gap**: a one-shot headless Chromium render couldn't get past the gateway's bootstrap
  page (it installs a Service Worker, then reloads - a one-shot `--dump-dom` can't follow that).
  Byte-for-byte on-chain verification (above) is a stronger guarantee than a screenshot would be
  anyway, since the Service Worker would only ever re-derive the same bytes from the same chain
  state - but a real browser visit is the one check this README can't do for you.

## Silicon export (BUILD.md Phase 4, stretch)

`forge export-silicon <task|netlist-hex>` turns a flat combinational TAP-02 netlist into real
structural Verilog, wrapped in the Tiny Tapeout `ttsky` top-module shape, written to a local
repo directory. It never pushes, submits, or pays for anything itself - see docs/SILICON.md for
exactly what is and is not claimed (including why LATCH export is refused, a real spec conflict
found while building this, not a missing feature).

One real circuit has been taken all the way through the actual CI pipeline: task 12 (GC-012,
the headline q=4.0 FabX beat), pushed to github.com/davieslennox0/maj3-silicon-spike (a repo
this account owns) and run for real on GitHub Actions - synthesis and DRC both passed (15/15
Tiny Tapeout precheck checks), producing a real 34-cell GDS
(run: https://github.com/davieslennox0/maj3-silicon-spike/actions/runs/40386501894). This is in
addition to the earlier feasibility spike (the 6-NAND MAJ3).

**Tapeout-ready export. We have not ordered fabrication. Ordering is a separate paid step that
the circuit owner completes on Tiny Tapeout. We do not claim a physical chip exists.** See
docs/SILICON.md and docs/LIMITS.md.

## Docs

BUILD.md (single source of truth, full phase history) - docs/FABX-REPLAY.md - docs/BEAT-ANALYSIS.md
- docs/BEAT-VERIFY.md - docs/CONVENTION-CHECK.md - docs/GAS-VERIFY.md - docs/TAPEOUT-DRYRUN.md
- docs/BENCH.md - docs/VECTOR-SPEC-CHECK.md - docs/DEWEB-RESEARCH.md - docs/SUBMISSION.md -
docs/DEMO.md - docs/USER-STEPS.md - docs/NEW.md - docs/REUSED.md - docs/LIMITS.md

## License

Apache License 2.0 (includes an explicit patent grant). See LICENSE and NOTICE. © 2026 Syketex Technologies.
