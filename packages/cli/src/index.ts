#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  parse as parseNetlist,
  serialize,
  evalCombinational,
  exhaustiveTruthTable,
  fromRows,
  parseHex,
  optimize,
  computeCost,
  checkEquivalence,
  type Netlist,
  type Objective,
} from "@forgeout/core";
import { exprToRows, exprToNandNetlist } from "@forgeout/core";
import { X_LAYER_COST } from "../../../config/cost.js";
import { X_LAYER } from "../../../config/chains.js";
import { verifyOnchain } from "@forgeout/chain";
import { toTtskyWrapper, REQUIRED_SILICON_WORDING } from "@forgeout/silicon";

// Runtime data. The npm bundle (dist/forgeout.mjs) ships its data in ./data next to it, so the CLI
// works from any folder. From a clone, the same files are read from their source locations.
function dataFile(name: string, sourceRelative: string): string {
  const bundled = fileURLToPath(new URL(`./data/${name}`, import.meta.url));
  if (existsSync(bundled)) return bundled;
  return fileURLToPath(new URL(sourceRelative, import.meta.url));
}

interface Args {
  file?: string;
  format?: "hex" | "csv" | "expr" | "netlist";
  nin?: number;
  nout?: number;
  objective: Objective;
  cref?: number;
  countBuffers: boolean;
  out?: string;
  gasFixed: number;
  gasPerGate: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    objective: "balanced",
    countBuffers: false,
    gasFixed: X_LAYER_COST.gasFixed,
    gasPerGate: X_LAYER_COST.gasPerGate,
  };
  const rest = argv.slice(1); // drop the "optimize" subcommand
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const next = () => rest[++i];
    if (a === "--format") args.format = next() as Args["format"];
    else if (a === "--nin") args.nin = Number(next());
    else if (a === "--nout") args.nout = Number(next());
    else if (a === "--objective") args.objective = next() as Objective;
    else if (a === "--cref") args.cref = Number(next());
    else if (a === "--count-buffers") args.countBuffers = true;
    else if (a === "--out") args.out = next();
    else if (a === "--gas-fixed") args.gasFixed = Number(next());
    else if (a === "--gas-per-gate") args.gasPerGate = Number(next());
    else if (!a.startsWith("--")) args.file = a;
    else throw new Error(`forgeout optimize: unknown flag ${a}`);
  }
  return args;
}

function loadTarget(args: Args): { nIn: number; tt: bigint; before?: Netlist; reference?: Netlist } {
  if (!args.file) throw new Error("forgeout optimize: missing <file>");
  const content = readFileSync(args.file, "utf8").trim();
  if (args.format === "expr") {
    const { vars, rows } = exprToRows(content);
    // the NAND netlist built straight from the expression is the reference every candidate must match
    return { nIn: vars.length, tt: fromRows(rows), reference: exprToNandNetlist(content) };
  }
  if (args.format === "csv") {
    if (args.nin === undefined) throw new Error("forgeout optimize: --nin required for --format csv");
    const rows = content.split(/\r?\n/).filter((l) => l.length > 0).map((l) => (l.trim() === "1" ? 1 : 0));
    if (rows.length !== 1 << args.nin) throw new Error(`forgeout optimize: csv has ${rows.length} rows, expected ${1 << args.nin}`);
    return { nIn: args.nin, tt: fromRows(rows) };
  }
  if (args.format === "netlist") {
    if (args.nin === undefined || args.nout === undefined) {
      throw new Error("forgeout optimize: --nin and --nout required for --format netlist");
    }
    const bytes = Uint8Array.from(Buffer.from(content.replace(/^0x/i, ""), "hex"));
    const before = parseNetlist(bytes, args.nin, args.nout);
    const rows = exhaustiveTruthTable(before).map((r) => r[0]);
    const nandOnly = before.nOut === 1 && before.gates.every((g) => g.kind === "NAND");
    return { nIn: args.nin, tt: fromRows(rows), before, reference: nandOnly ? before : undefined };
  }
  // default: hex truth table
  if (args.nin === undefined) throw new Error("forgeout optimize: --nin required for --format hex");
  return { nIn: args.nin, tt: parseHex(args.nin, content) };
}

