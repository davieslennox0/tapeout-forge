// Strong per-output equivalence re-check for circuits whose SAT-DPLL check (packages/core's
// embedded solver, run.ts's 120s child-process timeout) couldn't finish: a real external SAT
// solver (cadical/kissat/minisat, whichever is on PATH, in that preference order) via DIMACS CNF,
// one output's logic cone at a time rather than one combined whole-circuit miter - each cone is
// usually far smaller than the full netlist, which is what makes this tractable where the combined
// DPLL miter wasn't. Reads the already-saved original netlist from netlists/, re-derives "after"
// via the same dedupe() run.ts used (deterministic - reproduces the same netlist), so no chain
// access needed here. Does NOT modify packages/core or anything else; writes its verdict back
// into raw-results.json's existing rows only (equivalent/equivMethod fields) when it changes
// something, for report.ts to pick up on its next run.
//
// Run: npx tsx benchmarks/fourier39/verify-strong.ts [--only <circuitId>] [--self-test]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseNetlist, dedupe, type Netlist, type Gate } from "../../packages/core/src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROGRESS_DIR = join(__dirname, "progress");
mkdirSync(PROGRESS_DIR, { recursive: true });
// 30 minutes PER OUTPUT (not a shared pool across a circuit's outputs) - changed after watching
// per-output solve time grow roughly 1.7-4x per output on circuit #3 (37s/157s/323s/553s for
// outputs 11-14): a shared pool meant later, harder outputs got whatever scraps were left after
// easier ones, even though each is an independent SAT instance that deserves its own fair shot.
const BUDGET_MS = 30 * 60 * 1000;

const TARGETS = [
  { processor: "0x832000e803885c572fa4ce0bf488ab9946b880fc", circuitId: 3 },
  { processor: "0xb99c7388b6426367e496e902174a631f640729aa", circuitId: 9 },
];

function findSolver(): { bin: string; args: (cnf: string, timeoutSec: number) => string[] } {
  const candidates: { bin: string; args: (cnf: string, t: number) => string[] }[] = [
    { bin: "cadical", args: (cnf, t) => ["-t", String(t), cnf] },
    { bin: "kissat", args: (cnf, t) => ["--time", String(t), cnf] },
    { bin: "minisat", args: (cnf, t) => [cnf] }, // minisat has no CLI wall-clock flag; timeout enforced by execFileSync's own `timeout` option instead
  ];
  for (const c of candidates) {
    try {
      execFileSync("which", [c.bin], { stdio: "ignore" });
      return c;
    } catch {
      /* try next */
    }
  }
  throw new Error("no SAT solver found on PATH (need cadical, kissat, or minisat)");
}
const SOLVER = findSolver();
console.error(`using solver: ${SOLVER.bin}`);

// --- cone extraction: everything output k's gate transitively depends on, nothing else ---
type ConeRef = { t: "c0" } | { t: "c1" } | { t: "in"; i: number } | { t: "g"; i: number };
interface Cone {
  gates: { a: ConeRef; b: ConeRef }[]; // last entry's own gate == this output
}
function extractCone(nl: Netlist, outIdx: number): Cone {
  const outSignal = 2 + nl.nIn + (nl.gates.length - nl.nOut) + outIdx;
  const need = new Set<number>([outSignal]);
  for (let i = nl.gates.length - 1; i >= 0; i--) {
    const sig = 2 + nl.nIn + i;
    if (!need.has(sig)) continue;
    const g = nl.gates[i] as Gate;
    if (g.kind !== "NAND") throw new Error("verify-strong: only NAND-only netlists supported");
    if (g.a >= 2 + nl.nIn) need.add(g.a);
    if (g.b >= 2 + nl.nIn) need.add(g.b);
  }
  const keptIdx: number[] = [];
  for (let i = 0; i < nl.gates.length; i++) if (need.has(2 + nl.nIn + i)) keptIdx.push(i);
  const localOf = new Map<number, number>();
  keptIdx.forEach((origIdx, newIdx) => localOf.set(2 + nl.nIn + origIdx, newIdx));
  const ref = (sig: number): ConeRef => {
    if (sig === 0) return { t: "c0" };
    if (sig === 1) return { t: "c1" };
    if (sig < 2 + nl.nIn) return { t: "in", i: sig - 2 };
    return { t: "g", i: localOf.get(sig)! };
  };
  const gates = keptIdx.map((origIdx) => {
    const g = nl.gates[origIdx] as Gate & { a: number; b: number };
    return { a: ref(g.a), b: ref(g.b) };
  });
  return { gates };
}

