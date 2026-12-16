// Dumps #796's raw gate list (operand pairs, in the project's own pool-signal convention) to
// JSON so the Python SAT-encoding injection test (inject_796.py) can fix CNF variables to match
// this exact, already-verified-correct circuit, without re-fetching from chain each time.
//
// Run: npx tsx research/gc012-796/dump-796.ts
import { writeFileSync } from "node:fs";
import { fetchNetlist } from "../../packages/chain/src/index.js";

const RPC = "https://rpc.xlayer.tech";
const FAB_TST = "0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6";
const CIRCUIT_ID = 796n;

async function main() {
  const nl = await fetchNetlist(RPC, FAB_TST, CIRCUIT_ID);
  const gates = nl.gates.map((g) => {
    if (g.kind !== "NAND") throw new Error(`unexpected gate kind ${g.kind} in #796`);
    return [g.a, g.b];
  });
  const out = { nIn: nl.nIn, nOut: nl.nOut, gates };
  writeFileSync("research/gc012-796/796-netlist.json", JSON.stringify(out, null, 2));
  console.log(`wrote research/gc012-796/796-netlist.json: nIn=${nl.nIn} nOut=${nl.nOut} gates=${gates.length}`);
}

main();
