// Step 4 (independent verification) of the GC-012 #796 challenge: re-checks every SAT witness
// in an aggregated.json (produced by research/gc012-796/aggregate.py) with a SEPARATE
// implementation - packages/core's own TypeScript parse()/evalCombinational()/computeCost(), not
// the Python CNF-extraction code path. A bug in the Python encoding/extraction would have to
// independently also exist in this unrelated TypeScript engine to slip through both. Reports cost
// under BOTH conventions (buffered - the one this repo's own Cref values are declared under,
// docs/CONVENTION-CHECK.md - and raw/unbuffered, to answer the challenge in its own terms too).
//
// Run: npx tsx research/gc012-796/verify-results.ts <path-to-aggregated.json>
import { readFileSync } from "node:fs";
import { parse as parseNetlist, evalCombinational, circuitDepth, computeCost, computeQ } from "../../packages/core/src/index.js";

const tasks = JSON.parse(readFileSync("packages/core/scripts/tasks.json", "utf8"));
const task12 = tasks.tasks.find((t: any) => t.id === 12);
const path = process.argv[2] ?? "research/gc012-796/aggregated.json";
const agg = JSON.parse(readFileSync(path, "utf8"));

let anyFail = false;
for (const r of agg.rows) {
  if (!r.netlistHex) {
    console.log(`D=${r.D}: no SAT witness in tested range (${r.note ?? "n/a"}) - nothing to verify.`);
    continue;
  }
  const nl = parseNetlist(Buffer.from(r.netlistHex.slice(2), "hex"), r.nIn, r.nOut);
  let mismatches = 0;
  let rows = 0;
  for (const v of task12.vectors as { input: string; expectedOut: string }[]) {
    const inp = parseInt(v.input, 16) & ((1 << r.nIn) - 1);
    const wantOut = parseInt(v.expectedOut, 16);
    const inpBits = Array.from({ length: r.nIn }, (_, i) => (inp >> i) & 1);
    const outBits = evalCombinational(nl, inpBits);
    for (let k = 0; k < r.nOut; k++) {
      rows++;
      if (outBits[k] !== ((wantOut >> k) & 1)) mismatches++;
    }
  }
  const depthWithBuffers = circuitDepth(nl);
  const report = computeCost(nl, { gasFixed: 43783, gasPerGate: 1952 });
  const qBuffered = computeQ(task12.Cref, report.fabx.withBuffers.C);
  const Araw = nl.gates.length, draw = Math.max(depthWithBuffers - 2, 1);
  const Craw = Araw * draw ** 3;
  const qRaw = computeQ(task12.Cref, Craw);

  const ok = mismatches === 0
    && nl.gates.length === r.reachable_gates + 2 * r.nOut
    && depthWithBuffers - 2 === r.true_depth
    && report.fabx.withBuffers.C === r.C_with_buffers
    && (r.C_raw == null || Craw === r.C_raw);

  console.log(`\nD=${r.D}: exported gates=${nl.gates.length} depth(with buf)=${depthWithBuffers} mismatches=${mismatches}/${rows}`);
  console.log(`  buffered: A=${report.fabx.withBuffers.A} d=${report.fabx.withBuffers.d} C=${report.fabx.withBuffers.C} q=${qBuffered.toFixed(3)} (python said C=${r.C_with_buffers})`);
  console.log(`  raw:      A=${Araw} d=${draw} C=${Craw} q=${qRaw.toFixed(3)} (python said C=${r.C_raw})`);
  console.log(`  beats #796 buffered (10976)? ${report.fabx.withBuffers.C < 10976}   beats #796 raw (3000)? ${Craw < 3000}`);
  console.log(`  -> ${ok ? "CONFIRMED" : "MISMATCH vs python - DO NOT TRUST"}`);
  if (!ok) anyFail = true;
}

if (anyFail) {
  console.error("\nAt least one result did NOT independently verify. Do not report these as proven.");
  process.exit(1);
}
console.log("\nAll SAT witnesses independently confirmed by a separate implementation.");