function report(label: string, nl: Netlist, gasFixed: number, gasPerGate: number) {
  const cost = computeCost(nl, { gasFixed, gasPerGate });
  console.log(
    `${label}: gates=${cost.userGates} depth=${cost.depthWithoutBuffers} ` +
      `(with 2*nOut buffers: gates=${cost.userGates + cost.bufferGates} depth=${cost.depthWithBuffers}) ` +
      `gas=${cost.gasPerEval} C(no-buf)=${cost.fabx.withoutBuffers.C} C(buf)=${cost.fabx.withBuffers.C}`
  );
}

interface VerifyArgs {
  processor?: string;
  id?: bigint;
  inputs?: number[];
  netlistHex?: string;
  nin?: number;
  nout?: number;
}

function parseVerifyArgs(argv: string[]): VerifyArgs {
  const args: VerifyArgs = {};
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const next = () => rest[++i];
    if (a === "--processor") args.processor = next();
    else if (a === "--id") args.id = BigInt(next());
    else if (a === "--inputs") {
      const hex = next().replace(/^0x/i, "");
      const bytes = Buffer.from(hex, "hex");
      const bits: number[] = [];
      for (const b of bytes) for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
      args.inputs = bits;
    } else if (a === "--netlist-hex") args.netlistHex = next();
    else if (a === "--nin") args.nin = Number(next());
    else if (a === "--nout") args.nout = Number(next());
    else throw new Error(`forgeout verify-onchain: unknown flag ${a}`);
  }
  return args;
}

async function runVerifyOnchain(argv: string[]) {
  const args = parseVerifyArgs(argv);
  if (!args.processor || args.id === undefined || !args.inputs) {
    throw new Error("forgeout verify-onchain: --processor, --id and --inputs are required");
  }
  let localNetlist: Netlist | null = null;
  if (args.netlistHex) {
    if (args.nin === undefined || args.nout === undefined) {
      throw new Error("forgeout verify-onchain: --nin and --nout required with --netlist-hex");
    }
    const content = readFileSync(args.netlistHex, "utf8").trim().replace(/^0x/i, "");
    localNetlist = parseNetlist(Uint8Array.from(Buffer.from(content, "hex")), args.nin, args.nout);
  }
  const result = await verifyOnchain(X_LAYER.rpcUrl, args.processor, args.id, args.inputs, localNetlist);
  console.log(`onchain output bits: [${result.onchain.outputBits.join(",")}]`);
  if (result.localSimulation) console.log(`local simulation:     [${result.localSimulation.join(",")}]`);
  console.log(`match: ${result.match === null ? "N/A" : result.match}`);
  console.log(`note: ${result.note}`);
}

// --- forgeout replay: print the committed FabX replay summary (docs/FABX-REPLAY.md). Read-only,
// no network - the numbers come from the already-verified table, not a live re-run (for a
// live re-run see packages/core/scripts/fabx-replay-v2.ts in the README). ---
function runReplay() {
  const md = readFileSync(dataFile("FABX-REPLAY.md", "../../../docs/FABX-REPLAY.md"), "utf8");
  const countsLine = md.match(/\*\*Counts\*\*:.*$/m);
  console.log(countsLine ? countsLine[0].replace(/\*\*/g, "") : "(counts line not found)");
  console.log();
  const rows = [...md.matchAll(/^\| (\d+) \| (.+?) \| (\d+)\/(\d+) \| (\d+) \| (\d+) \| ([\d.]+) \| (\w+) \| (beat|tie|lose) \|$/gm)];
  const seen = new Set<string>();
  for (const r of rows) {
    const [, id] = r;
    if (seen.has(id)) continue; // the Top-10 table repeats some rows also in Full results
    seen.add(id);
    const [, , name, nIn, nOut, Cref, bestC, q, objective, verdict] = r;
    console.log(`task ${id.padStart(3)} (${name}): ${nIn}/${nOut} Cref=${Cref} bestC=${bestC} q=${q} obj=${objective} ${verdict}`);
  }
  if (rows.length === 0) console.log("(no table rows parsed - check the replay data file's format)");
}

