// Regenerates the forge verify fixtures from the committed fourier39 netlists.
//   node_modules/.bin/tsx packages/cli/test/fixtures/generate.ts
// For each chosen netlist: <id>.original.json is the netlist itself, <id>.optimized.json is
// dedupe()'s output, and <id>.tampered.json is that output with its output gate's first input changed.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, serialize, dedupe, type Netlist } from "../../../core/src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "../../../../benchmarks/fourier39/netlists");
const CHOSEN: { id: string; file: string }[] = [
  { id: "small-4in", file: "xlayer-0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-3968.json" },
  { id: "small-6in", file: "xlayer-0x7f2d3131a76d9aefb49f44657da6e1acac334687-49.json" },
  { id: "medium-9in", file: "xlayer-0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-6082.json" },
];

function hexOf(nl: Netlist): string {
  return "0x" + Buffer.from(serialize(nl)).toString("hex");
}

for (const { id, file } of CHOSEN) {
  const rec = JSON.parse(readFileSync(join(src, file), "utf8"));
  const original = parse(Uint8Array.from(Buffer.from(rec.netlistHex.replace(/^0x/, ""), "hex")), rec.nIn, rec.nOut);
  const optimized = dedupe(original).netlist;
  const write = (name: string, nl: Netlist) =>
    writeFileSync(join(here, `${id}.${name}.json`), JSON.stringify({ nIn: nl.nIn, nOut: nl.nOut, netlistHex: hexOf(nl) }, null, 2) + "\n");
  write("original", original);
  write("optimized", optimized);
  // tamper: change the output gate's first input to a different earlier signal
  const tampered: Netlist = { ...optimized, gates: optimized.gates.map((g) => ({ ...g })) };
  const last = tampered.gates.length - 1;
  const g = tampered.gates[last];
  if (g.kind !== "NAND") throw new Error(`${id}: output gate is not NAND`);
  const newA = g.a === 2 ? 3 : 2;
  tampered.gates[last] = { ...g, a: newA };
  write("tampered", tampered);
  console.log(`${id}: gates original=${original.gates.length} optimized=${optimized.gates.length} tampered output gate a ${g.a} -> ${newA}`);
}
