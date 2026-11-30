// Validates the structural-certificate approach (packages/core's certificate.ts +
// verify-certificate.ts) against every real on-chain netlist already saved under netlists/ -
// dedupe() is deterministic, so re-running it here reproduces exactly what run.ts/verify-strong.ts
// already computed, no chain access needed. For circuits #3 (0x832000...80fc) and #9
// (0xb99c7388...29aa) - the two still-unproven-by-SAT circuits, both of whose "after" netlist came
// from dedupe() alone - a passing certificate is a genuine linear-time equivalence proof and gets
// written back into raw-results.json in place of their "still not proven" status.
//
// Run: npx tsx benchmarks/fourier39/verify-certificates.ts
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseNetlist, dedupe, checkCertificate } from "../../packages/core/src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const NETLIST_DIR = join(__dirname, "netlists");

const TARGETS_TO_PROMOTE = [
  { processor: "0x832000e803885c572fa4ce0bf488ab9946b880fc", circuitId: 3 },
  { processor: "0xb99c7388b6426367e496e902174a631f640729aa", circuitId: 9 },
];

interface CircuitResult {
  processor: string; circuitId: number;
  equivalent: boolean | null; equivMethod: string; [k: string]: unknown;
}

function main() {
  const files = readdirSync(NETLIST_DIR).filter((f) => f.endsWith(".json"));
  console.log(`checking ${files.length} saved netlists...\n`);

  let passed = 0;
  const failures: string[] = [];
  const toPromote: { processor: string; circuitId: number }[] = [];

  for (const file of files) {
    const nd = JSON.parse(readFileSync(join(NETLIST_DIR, file), "utf8"));
    const original = parseNetlist(Buffer.from(nd.netlistHex.replace(/^0x/, ""), "hex"), nd.nIn, nd.nOut);
    const { netlist: optimized, certificate } = dedupe(original);
    const result = checkCertificate(original, optimized, certificate);
    const label = `${nd.processor} #${nd.circuitId} (nIn=${nd.nIn}, nOut=${nd.nOut}, ${original.gates.length}->${optimized.gates.length} gates)`;
    if (result.valid) {
      passed++;
      console.log(`PASS  ${label}`);
      if (TARGETS_TO_PROMOTE.some((t) => t.processor.toLowerCase() === nd.processor.toLowerCase() && t.circuitId === nd.circuitId)) {
        toPromote.push({ processor: nd.processor, circuitId: nd.circuitId });
      }
    } else {
      failures.push(`${label}: ${result.reason}`);
      console.log(`FAIL  ${label}: ${result.reason}`);
    }
  }

  console.log(`\n${passed}/${files.length} certificates valid.`);
  if (failures.length) {
    console.log("\nFAILURES:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
    return;
  }

  if (toPromote.length) {
    const rawPath = join(__dirname, "raw-results.json");
    const raw: CircuitResult[] = JSON.parse(readFileSync(rawPath, "utf8"));
    for (const t of toPromote) {
      const row = raw.find((r) => r.processor.toLowerCase() === t.processor.toLowerCase() && r.circuitId === t.circuitId);
      if (!row) throw new Error(`no raw-results.json row for ${t.processor}:${t.circuitId}`);
      console.log(`\npromoting #${t.circuitId} (${t.processor}): equivalent ${row.equivalent} -> true`);
      row.equivalent = true;
      row.equivMethod = "structural certificate (independent checker)";
    }
    writeFileSync(rawPath, JSON.stringify(raw, null, 2));
    console.log("wrote raw-results.json");
  }
}

main();
