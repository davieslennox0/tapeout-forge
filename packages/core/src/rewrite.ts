import type { Netlist, NandGate } from "./netlist.js";
import { exactSynthesize, isExactSynthesizable } from "./exact.js";

// Local rewriting over a NAND-only netlist. For a gate g, it looks at cuts of 1 to 3 leaves (signals
// that separate g from the inputs), computes g's function over the cut, and replaces the cone of g
// with the proven-minimum NAND implementation of that function from the exact library, when that
// is smaller. A cone is replaced only if none of its inner gates is used outside it, so nothing
// shared is lost. The caller verifies every result (optimize() checks each candidate).

const MAX_CUT = 3;
const MAX_CUTS_PER_NODE = 16;

/** Gate signal layout: 0 and 1 are constants, 2..2+nIn-1 are inputs, then one signal per gate. */
function gateOf(nl: Netlist, sig: number): NandGate {
  return nl.gates[sig - 2 - nl.nIn] as NandGate;
}

function cutsOf(nl: Netlist, sig: number, memo: Map<number, number[][]>): number[][] {
  if (sig < 2 + nl.nIn) return [[sig]];
  const known = memo.get(sig);
  if (known) return known;
  const g = gateOf(nl, sig);
  const out: number[][] = [[sig]];
  const seen = new Set<string>([String([sig])]);
  for (const x of cutsOf(nl, g.a, memo)) {
    for (const y of cutsOf(nl, g.b, memo)) {
      const u = Array.from(new Set([...x, ...y])).sort((p, q) => p - q);
      const key = String(u);
      if (u.length > MAX_CUT || seen.has(key)) continue;
      seen.add(key);
      out.push(u);
      if (out.length >= MAX_CUTS_PER_NODE) break;
    }
    if (out.length >= MAX_CUTS_PER_NODE) break;
  }
  memo.set(sig, out);
  return out;
}

/** Value of signal `sig` when each leaf in `leafVal` has its value; every path from sig reaches a leaf. */
function evalCone(nl: Netlist, sig: number, leafVal: Map<number, number>, memo: Map<number, number>): number {
  const leaf = leafVal.get(sig);
  if (leaf !== undefined) return leaf;
  if (sig === 0) return 0;
  if (sig === 1) return 1;
  if (sig < 2 + nl.nIn) throw new Error("rewrite: cut does not separate the cone from the inputs");
  const known = memo.get(sig);
  if (known !== undefined) return known;
  const g = gateOf(nl, sig);
  const v = 1 - (evalCone(nl, g.a, leafVal, memo) & evalCone(nl, g.b, leafVal, memo));
  memo.set(sig, v);
  return v;
}

/** Gate signals inside the cone of g above `leaves` (g included). */
function coneOf(nl: Netlist, g: number, leaves: number[]): Set<number> {
  const stop = new Set(leaves);
  const cone = new Set<number>();
  const stack = [g];
  while (stack.length) {
    const s = stack.pop()!;
    if (stop.has(s) || s < 2 + nl.nIn || cone.has(s)) continue;
    cone.add(s);
    const gate = gateOf(nl, s);
    stack.push(gate.a, gate.b);
  }
  return cone;
}

/** Keeps only the gates reachable from `outSig`, emitted in topological order with the output last. */
export function compactNetlist(nIn: number, gates: NandGate[], outSig: number): Netlist {
  const sigOf = new Map<number, number>();
  const out: NandGate[] = [];
  const emit = (s: number): number => {
    if (s < 2 + nIn) return s;
    const known = sigOf.get(s);
    if (known !== undefined) return known;
    const g = gates[s - 2 - nIn];
    const a = emit(g.a);
    const b = emit(g.b);
    out.push({ kind: "NAND", a, b });
    const mapped = 2 + nIn + out.length - 1;
    sigOf.set(s, mapped);
    return mapped;
  };
  if (outSig < 2) throw new Error("compactNetlist: constant output");
  if (outSig < 2 + nIn) {
    // a bare input: append two NANDs so the output is a gate
    const n1 = 2 + nIn + out.length;
    out.push({ kind: "NAND", a: outSig, b: outSig });
    out.push({ kind: "NAND", a: n1, b: n1 });
    return { nIn, nOut: 1, gates: out };
  }
  emit(outSig);
  return { nIn, nOut: 1, gates: out };
}