// --- forgeout calldata: dry-run only. Builds real tapeout(bytes,uint32,uint32) calldata for a
// netlist hex via `cast calldata` (Foundry must be on PATH - this never sends anything, it
// only ABI-encodes bytes for you to inspect or hand to your own signer). ---
function runCalldata(argv: string[]) {
  let hex: string | undefined;
  let nin: number | undefined;
  let nout: number | undefined;
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const next = () => rest[++i];
    if (a === "--netlist-hex") hex = next();
    else if (a === "--nin") nin = Number(next());
    else if (a === "--nout") nout = Number(next());
    else if (!a.startsWith("--")) hex = readFileSync(a, "utf8").trim();
    else throw new Error(`forgeout calldata: unknown flag ${a}`);
  }
  if (!hex || nin === undefined || nout === undefined) {
    throw new Error("forgeout calldata: --netlist-hex <hex or file> --nin N --nout M are required");
  }
  if (!hex.startsWith("0x")) hex = "0x" + hex;
  let calldata: string;
  try {
    calldata = execFileSync("cast", ["calldata", "tapeout(bytes,uint32,uint32)", hex, String(nin), String(nout)], {
      encoding: "utf8",
    }).trim();
  } catch {
    throw new Error("forgeout calldata: `cast` (Foundry) not found on PATH - install Foundry to use this command (https://getfoundry.sh)");
  }
  console.log(`calldata (never sent - dry run only): ${calldata}`);
}

// --- forgeout export-silicon: writes a ready-to-push repo directory (src/, info.yaml, README with
// the required limitation wording) for one netlist, via packages/silicon. Never pushes, never
// submits, never pays - it only writes local files and prints next steps for the owner to do
// manually (BUILD.md 4.4 / Phase 4 rules). ---
function runExportSilicon(argv: string[]) {
  let target: string | undefined;
  let nin: number | undefined;
  let nout: number | undefined;
  let slug = "circuit";
  let outDir = "silicon-export";
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const next = () => rest[++i];
    if (a === "--nin") nin = Number(next());
    else if (a === "--nout") nout = Number(next());
    else if (a === "--slug") slug = next();
    else if (a === "--out") outDir = next();
    else if (!a.startsWith("--")) target = a;
    else throw new Error(`forgeout export-silicon: unknown flag ${a}`);
  }
  if (!target) throw new Error("forgeout export-silicon: missing <netlist-hex-file|task-id>");

  let nl: Netlist;
  if (/^\d+$/.test(target)) {
    // task ID: look up in the committed task-bank snapshot (packages/core/scripts/tasks.json).
    // The npm package does not ship that file, so task IDs need a clone of the repo there.
    const taskBank = dataFile("tasks.json", "../../core/scripts/tasks.json");
    if (!existsSync(taskBank)) {
      throw new Error(
        "forgeout export-silicon: task IDs need a clone of the repo (the FabX task bank is not in the npm package). " +
          "Pass a netlist file instead: forgeout export-silicon <netlist-hex-file> --nin N --nout M"
      );
    }
    const snapshot = JSON.parse(readFileSync(taskBank, "utf8"));
    const task = snapshot.tasks.find((t: any) => t.id === Number(target));
    if (!task) throw new Error(`forgeout export-silicon: task ${target} not found in the bundled task bank`);
    const hex = task.netlistHex.replace(/^0x/i, "");
    const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
    nl = parseNetlist(bytes, task.nIn, task.nOut);
    if (slug === "circuit") slug = `task${task.id}`;
  } else {
    if (nin === undefined || nout === undefined) {
      throw new Error("forgeout export-silicon: --nin and --nout are required for a netlist-hex file");
    }
    const content = readFileSync(target, "utf8").trim().replace(/^0x/i, "");
    nl = parseNetlist(Uint8Array.from(Buffer.from(content, "hex")), nin, nout);
  }

  const result = toTtskyWrapper(nl, slug);
  if (!result.ok) {
    console.log(`refused: ${result.reason}`);
    process.exitCode = 1;
    return;
  }

  mkdirSync(join(outDir, "src"), { recursive: true });
  writeFileSync(join(outDir, "src", `${result.moduleName}.v`), result.verilog + "\n");

  // Real schema confirmed against github.com/davieslennox0/maj3-silicon-spike's own working
  // info.yaml (BUILD.md 4.0's re-verified spike) - every field below is required by the real
  // Tiny Tapeout GDS action, not guessed: discord/clock_hz/tiles/the full 8-entry ui/uo/uio
  // pinout map/yaml_version:6 are all mandatory even when left blank or zero.
  const pinLine = (prefix: string, names: string[]) =>
    Array.from({ length: 8 }, (_, i) => `  ${prefix}[${i}]: "${names[i] ?? ""}"`).join("\n");
  const uiNames = result.pinMap.ui_in;
  const uoNames = result.pinMap.uo_out;
  const uioNames: string[] = [];
  const infoYaml =
    `# ${REQUIRED_SILICON_WORDING}\n` +
    `project:\n` +
    `  title: "${result.moduleName}"\n` +
    `  author: "davieslennox0"\n` +
    `  discord: ""\n` +
    `  description: "TapeOut Forge export. ${REQUIRED_SILICON_WORDING}"\n` +
    `  language: "Verilog"\n` +
    `  clock_hz: 0\n` +
    `  tiles: "1x1"\n` +
    `  top_module: "${result.moduleName}"\n` +
    `  source_files:\n` +
    `    - "${result.moduleName}.v"\n\n` +
    `pinout:\n` +
    `  # Inputs\n${pinLine("ui", uiNames)}\n\n` +
    `  # Outputs\n${pinLine("uo", uoNames)}\n\n` +
    `  # Bidirectional pins\n${pinLine("uio", uioNames)}\n\n` +
    `yaml_version: 6\n`;
  writeFileSync(join(outDir, "info.yaml"), infoYaml);

  const readme =
    `# ${result.moduleName}\n\n${REQUIRED_SILICON_WORDING}\n\n` +
    `Status: **exported** (not submitted, not fabricated, not paid for).\n\n` +
    `## Next steps for the circuit owner\n` +
    `1. Push this directory's contents into a fresh repo cloned from the official Tiny Tapeout ` +
    `\`ttsky\` Verilog template (this tool does not push anywhere itself).\n` +
    `2. Run that repo's GitHub Actions flow (produces a real DRC-checked GDS - see ` +
    `github.com/davieslennox0/maj3-silicon-spike for a worked example).\n` +
    `3. If and only if the owner wants to proceed, submit on tinytapeout.com against an open shuttle.\n` +
    `4. Pay Tiny Tapeout's own fee there. This project never does this step for you.\n`;
  writeFileSync(join(outDir, "README.md"), readme);

  console.log(`cell estimate: ${result.cellEstimate}`);
  console.log(`pin map: ui_in=[${result.pinMap.ui_in.join(",")}] uo_out=[${result.pinMap.uo_out.join(",")}]`);
  console.log(`status: exported`);
  console.log(REQUIRED_SILICON_WORDING);
  console.log(`written to ${outDir}/ (src/, info.yaml, README.md) - nothing was pushed or submitted anywhere.`);
}

