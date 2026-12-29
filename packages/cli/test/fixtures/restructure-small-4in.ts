// Replaces small-4in.optimized.json with an equivalent circuit of a DIFFERENT structure (the old file was
// dedupe(original), identical to it). Each output is re-synthesized on its own with optimize(area), the
// results are merged with shared NAND gates, and the outputs are put last (two NANDs per output if needed).
// The merged circuit must be equivalent to the original, or the script stops.
//   node_modules/.bin/tsx packages/cli/test/fixtures/restructure-small-4in.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, serialize, exhaustiveTruthTable, fromRows, optimize, checkEquivalence, type Netlist, type NandGate } from "../../../core/src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const orig = JSON.parse(readFileSync(join(here, "small-4in.original.json"), "utf8"));
const original = parse(Uint8Array.from(Buffer.from(orig.netlistHex.replace(/^0x/, ""), "hex")), orig.nIn, orig.nOut);
const nIn = original.nIn;
const nOut = original.nOut;
const rows = exhaustiveTruthTable(original); // rows[x][k] = output k at input x

const gates: NandGate[] = [];
const memo = new Map<string, number>();
const nand = (a: number, b: number): number => {
  const [x, y] = a <= b ? [a, b] : [b, a];
  const key = `${x},${y}`;
  const known = memo.get(key);
  if (known !== undefined) return known;
  gates.push({ kind: "NAND", a: x, b: y });
  const sig = 2 + nIn + gates.length - 1;
  memo.set(key, sig);
  return sig;
};

const outSigs: number[] = [];
for (let k = 0; k < nOut; k++) {
  const tt = fromRows(rows.map((r) => r[k]));
  const cone = optimize(nIn, tt, "area").netlist;
  // map the cone's signals into the merged netlist
  const sig = new Map<number, number>();
  for (let s = 0; s < 2 + nIn; s++) sig.set(s, s);
  cone.gates.forEach((g, i) => {
    if (g.kind !== "NAND") throw new Error("cone is not NAND-only");
    const a = sig.get(g.a)!;
    const b = sig.get(g.b)!;
    sig.set(2 + nIn + i, nand(a, b));
  });
  outSigs.push(sig.get(cone.gates.length ? 2 + nIn + cone.gates.length - 1 : cone.nIn + 1)!);
}

// Outputs must be the last nOut signals, in order. If no gate reads an output, move the output gates to the
// end (no extra gates). Otherwise invert each output and invert again (two NANDs per output).
const outSet = new Set(outSigs);
const readsOutput = gates.some((g) => outSet.has(g.a) || outSet.has(g.b));
if (!readsOutput) {
  const isOut = (sig: number) => sig >= 2 + nIn && outSet.has(sig);
  const order: number[] = []; // old signal numbers of gates, in the new order
  gates.forEach((_, i) => { if (!outSet.has(2 + nIn + i)) order.push(2 + nIn + i); });
  for (const s of outSigs) order.push(s);
  const remap = new Map<number, number>();
  for (let s = 0; s < 2 + nIn; s++) remap.set(s, s);
  order.forEach((old, i) => remap.set(old, 2 + nIn + i));
  const moved: NandGate[] = order.map((old) => {
    const g = gates[old - 2 - nIn];
    return { kind: "NAND", a: remap.get(g.a)!, b: remap.get(g.b)! };
  });
  gates.length = 0;
  gates.push(...moved);
  void isOut;
} else {
  const inv = outSigs.map((s) => nand(s, s));
  const outs = inv.map((i) => { gates.push({ kind: "NAND", a: i, b: i }); return 2 + nIn + gates.length - 1; });
  void outs;
}
const merged: Netlist = { nIn, nOut, gates };
const eq = checkEquivalence(original, merged);
if (!eq.equivalent) throw new Error("restructured circuit is not equivalent to the original");
const hex = "0x" + Buffer.from(serialize(merged)).toString("hex");
writeFileSync(join(here, "small-4in.optimized.json"), JSON.stringify({ nIn, nOut, netlistHex: hex }, null, 2) + "\n");
const last = merged.gates.length - 1;
const g = merged.gates[last];
const newA = g.a === 2 ? 3 : 2;
const tampered: Netlist = { ...merged, gates: merged.gates.map((x) => ({ ...x })) };
tampered.gates[last] = { ...g, a: newA };
writeFileSync(join(here, "small-4in.tampered.json"), JSON.stringify({ nIn, nOut, netlistHex: "0x" + Buffer.from(serialize(tampered)).toString("hex") }, null, 2) + "\n");
console.log(`small-4in: original gates=${original.gates.length}, restructured gates=${merged.gates.length}, equivalent=${eq.equivalent} (${eq.method})`);