// --- Tseitin NAND encoding + a single-output miter between two cones over the SAME nIn ---
type Clause = number[];
function buildSingleOutputMiter(coneA: Cone, coneB: Cone, nIn: number): { clauses: Clause[]; nVars: number } {
  const clauses: Clause[] = [];
  let next = 1;
  const CONST0 = next++;
  const CONST1 = next++;
  clauses.push([-CONST0]);
  clauses.push([CONST1]);
  const inputVar: number[] = [];
  for (let i = 0; i < nIn; i++) inputVar.push(next++);

  const buildSide = (cone: Cone): number[] => {
    const gateVar: number[] = [];
    for (const g of cone.gates) {
      const v = next++;
      gateVar.push(v);
      const resolve = (r: ConeRef): number => (r.t === "c0" ? CONST0 : r.t === "c1" ? CONST1 : r.t === "in" ? inputVar[r.i] : gateVar[r.i]);
      const a = resolve(g.a);
      const b = resolve(g.b);
      clauses.push([-v, -a, -b]);
      clauses.push([v, a]);
      clauses.push([v, b]);
    }
    return gateVar;
  };
  const gateVarsA = buildSide(coneA);
  const gateVarsB = buildSide(coneB);
  const outA = gateVarsA[gateVarsA.length - 1];
  const outB = gateVarsB[gateVarsB.length - 1];
  // Looking for a counterexample: assert the two outputs differ. UNSAT => no input makes them
  // differ => equivalent on this output.
  clauses.push([outA, outB]);
  clauses.push([-outA, -outB]);
  return { clauses, nVars: next - 1 };
}

function writeDimacs(path: string, clauses: Clause[], nVars: number) {
  const lines = [`p cnf ${nVars} ${clauses.length}`, ...clauses.map((c) => c.join(" ") + " 0")];
  writeFileSync(path, lines.join("\n") + "\n");
}

interface SolveResult { sat: boolean; model?: Map<number, boolean>; timedOut?: boolean }
function runSolver(cnfPath: string, remainingMs: number): SolveResult {
  const timeoutSec = Math.max(1, Math.floor(remainingMs / 1000));
  let out: string;
  try {
    out = execFileSync(SOLVER.bin, SOLVER.args(cnfPath, timeoutSec), { encoding: "utf8", timeout: remainingMs, maxBuffer: 1 << 28 });
  } catch (e: any) {
    // cadical/kissat/minisat all exit non-zero on SAT (10) / UNSAT (20) by DIMACS convention -
    // execFileSync throws on any non-zero exit, so inspect e.stdout rather than treating this as failure.
    if (e.signal === "SIGTERM" || e.code === "ETIMEDOUT") return { sat: false, timedOut: true };
    out = (e.stdout as string) ?? "";
    if (!out) throw e;
  }
  if (/^s UNSATISFIABLE/m.test(out)) return { sat: false };
  // cadical's own internal -t / kissat's --time is a GRACEFUL internal limit, separate from
  // execFileSync's wall-clock `timeout` option above - it exits 0 and prints "s UNKNOWN" rather
  // than throwing. Must be treated the same as our own timedOut case, not as "neither SAT nor
  // UNSAT" (which would otherwise throw and crash the whole run, discarding every output already
  // proven this session - a real near-miss caught while circuit #3 was mid-run).
  if (/^s UNKNOWN/m.test(out)) return { sat: false, timedOut: true };
  if (/^s SATISFIABLE/m.test(out)) {
    const model = new Map<number, boolean>();
    for (const m of out.matchAll(/^v (.+)$/gm)) {
      for (const tok of m[1].trim().split(/\s+/)) {
        const lit = Number(tok);
        if (lit === 0) continue;
        model.set(Math.abs(lit), lit > 0);
      }
    }
    return { sat: true, model };
  }
  throw new Error(`verify-strong: solver gave neither SAT nor UNSAT in time:\n${out.slice(-500)}`);
}