// --- forgeout verify: checks that two netlists compute the same function for every input, with the
// existing checkEquivalence() from @forgeout/core (exhaustive, for up to 20 inputs). Combinational
// NAND-only netlists only. Exit 0 = PASS, 1 = FAIL (outputs differ, or nIn/nOut differ),
// 2 = bad arguments, unreadable or malformed input, or a netlist that is not supported.
// Reads files only; no network. ---
class UsageError extends Error {}
const VERIFY_MAX_INPUTS = 20;

/** Reads one netlist: a JSON record ({ netlistHex, nIn, nOut }), or the hex text `forgeout optimize --out`
 *  writes (then --nin and --nout are required). */
function readVerifyNetlist(path: string, nin: number | undefined, nout: number | undefined): Netlist {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new UsageError(`cannot read ${path}: ${(e as Error).message}`);
  }
  const trimmed = text.trim();
  let hex: string;
  let nIn: unknown;
  let nOut: unknown;
  if (trimmed.startsWith("{")) {
    let rec: any;
    try {
      rec = JSON.parse(trimmed);
    } catch {
      throw new UsageError(`${path} is not valid JSON`);
    }
    if (typeof rec.netlistHex !== "string") throw new UsageError(`${path}: netlistHex must be a string`);
    hex = rec.netlistHex;
    nIn = rec.nIn;
    nOut = rec.nOut;
  } else {
    if (nin === undefined || nout === undefined) {
      throw new UsageError(`${path}: a hex netlist needs --nin and --nout`);
    }
    hex = trimmed;
    nIn = nin;
    nOut = nout;
  }
  const digits = hex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]*$/.test(digits) || digits.length % 2 !== 0) {
    throw new UsageError(`${path}: netlist is not an even-length hex string`);
  }
  if (!Number.isInteger(nIn) || (nIn as number) < 0) throw new UsageError(`${path}: nIn must be a non-negative integer`);
  if (!Number.isInteger(nOut) || (nOut as number) < 1) throw new UsageError(`${path}: nOut must be a positive integer`);
  try {
    return parseNetlist(Uint8Array.from(Buffer.from(digits, "hex")), nIn as number, nOut as number);
  } catch (e) {
    throw new UsageError(`${path}: ${(e as Error).message}`);
  }
}

