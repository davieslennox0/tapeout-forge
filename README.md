# Forgeout

**Make TapeOut circuits smaller, and prove they still compute exactly the same thing.**
Forgeout optimizes NAND/LATCH circuits on X Layer, proves the result equivalent, records it onchain, and can export it as a tapeout-ready Sky130 chip layout. Built for X Layer TapeOut Accelerate.

**[Live app](https://forgeout.xyz) · [Demo video](https://github.com/davieslennox0/tapeout-forge/releases/download/demo-video-v4/forgeout-demo-v4.mp4) · [Benchmarks](https://forgeout.xyz/benchmarks) · [Onchain mirror (DeWEB)](https://6-2-272.tapekit.org) · [Apache-2.0](LICENSE)**

*Terminology: "tape-out" means creating a circuit on the TapeOut protocol on X Layer (an onchain NFT), not silicon - silicon is mentioned only in [Silicon export](#silicon-export), with its required wording.*

## Results

- **Public circuit benchmark:** all 14 real logic circuits from the public 39-circuit X Layer set proven equivalent; 6 got smaller - ~1.04M gas/step saved in total; largest 5,996 → 5,584 gates. ([benchmarks/fourier39](benchmarks/fourier39))
- **Proofs in seconds:** two circuits (#3, #9) that SAT solvers couldn't finish in hours were proven equivalent by a structural certificate, checked by an independent verifier.
- **FabX replay:** of the 46 FabX tasks with a complete spec, Forgeout beats the reference on 22 (ties 11, loses 13) with `yosys-abc` installed; without it, 7 beat, 10 tie, 29 lose (reruns: docs/FABX-REPLAY-RERUN-*.md). e.g. GC-012 cost 496,000 → 28,672. Every beat independently re-verified by a separate, from-scratch, offline tool (22/22 tasks, 25,856 output-bit comparisons, 0 mismatches).
- **Live onchain:** ForgeRegistry on X Layer (`0xD304…A06F`), 5 showcase circuits taped out and registered (docs/TAPEOUTS.md).
- **Path to silicon:** GC-012 exported to a real 34-cell Sky130 GDS, passing 15/15 Tiny Tapeout precheck checks ([CI run](https://github.com/davieslennox0/maj3-silicon-spike/actions/runs/40386501894)). Not fabricated.
- **For the ecosystem:** the frontend is also served fully onchain via TapeOut DeWEB, published with `deweb-publish` - the first open-source DeWEB publisher ([tools/deweb-publish](tools/deweb-publish)).

## How it works

1. **Optimize** - paste a boolean spec, an existing TapeOut netlist, or a FabX task reference; get back a smaller/shallower NAND/LATCH circuit.
2. **Prove** - checked equivalent to the input: exhaustively up to 20 inputs, provably minimal up to 3, heuristic above that, with an independently re-checked equivalence result.
3. **Record** - ready-made calldata to register the result onchain (ForgeRegistry) or build a tape-out submission; optionally export it as a Sky130 chip layout.

## Quick start

Prerequisites: Node 22, pnpm 9, `iverilog` (the silicon package's tests need it), Python 3, and
[Foundry](https://getfoundry.sh) for the contract tests and the scripts. Optional: `yosys-abc` (the CLI uses it when present).

```
pnpm install
pnpm test                                   # vitest across packages (85 tests; some read X Layer, read-only; the fuzz test is CPU-heavy)
cd contracts && forge install foundry-rs/forge-std && forge test --fork-url https://rpc.xlayer.tech   # read-only fork, no key
# run the CLI from the repo root (the package's bin is a TypeScript file, so use tsx):
printf '(a&b)|(a&c)|(b&c)\n' > maj.expr
pnpm exec tsx packages/cli/src/index.ts optimize maj.expr --format expr --objective area
pnpm exec tsx packages/cli/src/index.ts replay           # prints the committed FabX replay table
python3 packages/core/scripts/verify_independent.py      # offline independent re-check of the 22 results
pnpm --filter @forgeout/web build                        # static web app in apps/web/dist - same engine, no server
```

`optimize` is single-output only: a multi-output netlist is refused with exit 1 before any output is
printed or written. `verify` handles several outputs. Above 3 inputs the result is not guaranteed
minimal, and 18 or more inputs print "this can take several minutes" to stderr first (near 20
inputs it can take many minutes).

The CLI is named `forgeout` (npm package `forgeout`); it is unrelated to Foundry's `forge` binary. The web
app's browser build has no native ABC binary, so `optimize()` falls back to its own
exact-synthesis path there - the same fallback used anywhere ABC happens to be missing from
`PATH`; the CLI is the only place ABC actually runs.

## Who it's for & business model

**Users:** circuit builders and FabX Proof-of-Design miners on X Layer (reachable via the
FabX/TapeOut Discord and the task-bank community - "my circuit beats the reference" is a
concrete, checkable claim this tool produces); contracts that depend on a circuit and want a
checkable equivalence proof before trusting it with funds; processor creators as ecosystem
partners (a shared registry of best-known circuits is more tape-out volume for them).

**Business model (hypothesis, UNVALIDATED):** verification and headroom are the product, not raw
gas savings (X Layer gas is cheap) - a wrong "my circuit is equivalent" claim costs real money
once funds depend on it, and FabX's winner-take-the-bonus scoring means a beaten incumbent has to
find out fast, not guess. Because FabX's vectors and circuits are public and only the single
lowest-cost design wins, a one-off optimization has little standalone pricing power - candidate
revenue is instead a paid API/CI tier for large circuits, monitoring for new tasks or beaten
incumbents, registry listings, and a watchtower/challenge service if FabX's challenge mechanism
turns out to be rewarded (currently unknown).

**Status, honestly:** no pricing and no paying users yet. Early signal so far: public interest
from the author of the 39-circuit benchmark dataset, plus inbound integration interest from
another Accelerate builder. Needs at least one real builder conversation before any of the above
is validated.

## Limits

- **The live web app and `forgeout optimize` handle single-output circuits only.** Each calls
  `optimize()` once against one truth table, and the CLI refuses a netlist with more than one
  output (exit 1, no output written). Multi-output circuits (like the FabX tasks and the fourier39
  benchmark) are optimized per output by `benchmarks/fourier39/run.ts`, which optimizes each output
  bit independently and re-verifies the combined result; the CLI does not do this.
- **No proven-exact synthesis above 3 inputs.** Above `nIn=3`, optimization is heuristic
  (ABC- or Shannon-decomposition-based), not provably minimal; 13 of the 46 FabX tasks still lose
  outright with `yosys-abc` installed (29 without it).
- **FabX's reward math is opaque.** Its hidden reward variables (F, K_task, n, m) remain publicly
  undefined, so no real $FAB payout can be predicted - this tool only ever reports C (cost) and q
  (improvement ratio).
- **ForgeRegistry is self-reported and immutable.** `gates`/`depth`/`nIn`/`nOut` come from the
  caller and are never checked against the processor; "verified" only means the caller's expected
  outputs match the chosen processor's `eval()`. Trust only entries where `processor ==
  OrderGuard` and a submitter you trust - see docs/LIMITS.md for the full list of registry quirks.
- **Silicon export is tapeout-ready, not taped out.** We have not ordered fabrication; that is a
  separate paid step the circuit owner completes on Tiny Tapeout. We do not claim a physical chip
  exists.

## CLI

`packages/cli` (`forgeout`; unrelated to Foundry's `forge` binary):

```
forgeout optimize <file> --format hex|csv|expr|netlist [--nin N] [--nout N] --objective area|depth|balanced [--cref N] [--count-buffers] [--out path]
forgeout verify --original <file> --optimized <file> [--nin N --nout M]   (proves two netlists compute the same function; see below)
forgeout verify-onchain --processor <addr> --id <n> --inputs <hex> [--netlist-hex <file> --nin N --nout N]
forgeout replay                                     (prints the committed table from docs/FABX-REPLAY.md; it does not re-run the optimizer)
forgeout calldata <file-or-hex> --nin N --nout M      (dry-run only - never sends a transaction)
```

Examples:
```
forgeout optimize circuit.expr --format expr --objective area --cref 1728
forgeout verify-onchain --processor 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 --id 65 --inputs 0x07
forgeout verify --original packages/cli/test/fixtures/small-4in.original.json --optimized packages/cli/test/fixtures/small-4in.optimized.json
forgeout replay
forgeout calldata netlist.hex --nin 4 --nout 1
```

Exit codes: 0 on success; 1 on any error or a verification/equivalence failure. `forgeout verify` uses 2 for bad or unsupported input (unreadable or malformed files, more than 20 inputs, LATCH/REF gates). `verify-onchain`
and `calldata` are both read-only/dry-run - nothing here ever sends a real transaction.

### `forgeout verify`

Proves that two netlists compute the same function for every input. It is the equivalence check
from `@forgeout/core` (`checkEquivalence`, exhaustive truth-table comparison), so it accepts an
optimized netlist that has a different structure from the original, such as one from
`forgeout optimize`.

Inputs (the same arguments for both files):
- JSON records of the shape used in `benchmarks/fourier39/netlists/*.json`:
  `{ "netlistHex": "0x...", "nIn": N, "nOut": M }`.
- The hex text that `forgeout optimize --out` writes. For these files, pass `--nin N --nout M`.

Output and exit codes:
- `PASS: the two netlists compute the same function for every input (method=exhaustive, ...)`, exit 0.
- `FAIL: outputs differ ... on input bits ...`, followed by both netlists' outputs on that input, exit 1.
  A netlist pair whose nIn or nOut differ is also a FAIL (exit 1).
- Exit 2: bad arguments, an unreadable or malformed file, or an unsupported netlist. Unsupported means
  more than 20 inputs, or any LATCH or REF gate. These are refused, never PASS.

Example, from a clone (the CLI is not published to npm):

```
git clone https://github.com/davieslennox0/tapeout-forge.git && cd tapeout-forge && pnpm install
node_modules/.bin/tsx packages/cli/src/index.ts optimize circuit.expr --format expr --objective depth --out orig.hex
node_modules/.bin/tsx packages/cli/src/index.ts optimize orig.hex --format netlist --nin 6 --nout 1 --objective area --out opt.hex
node_modules/.bin/tsx packages/cli/src/index.ts verify --original orig.hex --optimized opt.hex --nin 6 --nout 1
```

**What it checks:** for every input (exhaustively, up to 20 inputs), the optimized netlist gives the
same outputs as the original, for every output. This applies only to combinational NAND-only netlists.

**What it does not check:**
- Netlists with more than 20 inputs. These are refused with exit 2 rather than checked by SAT.
- Sequential netlists: LATCH and REF gates are refused with exit 2.
- Anything about the chip: silicon export, fabrication, or whether a physical circuit behaves the same.
- On-chain state. Nothing is read from a chain; the files are the netlists you pass in. Use
  `forgeout verify-onchain` for what a processor is running (read-only).

In CI, the `verify-netlists` job in `.github/workflows/ci.yml` runs this offline against the fixtures
in `packages/cli/test/fixtures` (valid pairs must PASS, tampered pairs must FAIL) and runs an
optimize-then-verify case, which must PASS. It uses no secrets and no RPC.

## DeWEB

Optional for the hackathon, but actually published, on mainnet, as of 2026-11-18:
**https://6-2-272.tapekit.org/** (`tape://6.2.272.tape`), an onchain mirror of forgeout.xyz
served entirely from TapeKit's `SiteRegistry` contract - no VPS, no server, nothing but chain
reads once the Service Worker gateway installs.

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

## Silicon export

`forgeout export-silicon <task|netlist-hex>` turns a flat combinational TAP-02 netlist into real
structural Verilog, wrapped in the Tiny Tapeout `ttsky` top-module shape (Sky130), written to a
local repo directory. It never pushes, submits, or pays for anything itself - see docs/SILICON.md
for exactly what is and is not claimed (including why LATCH export is refused, a real spec
conflict found while building this, not a missing feature).

One real circuit has been taken all the way through the actual CI pipeline: task 12 (GC-012, the
headline q=4.0 FabX beat), pushed to github.com/davieslennox0/maj3-silicon-spike (a repo this
account owns) and run for real on GitHub Actions - synthesis and DRC both passed (15/15 Tiny
Tapeout precheck checks), producing a real 34-cell GDS
(run: https://github.com/davieslennox0/maj3-silicon-spike/actions/runs/40386501894). This is in
addition to the earlier feasibility spike (the 6-NAND MAJ3).

**Tapeout-ready export. We have not ordered fabrication. Ordering is a separate paid step that
the circuit owner completes on Tiny Tapeout. We do not claim a physical chip exists.** See
docs/SILICON.md and docs/LIMITS.md.

## Scripts that spend real funds

`scripts/tapeout.sh`, `register.sh`, `deploy-registry.sh` and `go-live.sh` can broadcast real transactions on X Layer (chain 196)
with real OKB. They are **dry-run by default**, sign only through a Foundry keystore account (`KEYSTORE_ACCOUNT` or `KEY_FILE`; a raw
`--private-key` is never accepted) and need `--broadcast` plus a typed confirmation. Know the limits before using them:

- **Confirmations.** `--broadcast` always asks for typed confirmations (chain id, contract, total cost). They are skipped only by `go-live.sh --unattended`, which sets `AUTO_CONFIRM` and an internal flag together; a hand-exported `AUTO_CONFIRM=1` is refused by `tapeout.sh`, `register.sh` and `deploy-registry.sh`.
- **Spend cap.** Before anything is sent, `tapeout.sh` checks the circuit's fees plus a worst-case gas reserve (mint, tape-out and register, 1.5x the live gas price) against the budget; `go-live.sh` passes it what is left of `--max-okb`, so a run stops before the step that would overshoot (tested end to end on a fork). `deploy-registry.sh` has its own cap (default 0.01 OKB). The reserve uses bounds taken from measured gas, not an on-chain guarantee, so still fund the wallet with only what you are willing to spend.
- `scripts/deploy-web.sh` and `scripts/finalize-release.sh` are operator-only: they edit the Caddy config of the host they run on and wipe a web root. Do not run them on a machine you do not operate.
- `scripts/test-go-live.sh` broadcasts to a local Anvil fork only and refuses to run against anything else.
- The runbooks in `docs/GO-LIVE.md` and `docs/USER-STEPS.md` were written for the project owner's own wallet; substitute your own keystore account name.

## Docs

BUILD.md (single source of truth, full phase history) - docs/FABX-REPLAY.md - docs/BEAT-ANALYSIS.md
- docs/BEAT-VERIFY.md - docs/CONVENTION-CHECK.md - docs/GAS-VERIFY.md - docs/TAPEOUT-DRYRUN.md
- docs/BENCH.md - docs/VECTOR-SPEC-CHECK.md - docs/DEWEB-RESEARCH.md - docs/SUBMISSION.md -
docs/DEMO.md - docs/USER-STEPS.md - docs/NEW.md - docs/REUSED.md - docs/LIMITS.md

## License

Apache License 2.0 (includes an explicit patent grant). See LICENSE and NOTICE. © 2026 Syketex Technologies.

**Third-party data.** The task bank snapshot `packages/core/scripts/tasks.json` is FabX's data:
source `https://api.fabx.tech/v1/pod/tasks/{id}/vectors?chainId=196` (captured 2026-10-18). It is not
Forgeout's work, and the Apache-2.0 licence above does not cover it. FabX has not stated a licence
for it in this repository, so confirm one before redistributing that file.