/** Tries to replace one cone. Returns the rewritten netlist, or null when no replacement saves gates. */
function rewriteOnce(nl: Netlist): Netlist | null {
  const nIn = nl.nIn;
  const outSig = 2 + nIn + nl.gates.length - 1;
  const users = new Map<number, Set<number>>();
  const addUser = (src: number, user: number) => {
    let set = users.get(src);
    if (!set) users.set(src, (set = new Set()));
    set.add(user);
  };
  nl.gates.forEach((g, i) => {
    const s = 2 + nIn + i;
    addUser((g as NandGate).a, s);
    addUser((g as NandGate).b, s);
  });
  addUser(outSig, -1); // the netlist output is a use from outside every cone

  const cutMemo = new Map<number, number[][]>();
  for (let i = 0; i < nl.gates.length; i++) {
    const g = 2 + nIn + i;
    for (const leaves of cutsOf(nl, g, cutMemo)) {
      if (leaves.includes(g) || leaves.length > MAX_CUT || leaves.some((l) => l < 2)) continue;
      const k = leaves.length;
      if (!isExactSynthesizable(k)) continue;
      const cone = coneOf(nl, g, leaves);
      // inner gates (not g) must have every use inside the cone
      let shareable = true;
      for (const v of cone) {
        if (v === g) continue;
        for (const u of users.get(v) ?? []) {
          if (!cone.has(u)) shareable = false;
        }
      }
      if (!shareable || cone.size <= 1) continue;
      // g's function over the cut
      let tt = 0n;
      for (let x = 0; x < 1 << k; x++) {
        const leafVal = new Map<number, number>();
        leaves.forEach((l, j) => leafVal.set(l, (x >> j) & 1));
        if (evalCone(nl, g, leafVal, new Map())) tt |= 1n << BigInt(x);
      }
      const exact = exactSynthesize(k, tt);
      if (exact.gates.length >= cone.size) continue;

      // rebuild: skip the cone's inner gates, put the exact implementation where g was
      const newGates: NandGate[] = [];
      const map = new Map<number, number>([[0, 0], [1, 1]]);
      for (let j = 0; j < nIn; j++) map.set(2 + j, 2 + j);
      for (let j = 0; j < nl.gates.length; j++) {
        const s = 2 + nIn + j;
        if (cone.has(s) && s !== g) continue;
        if (s === g) {
          // the exact netlist's own signals: constants keep their value, inputs map to the cut's
          // leaves, and each of its gates maps to the gate just emitted
          const ex = new Map<number, number>([[0, 0], [1, 1]]);
          for (let t = 0; t < k; t++) ex.set(2 + t, map.get(leaves[t])!);
          for (let t = 0; t < exact.gates.length; t++) {
            const eg = exact.gates[t] as NandGate;
            const a = ex.get(eg.a);
            const b = ex.get(eg.b);
            if (a === undefined || b === undefined) throw new Error("rewrite: unmapped signal in exact netlist");
            newGates.push({ kind: "NAND", a, b });
            ex.set(2 + k + t, 2 + nIn + newGates.length - 1);
          }
          map.set(g, 2 + nIn + newGates.length - 1);
          continue;
        }
        const gate = nl.gates[j] as NandGate;
        newGates.push({ kind: "NAND", a: map.get(gate.a)!, b: map.get(gate.b)! });
        map.set(s, 2 + nIn + newGates.length - 1);
      }
      const result = compactNetlist(nIn, newGates, map.get(outSig)!);
      if (result.gates.length < nl.gates.length) return result;
    }
  }
  return null;
}

/** Repeats local rewriting until no cone can be replaced. Every step only shrinks the netlist. */
export function rewriteExact(nl: Netlist): Netlist {
  if (nl.nOut !== 1 || nl.gates.some((g) => g.kind !== "NAND")) return nl;
  let cur = nl;
  for (let round = 0; round < 1000; round++) {
    const next = rewriteOnce(cur);
    if (!next) break;
    cur = next;
  }
  return cur;
}