function runVerify(argv: string[]) {
  let original: string | undefined;
  let optimized: string | undefined;
  let nin: number | undefined;
  let nout: number | undefined;
  const rest = argv.slice(1);
  try {
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      const next = () => {
        const v = rest[++i];
        if (v === undefined) throw new UsageError(`forgeout verify: ${a} needs a value`);
        return v;
      };
      if (a === "--original") original = next();
      else if (a === "--optimized") optimized = next();
      else if (a === "--nin") nin = Number(next());
      else if (a === "--nout") nout = Number(next());
      else throw new UsageError(`forgeout verify: unknown flag ${a}`);
    }
    if (!original || !optimized) throw new UsageError("forgeout verify: --original and --optimized are required");
    const orig = readVerifyNetlist(original, nin, nout);
    const opt = readVerifyNetlist(optimized, nin, nout);

    // unsupported netlists are never PASS, and never reach checkEquivalence's SAT branch
    for (const [label, nl] of [["original", orig], ["optimized", opt]] as const) {
      const bad = nl.gates.find((g) => g.kind !== "NAND");
      if (bad) {
        throw new UsageError(
          `not supported: the ${label} netlist has ${bad.kind} gates; forgeout verify covers combinational NAND-only netlists`
        );
      }
      if (nl.nIn > VERIFY_MAX_INPUTS) {
        throw new UsageError(
          `not supported: the ${label} netlist has ${nl.nIn} inputs; forgeout verify covers up to ${VERIFY_MAX_INPUTS}`
        );
      }
    }

    if (orig.nIn !== opt.nIn || orig.nOut !== opt.nOut) {
      console.log(
        `FAIL: shape mismatch: original nIn=${orig.nIn} nOut=${orig.nOut}, optimized nIn=${opt.nIn} nOut=${opt.nOut}`
      );
      process.exitCode = 1;
      return;
    }

    let result;
    try {
      result = checkEquivalence(orig, opt);
    } catch (e) {
      throw new UsageError(`could not check equivalence: ${(e as Error).message}`);
    }
    if (result.equivalent) {
      console.log(
        `PASS: the two netlists compute the same function for every input (method=${result.method}, nIn=${orig.nIn}, nOut=${orig.nOut})`
      );
      process.exitCode = 0;
    } else {
      const bits = result.counterexample ?? [];
      console.log(`FAIL: outputs differ (method=${result.method}) on input bits (input 0 first): ${bits.join(",")}`);
      console.log(`  original outputs:  [${evalCombinational(orig, bits).join(",")}]`);
      console.log(`  optimized outputs: [${evalCombinational(opt, bits).join(",")}]`);
      process.exitCode = 1;
    }
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(e.message);
      process.exitCode = 2;
      return;
    }
    throw e;
  }
}

const USAGE =
  "forgeout - TapeOut circuit compiler/optimizer/replay/dry-run/silicon-export CLI\n\n" +
  "usage:\n" +
  "  forgeout optimize <file> --format hex|csv|expr|netlist [--nin N] [--nout N] --objective area|depth|balanced [--cref N] [--count-buffers] [--out path]\n" +
  "      optimize is single-output only (multi-output netlists are refused with exit 1);\n" +
  "      results are not guaranteed minimal above 3 inputs; 18+ inputs can take several minutes;\n" +
  "      near 20 inputs it can take many minutes (exact checking is 2^n rows)\n" +
  "  forgeout verify-onchain --processor <addr> --id <n> --inputs <hex> [--netlist-hex <file> --nin N --nout N]\n" +
  "  forgeout verify --original <file> --optimized <file> [--nin N --nout M]\n" +
  "      (checks two netlists compute the same function, up to 20 inputs, combinational NAND-only;\n" +
  "       JSON {netlistHex,nIn,nOut} or hex text from forgeout optimize --out; --nin/--nout for hex files;\n" +
  "       exit 0 = PASS, 1 = FAIL, 2 = bad input or not supported)\n" +
  "  forgeout replay\n" +
  "  forgeout calldata <file-or-hex> --nin N --nout M   (dry-run only - never sends a transaction)\n" +
  "  forgeout export-silicon <netlist-hex-file> --nin N --nout M [--slug name] [--out dir]\n" +
  "      (task IDs work from a clone of the repo only; the npm package has no task bank)\n" +
  "      (writes a local repo directory only - never pushes, never submits, never pays)\n\n" +
  "examples:\n" +
  '  forgeout optimize circuit.expr --format expr --objective area --cref 1728\n' +
  "  forgeout verify-onchain --processor 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 --id 65 --inputs 0x07\n" +
  "  forgeout replay\n" +
  "  forgeout calldata netlist.hex --nin 4 --nout 1\n" +
  "  forgeout export-silicon netlist.hex --nin 4 --nout 1 --slug gc012\n\n" +
  "exit codes: 0 on success (and on `verified: true` / all tasks OK); 1 on any error, bad input, or " +
  "a verification/equivalence failure, or an export-silicon refusal. Nothing here ever sends a real " +
  "transaction or submits/pays for fabrication - verify-onchain and calldata are read-only/dry-run " +
  "(BUILD.md section 0, rule 4), and export-silicon only writes local files (BUILD.md Phase 4 rules).";

