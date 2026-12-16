// Step 4 (independent verification) of the GC-012 #796 challenge: re-checks every SAT witness
// in results.json (produced by sat_depth_bounded.py) with a SEPARATE implementation -
// packages/core's own TypeScript parse()/evalCombinational()/computeCost(), not the Python
// CNF-extraction code path. A bug in the Python encoding/extraction would have to independently
// also exist in this unrelated TypeScript engine to slip through both.
//
// Run: npx tsx research/gc012-796/verify-results.ts
import { readFileSync } from "node:fs";
import { parse as parseNetlist, evalCombinational, circuitDepth, computeCost, computeQ } from "../../packages/core/src/index.js";

const tasks = JSON.parse(readFileSync("packages/core/scripts/tasks.json", "utf8"));
const task12 = tasks.tasks.find((t: any) => t.id === 12);
const results = JSON.parse(readFileSync("research/gc012-796/results.json", "utf8"));

let anyFail = false;
for (const r of results) {
  if (!r.netlistHex) {
    console.log(`D=${r.D}: no SAT witness (${r.status ?? "n/a"}) - nothing to verify.`);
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
  const depth = circuitDepth(nl);
  const report = computeCost(nl, { gasFixed: 43783, gasPerGate: 1952 });
  const q = computeQ(task12.Cref, report.fabx.withBuffers.C);
  const ok = mismatches === 0 && nl.gates.length === r.reachable_gates + 2 * r.nOut && depth - 2 === r.true_depth
    && report.fabx.withBuffers.C === r.C_with_buffers;
  console.log(
    `D=${r.D}: gates(exported)=${nl.gates.length} depth(with buf)=${depth} mismatches=${mismatches}/${rows} ` +
    `C=${report.fabx.withBuffers.C} (python said ${r.C_with_buffers}) q=${q.toFixed(3)} -> ${ok ? "CONFIRMED" : "MISMATCH vs python - DO NOT TRUST"}`
  );
  if (!ok) anyFail = true;
}

if (anyFail) {
  console.error("\nAt least one result did NOT independently verify. Do not report these as proven.");
  process.exit(1);
}
console.log("\nAll SAT witnesses independently confirmed by a separate implementation.");