interface CircuitResult {
  processor: string; circuitId: number; nIn: number; nOut: number;
  equivalent: boolean | null; equivMethod: string; [k: string]: unknown;
}

function selfTest() {
  // Known-equivalent small case: same shape as the real dedupe-regression test in
  // packages/core/test/optimize.test.ts (nOut=2, one output structurally redundant with a helper).
  const original: Netlist = {
    nIn: 2, nOut: 2,
    gates: [
      { kind: "NAND", a: 2, b: 3 },
      { kind: "NAND", a: 4, b: 4 },
      { kind: "NAND", a: 2, b: 3 },
      { kind: "NAND", a: 5, b: 5 },
    ],
  };
  const { netlist: deduped } = dedupe(original);
  console.error("self-test: original gates", original.gates.length, "deduped gates", deduped.gates.length);
  for (let k = 0; k < 2; k++) {
    const coneA = extractCone(original, k);
    const coneB = extractCone(deduped, k);
    const { clauses, nVars } = buildSingleOutputMiter(coneA, coneB, 2);
    const cnfPath = join(__dirname, `.selftest-${k}.cnf`);
    writeDimacs(cnfPath, clauses, nVars);
    const r = runSolver(cnfPath, 10_000);
    console.error(`self-test output ${k}: ${r.sat ? "SAT (mismatch - BUG)" : "UNSAT (equivalent, correct)"}`);
    execFileSync("rm", ["-f", cnfPath]);
    if (r.sat) throw new Error("self-test FAILED: known-equivalent case reported a mismatch");
  }
  // Known-NOT-equivalent case: deliberately corrupt one gate so output 1 actually changes.
  const corrupted: Netlist = { nIn: 2, nOut: 2, gates: [...original.gates.slice(0, 3), { kind: "NAND", a: 4, b: 5 }] };
  const coneA = extractCone(original, 1);
  const coneB = extractCone(corrupted, 1);
  const { clauses, nVars } = buildSingleOutputMiter(coneA, coneB, 2);
  const cnfPath = join(__dirname, ".selftest-neg.cnf");
  writeDimacs(cnfPath, clauses, nVars);
  const r = runSolver(cnfPath, 10_000);
  console.error(`self-test (deliberately broken) output 1: ${r.sat ? "SAT (correctly caught the mismatch)" : "UNSAT (BUG - should have found one)"}`);
  execFileSync("rm", ["-f", cnfPath]);
  if (!r.sat) throw new Error("self-test FAILED: deliberately-broken case was not caught");
  console.error("self-test: all checks passed.");
}