// Package version, read from the forgeout package.json: next to the installed bundle, or the
// packages/forgeout manifest when run from a clone. The name check skips other package.json files.
function packageVersion(): string {
  for (const rel of ["../package.json", "../../forgeout/package.json"]) {
    const p = fileURLToPath(new URL(rel, import.meta.url));
    if (!existsSync(p)) continue;
    const pkg = JSON.parse(readFileSync(p, "utf8"));
    if (pkg.name === "forgeout") return String(pkg.version);
  }
  throw new Error("forgeout: cannot find the package.json for the version");
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "--help" || argv[0] === "-h") {
    console.log(USAGE);
    process.exit(0);
  }
  if (argv[0] === "--version" || argv[0] === "-v") {
    console.log(packageVersion());
    process.exit(0);
  }
  if (argv[0] === "verify-onchain") {
    await runVerifyOnchain(argv);
    return;
  }
  if (argv[0] === "verify") {
    runVerify(argv);
    return;
  }
  if (argv[0] === "replay") {
    runReplay();
    return;
  }
  if (argv[0] === "calldata") {
    runCalldata(argv);
    return;
  }
  if (argv[0] === "export-silicon") {
    runExportSilicon(argv);
    return;
  }
  if (argv[0] !== "optimize") {
    console.log(USAGE);
    process.exit(argv.length === 0 ? 0 : 1);
  }
  const args = parseArgs(argv);
  // Checked before anything is loaded or printed, so a refused run writes no output at all.
  if (args.nout !== undefined && args.nout > 1) {
    throw new Error("optimize supports one output for now; `forgeout verify` supports several");
  }
  const { nIn, tt, before, reference } = loadTarget(args);
  if (before && before.nOut > 1) {
    throw new Error("optimize supports one output for now; `forgeout verify` supports several");
  }
  // Exhaustive checking is 2^nIn rows: 18+ inputs take minutes, so say so before the work starts.
  if (nIn >= 18) console.error("this can take several minutes");

  if (before) report("before", before, args.gasFixed, args.gasPerGate);

  const result = optimize(nIn, tt, args.objective, { cref: args.cref, reference });
  report("after", result.netlist, args.gasFixed, args.gasPerGate);

  if (before) {
    const eq = checkEquivalence(before, result.netlist);
    console.log(`verified: ${eq.equivalent} (method=${eq.method})`);
  } else {
    const gotRows = exhaustiveTruthTable(result.netlist).map((r) => r[0]);
    const wantRows = Array.from({ length: 1 << nIn }, (_, x) => Number((tt >> BigInt(x)) & 1n));
    const matches = JSON.stringify(gotRows) === JSON.stringify(wantRows);
    console.log(`verified: ${matches} (method=exhaustive, direct truth-table comparison)`);
  }

  if (args.cref !== undefined) {
    console.log(`Cref=${args.cref} metCref4xCap=${result.metCref4xCap}`);
  }

  const netlistHex = "0x" + Buffer.from(serialize(result.netlist)).toString("hex");
  console.log(`netlist (${args.objective}, nIn=${nIn}, nOut=1): ${netlistHex}`);
  if (args.out) {
    writeFileSync(args.out, netlistHex + "\n");
    console.log(`written to ${args.out}`);
  }
}

main().catch((err) => {
  console.error(String(err?.message ?? err));
  process.exit(1);
});
