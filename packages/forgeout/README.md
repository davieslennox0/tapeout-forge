# forgeout

Command-line tool for TapeOut netlists: optimize a combinational circuit into NAND gates, check
that two netlists compute the same function, look at the committed replay table, and write a
Tiny Tapeout export directory. Part of [Forgeout](https://forgeout.xyz).

```
npm install -g forgeout      # or run once with: npx forgeout@0.1.1 <command>
```

Requires Node.js 20 or newer. The package has no runtime dependencies.

## Commands

```
forgeout optimize <file> --format hex|csv|expr|netlist [--nin N] [--nout N] --objective area|depth|balanced [--cref N] [--out path]
forgeout verify --original <file> --optimized <file> [--nin N --nout M]
forgeout verify-onchain --processor <addr> --id <n> --inputs <hex> [--netlist-hex <file> --nin N --nout N]
forgeout replay
forgeout calldata <file-or-hex> --nin N --nout M      (needs Foundry's cast; dry run, never sends)
forgeout export-silicon <netlist-hex-file> --nin N --nout M [--slug name] [--out dir]
```

Run `forgeout` with no arguments for the full usage text.

### optimize

```
forgeout optimize circuit.expr --format expr --objective area --out optimized.hex
```

Writes the optimized netlist as hex text and prints its gate count, depth, gas estimate and
the exhaustive truth-table check result.

Limits:

- `optimize` handles one output only. A netlist with more than one output is refused with exit 1,
  before any output is printed or written. (`verify` handles several outputs.)
- Results are not guaranteed minimal above 3 inputs.
- 18 or more inputs print "this can take several minutes" to stderr before the work starts. Near
  20 inputs it can take many minutes, because the check enumerates every input row.

### verify

Proves that two netlists compute the same function for every input. Exit codes: `0` PASS,
`1` FAIL (the outputs differ, or the nIn/nOut differ), `2` bad input or an unsupported netlist.

```
forgeout verify --original orig.hex --optimized optimized.hex --nin 6 --nout 1
forgeout verify --original original.json --optimized optimized.json
```

Input files are either JSON records `{ "netlistHex": "0x...", "nIn": N, "nOut": M }` or the hex
text that `forgeout optimize --out` writes (which needs `--nin` and `--nout`).

**Limits:** `verify` checks up to 20 inputs, exhaustively, and covers combinational NAND-only
netlists. A netlist with more than 20 inputs, or with LATCH or REF gates, is refused with exit 2.
It does not check silicon, a physical chip, or the state of any chain.

### replay

Prints the committed FabX replay summary. It reads only the data bundled with the package, so it
works from any folder, and it does not re-run the optimizer.

### export-silicon

Writes a Tiny Tapeout repository directory (`src/`, `info.yaml`, `README.md`) for one circuit. It
only writes local files. It never pushes, submits, or pays for fabrication. Pass a netlist file with
`--nin` and `--nout`. Task IDs (for example `12`) need a clone of the repository, because the npm
package does not include the FabX task bank.

```
echo "(a&b)|(c&d)" > four.expr
forgeout optimize four.expr --format expr --objective area --out netlist.hex
forgeout export-silicon netlist.hex --nin 4 --nout 1 --slug gc012 --out ./gc012-silicon
```

### calldata

Prints the ABI-encoded `tapeout(bytes,uint32,uint32)` calldata for a netlist, as a dry run.
It calls Foundry's `cast` on your PATH, so install Foundry first (https://getfoundry.sh). It never
sends a transaction.

### verify-onchain

Read-only. Calls a processor on X Layer (chain 196) through a public RPC endpoint, and optionally
compares the output with a local netlist.

## GitHub Actions

Check an optimized netlist in CI, with no secrets:

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 22
- name: Verify optimized netlist
  run: npx --yes forgeout@0.1.1 verify --original netlists/circuit.json --optimized netlists/circuit.optimized.json
```

A `verify` that does not PASS exits non-zero and fails the step.

## Licence

Apache-2.0. The bundle includes js-sha3 (MIT); see `THIRD_PARTY_LICENSES.md`.