async function main() {
  if (process.argv.includes("--self-test")) {
    selfTest();
    return;
  }
  const onlyArg = process.argv.indexOf("--only");
  const only = onlyArg >= 0 ? Number(process.argv[onlyArg + 1]) : null;

  const rawPath = join(__dirname, "raw-results.json");
  const raw: CircuitResult[] = JSON.parse(readFileSync(rawPath, "utf8"));

  for (const t of TARGETS) {
    if (only !== null && t.circuitId !== only) continue;
    const netlistPath = join(__dirname, "netlists", `xlayer-${t.processor}-${t.circuitId}.json`);
    if (!existsSync(netlistPath)) throw new Error(`missing ${netlistPath}`);
    const nd = JSON.parse(readFileSync(netlistPath, "utf8"));
    const original = parseNetlist(Buffer.from(nd.netlistHex.replace(/^0x/, ""), "hex"), nd.nIn, nd.nOut);
    const { netlist: after } = dedupe(original);
    console.error(`\n=== circuit #${t.circuitId} (${t.processor}): nIn=${original.nIn} nOut=${original.nOut}, gates ${original.gates.length}->${after.gates.length} ===`);

    // Resume support: a prior run may have been killed mid-way (crash, or this run's own budget
    // exhausted) after already proving some outputs UNSAT at real cost (circuit #3's output 13
    // alone took 323s) - re-deriving them would be pure waste. Each proven output's number is
    // appended here as soon as it's known, not just written once at the end.
    const progressPath = join(PROGRESS_DIR, `.verify-progress-${t.circuitId}.json`);
    let provenSoFar: number[] = existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, "utf8")) : [];
    if (provenSoFar.length) console.error(`  resuming: ${provenSoFar.length} output(s) already proven in a prior run: [${provenSoFar.join(",")}]`);

    let verdict: "equivalent" | "not-equivalent" | "timeout" = "equivalent";
    let counterexampleOutput = -1;
    let counterexampleBits: number[] = [];
    let outputsProven = provenSoFar.length;

    for (let k = 0; k < original.nOut; k++) {
      if (provenSoFar.includes(k)) continue;
      const coneA = extractCone(original, k);
      const coneB = extractCone(after, k);
      const { clauses, nVars } = buildSingleOutputMiter(coneA, coneB, original.nIn);
      const cnfPath = join(__dirname, `.verify-${t.circuitId}-${k}.cnf`);
      writeDimacs(cnfPath, clauses, nVars);
      const t0 = Date.now();
      let r: SolveResult;
      try {
        r = runSolver(cnfPath, BUDGET_MS); // fresh full budget for every output, not a shared pool
      } finally {
        execFileSync("rm", ["-f", cnfPath]);
      }
      const tookS = ((Date.now() - t0) / 1000).toFixed(1);
      if (r.timedOut) {
        console.error(`  output ${k}/${original.nOut - 1}: budget exhausted (${tookS}s, cone A=${coneA.gates.length}g B=${coneB.gates.length}g vars=${nVars})`);
        verdict = "timeout";
        break;
      }
      if (r.sat) {
        console.error(`  output ${k}/${original.nOut - 1}: MISMATCH FOUND (${tookS}s)`);
        verdict = "not-equivalent";
        counterexampleOutput = k;
        // inputVar i is variable (2 + i + 1) = i+3 in our 1-indexed scheme (CONST0=1, CONST1=2, inputs start at 3)
        for (let i = 0; i < original.nIn; i++) counterexampleBits.push(r.model!.get(3 + i) ? 1 : 0);
        break;
      }
      outputsProven++;
      provenSoFar.push(k);
      writeFileSync(progressPath, JSON.stringify(provenSoFar));
      console.error(`  output ${k}/${original.nOut - 1}: UNSAT - equivalent (${tookS}s, cone A=${coneA.gates.length}g B=${coneB.gates.length}g vars=${nVars})`);
    }

    console.error(`--- circuit #${t.circuitId}: ${outputsProven}/${original.nOut} outputs proven before verdict=${verdict} ---`);
    // Clean up the progress file once this circuit reaches a final verdict (equivalent or a real
    // mismatch) - only a "timeout" verdict leaves it behind, for the next run to resume from.
    if (verdict !== "timeout") execFileSync("rm", ["-f", progressPath]);

    const row = raw.find((r) => r.processor.toLowerCase() === t.processor.toLowerCase() && r.circuitId === t.circuitId);
    if (!row) throw new Error(`no raw-results.json row for ${t.processor}:${t.circuitId}`);
    if (verdict === "equivalent") {
      row.equivalent = true;
      row.equivMethod = `${SOLVER.bin}, per-output cone miter (all ${original.nOut} outputs proven UNSAT independently), 30min budget`;
    } else if (verdict === "not-equivalent") {
      row.equivalent = false;
      row.equivMethod = `${SOLVER.bin}, per-output cone miter: output ${counterexampleOutput} differs at input bits [${counterexampleBits.join(",")}] (bit0=first pin) - REAL BUG in dedupe()`;
    } else {
      row.equivMethod = `${SOLVER.bin}, per-output cone miter: ${outputsProven}/${original.nOut} outputs proven UNSAT, budget exhausted before the rest - still not proven`;
    }
    writeFileSync(rawPath, JSON.stringify(raw, null, 2));
    console.error(`wrote verdict to raw-results.json: equivalent=${row.equivalent}`);
  }
}

main();
