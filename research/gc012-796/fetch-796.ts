// Step 1 of the GC-012 #796 challenge: fetch circuit id=796 from the real FAB_TST PoD processor
// (0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6, confirmed real/FabX-recognized in
// docs/PROCESSOR-EVIDENCE.md - same processor as our own #3968/#4746/#6464 etc. in
// benchmarks/fourier39), check it against GC-012's committed spec (packages/core/scripts/tasks.json,
// task id 12, all 16 input rows), and recompute its cost with OUR exact formula
// (C = (gates + 2*nOut) * (depth + 2)^3, per packages/core/src/cost.ts computeCost/withBuffers).
//
// Run: npx tsx research/gc012-796/fetch-796.ts
import { readFileSync } from "node:fs";
import { evalCombinational, circuitDepth, computeCost, computeQ } from "../../packages/core/src/index.js";
import { fetchNetlist, getCircuitInfo } from "../../packages/chain/src/index.js";

const RPC = "https://rpc.xlayer.tech";
const FAB_TST = "0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6";
const CIRCUIT_ID = 796n;

async function main() {
  const tasks = JSON.parse(readFileSync("packages/core/scripts/tasks.json", "utf8"));
  const task12 = tasks.tasks.find((t: any) => t.id === 12);
  if (!task12) throw new Error("task 12 (GC-012) not found in tasks.json");

  console.log(`Fetching circuit #${CIRCUIT_ID} from FAB_TST (${FAB_TST})...`);
  const info = await getCircuitInfo(RPC, FAB_TST, CIRCUIT_ID);
  console.log("circuitInfo:", info);

  const nl = await fetchNetlist(RPC, FAB_TST, CIRCUIT_ID);
  console.log(`parsed netlist: nIn=${nl.nIn} nOut=${nl.nOut} gates=${nl.gates.length} latches=${nl.gates.filter(g=>g.kind==="LATCH").length}`);

  if (nl.nIn !== task12.nIn || nl.nOut !== task12.nOut) {
    console.log(`SHAPE MISMATCH: #796 is nIn=${nl.nIn}/nOut=${nl.nOut}, GC-012 is nIn=${task12.nIn}/nOut=${task12.nOut}. Cannot be a GC-012 candidate as-is.`);
    process.exit(1);
  }

  let mismatches = 0;
  let rows = 0;
  for (const v of task12.vectors as { input: string; expectedOut: string }[]) {
    const inp = parseInt(v.input, 16) & ((1 << nl.nIn) - 1);
    const wantOut = parseInt(v.expectedOut, 16);
    const inpBits = Array.from({ length: nl.nIn }, (_, i) => (inp >> i) & 1);
    const outBits = evalCombinational(nl, inpBits);
    for (let k = 0; k < nl.nOut; k++) {
      rows++;
      const want = (wantOut >> k) & 1;
      if (outBits[k] !== want) mismatches++;
    }
  }
  console.log(`spec check: ${rows} output-bit comparisons (16 rows x ${nl.nOut} outputs), ${mismatches} mismatches`);
  if (mismatches > 0) {
    console.log("#796 does NOT implement GC-012's spec. Stopping - claim does not hold.");
    process.exit(1);
  }
  console.log("#796 implements GC-012's spec exactly on all vectors.");

  const depth = circuitDepth(nl);
  const report = computeCost(nl, { gasFixed: 43783, gasPerGate: 1952 });
  console.log(`\nraw: gates=${nl.gates.length} depth(no buffers)=${depth}`);
  console.log(`with our buffer convention (2*nOut buffers, +2 depth):`);
  console.log(`  A = ${report.fabx.withBuffers.A}, d = ${report.fabx.withBuffers.d}, C = A*d^3 = ${report.fabx.withBuffers.C}`);
  console.log(`  q (vs Cref=${task12.Cref}) = ${computeQ(task12.Cref, report.fabx.withBuffers.C).toFixed(3)}`);
  console.log(`\nClaimed: 24 NANDs, depth 5, cost 3,000.`);
  console.log(`Our gate/depth reading: gates=${nl.gates.length}, depth(no buf)=${depth}.`);
  console.log(`Our C under our convention: ${report.fabx.withBuffers.C} (claim: 3000). Match: ${report.fabx.withBuffers.C === 3000}`);
}

main().catch((e) => {
  console.error("ERROR:", e);
  process.exit(1);
});
