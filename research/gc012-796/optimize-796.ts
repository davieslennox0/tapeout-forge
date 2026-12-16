// Step 2 of the GC-012 #796 challenge: quick win - run our existing optimizer (per-output,
// independent per output bit, no gate sharing across outputs - same method as
// benchmarks/fourier39/run.ts's perOutputOptimize) on #796 as the input netlist, see if it
// improves on #796's own 24 gates / depth 5.
//
// Run: npx tsx research/gc012-796/optimize-796.ts
import { readFileSync } from "node:fs";
import {
  fromNetlist, optimize, exhaustiveTruthTable, circuitDepth, computeCost, computeQ,
  type Netlist, type Objective,
} from "../../packages/core/src/index.js";
import { fetchNetlist } from "../../packages/chain/src/index.js";

const RPC = "https://rpc.xlayer.tech";
const FAB_TST = "0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6";
const CIRCUIT_ID = 796n;
const OBJECTIVES: Objective[] = ["area", "depth", "balanced", "c"];

function perOutputOptimize(original: Netlist) {
  let totalGates = 0;
  let maxDepth = 0;
  let allVerified = true;
  const perOutput: { k: number; gates: number; depth: number }[] = [];
  for (let k = 0; k < original.nOut; k++) {
    const tt = fromNetlist(original, k);
    let best: { gates: number; depth: number; netlist: Netlist } | null = null;
    for (const obj of OBJECTIVES) {
      const r = optimize(original.nIn, tt, obj);
      if (best === null || r.gates < best.gates || (r.gates === best.gates && r.depth < best.depth)) {
        best = { gates: r.gates, depth: r.depth, netlist: r.netlist };
      }
    }
    const got = exhaustiveTruthTable(best!.netlist).map((row) => row[0]);
    const want: number[] = [];
    for (let x = 0; x < 1 << original.nIn; x++) want.push(Number((tt >> BigInt(x)) & 1n));
    if (JSON.stringify(got) !== JSON.stringify(want)) allVerified = false;
    perOutput.push({ k, gates: best!.gates, depth: best!.depth });
    totalGates += best!.gates;
    maxDepth = Math.max(maxDepth, best!.depth);
  }
  return { gates: totalGates, depth: maxDepth, verified: allVerified, perOutput };
}

async function main() {
  const nl = await fetchNetlist(RPC, FAB_TST, CIRCUIT_ID);
  console.log(`#796: nIn=${nl.nIn} nOut=${nl.nOut} gates=${nl.gates.length} depth=${circuitDepth(nl)}`);

  const po = perOutputOptimize(nl);
  console.log("\nper-output optimize result (independent per output, no gate sharing):");
  for (const r of po.perOutput) console.log(`  output ${r.k}: gates=${r.gates} depth=${r.depth}`);
  console.log(`  TOTAL: gates=${po.gates} depth=${po.depth} verified=${po.verified}`);

  const before = computeCost(nl, { gasFixed: 43783, gasPerGate: 1952 });
  // Build a synthetic Netlist-shaped object just for cost math (gates/depth only matters for C).
  const afterA = po.gates + 2 * nl.nOut;
  const afterD = po.depth + 2;
  const afterC = afterA * afterD ** 3;
  console.log(`\n#796 as-is, with our buffer convention: A=${before.fabx.withBuffers.A} d=${before.fabx.withBuffers.d} C=${before.fabx.withBuffers.C}`);
  console.log(`after per-output optimize, with buffers: A=${afterA} d=${afterD} C=${afterC}`);
  console.log(afterC < before.fabx.withBuffers.C ? "IMPROVED over #796." : "No improvement over #796 (per-output optimize alone doesn't beat it).");
}

main().catch((e) => {
  console.error("ERROR:", e);
  process.exit(1);
});
