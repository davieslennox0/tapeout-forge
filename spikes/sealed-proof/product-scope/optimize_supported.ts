// Research: run Forgeout's optimizer on the supported X Layer circuits (read-only inputs).
import { readFileSync } from "node:fs";
import { parse, validate, type Netlist } from "../../../packages/core/src/netlist.ts";
import { fromNetlist, type TruthTable } from "../../../packages/core/src/truthtable.ts";
import { optimize } from "../../../packages/core/src/optimize.ts";
import { dedupe } from "../../../packages/core/src/optimize.ts";

const rows = JSON.parse(readFileSync(process.argv[2], "utf8")) as { key: string; nIn: number; nOut: number; hex: string }[];
let smaller = 0, equal = 0, bigger = 0, failed = 0;
const details: string[] = [];
for (const r of rows) {
  try {
    const bytes = Uint8Array.from(Buffer.from(r.hex, "hex"));
    const nl: Netlist = parse(bytes, r.nIn, r.nOut);
    validate(nl);
    const base = nl.gates.length;
    const tt: TruthTable = fromNetlist(nl, 0);
    const dd = dedupe(nl);
    const ddGates = dd.netlist.gates.length;
    const opt = optimize(r.nIn, tt, "area");
    if (fromNetlist(opt.netlist, 0) !== tt) throw new Error("optimizer output not equivalent");
    const best = Math.min(base, ddGates, opt.gates);
    if (best < base) smaller++; else if (best === base) equal++; else bigger++;
    details.push(`${r.key} nIn=${r.nIn} base=${base} dedupe=${ddGates} optimize=${opt.gates} best=${best}`);
  } catch (e) {
    failed++;
    details.push(`${r.key} FAILED ${(e as Error).message}`);
  }
}
console.log(details.join("\n"));
console.log(`SUMMARY supported=${rows.length} smaller=${smaller} same=${equal} larger=${bigger} failed=${failed}`);
