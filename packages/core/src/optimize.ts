import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync, unlinkSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Netlist, Gate, NandGate } from "./netlist.js";
import { NetlistError } from "./netlist.js";
import type { DedupeCertificate } from "./certificate.js";
import type { TruthTable } from "./truthtable.js";
import { exactSynthesize, EXACT_SYNTHESIS_MAX_INPUTS } from "./exact.js";
import { circuitDepth, structuralHash } from "./aig.js";
import { checkEquivalence } from "./equivalence.js";
import { exhaustiveTruthTable } from "./simulate.js";
import { rewriteExact } from "./rewrite.js";

export type Objective = "area" | "depth" | "balanced" | "c";

/** BUILD.md 1c.2's target metric: C under the WITH-BUFFERS convention (2 extra NAND buffers appended per single output, +2 depth), matching cost.ts's fabx.withBuffers for a single-output netlist (bufferGates=2). */
export function bufferedC(gates: number, depth: number): number {
  return computeC(gates + 2, depth + 2);
}

/**
 * BUILD.md 1c.2: "Run ABC area and delay flows plus our own rewriting, keep
 * the best by C." Never required (BUILD.md 1.5) - returns [] if yosys-abc or
 * python3 are missing, or anything about the round-trip fails. NEVER trusted
 * directly: every returned netlist is re-verified by the caller against a
 * known-correct netlist via checkEquivalence before being used (BUILD.md
 * 1b.1's "NEVER trust ABC output" rule, re-affirmed in 1c.0).
 */
function isAbcOnPath(): boolean {
  try {
    execFileSync("which", ["yosys-abc"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function tryAbcCandidates(nl: Netlist): Netlist[] {
  if (nl.nOut !== 1) return []; // abc_map.py only handles the single-output case optimize() builds
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "forge-abc-"));
    const inPath = join(dir, "in.json");
    const outPath = join(dir, "out.json");
    writeFileSync(inPath, JSON.stringify({ nIn: nl.nIn, gates: nl.gates.map((g) => (g as NandGate)) }));
    // The npm bundle ships abc_map.py and nand.genlib in ./data next to the bundle; from a clone
    // they are in packages/core/scripts. The script finds nand.genlib next to itself.
    const here = dirname(fileURLToPath(import.meta.url));
    const bundled = join(here, "data", "abc_map.py");
    const scriptPath = existsSync(bundled) ? bundled : join(here, "..", "scripts", "abc_map.py");
    execFileSync("python3", [scriptPath, inPath, outPath], { stdio: "ignore", timeout: 30_000 });
    const raw = JSON.parse(readFileSync(outPath, "utf8")) as { flow: string; netlist: { nIn: number; gates: { a: number; b: number }[] } }[];
    return raw.map((r) => ({
      nIn: r.netlist.nIn,
      nOut: 1,
      gates: r.netlist.gates.map((g): NandGate => ({ kind: "NAND", a: g.a, b: g.b })),
    }));
  } catch {
    return [];
  } finally {
    if (dir) {
      try {
        unlinkSync(join(dir, "in.json"));
        unlinkSync(join(dir, "out.json"));
      } catch {
        /* best-effort cleanup */
      }
    }
  }
}

interface BuildCtx {
  nl: NandGate[];
  memo: Map<string, number>;
  nInTotal: number;
}

/**
 * Permutes tt's bits ONCE so that, from then on, bit position i of the
 * (possibly further cofactored) table always means global variable
 * `order[i]` - establishing the invariant synthesizeWithOrder's recursive
 * shift/mask cofactor split (which always strips the CURRENT top bit)
 * relies on. Without this, decomposing on a non-identity order silently
 * split the wrong bit (always the raw top bit, regardless of what `order`
 * said), which a fuzz test caught producing a genuinely wrong circuit.
 */
function permuteBits(tt: TruthTable, nIn: number, order: number[]): TruthTable {
  const width = 1 << nIn;
  let out = 0n;
  for (let p = 0; p < width; p++) {
    let x = 0;
    for (let i = 0; i < nIn; i++) if ((p >> i) & 1) x |= 1 << order[i];
    if ((tt >> BigInt(x)) & 1n) out |= 1n << BigInt(p);
  }
  return out;
}

function spliceExactSubcircuit(ctx: BuildCtx, sub: Netlist, n: number, order: number[]): number {
  const localToGlobal = new Map<number, number>();
  localToGlobal.set(0, 0);
  localToGlobal.set(1, 1);
  // Local input i of exact.ts's sub-circuit is, by the permutation invariant
  // above, global variable order[i] - NOT global input i directly.
  for (let i = 0; i < n; i++) localToGlobal.set(2 + i, 2 + order[i]);
  for (let i = 0; i < sub.gates.length; i++) {
    const g = sub.gates[i];
    if (g.kind !== "NAND") throw new NetlistError("exact.ts only returns NAND gates");
    const a = localToGlobal.get(g.a)!;
    const b = localToGlobal.get(g.b)!;
    const globalSignal = 2 + ctx.nInTotal + ctx.nl.length;
    ctx.nl.push({ kind: "NAND", a, b });
    localToGlobal.set(2 + n + i, globalSignal);
  }
  if (sub.gates.length === 0) {
    // target was already a base signal - exactSynthesize() itself always emits
    // >=1 gate (its own 2-gate buffer fallback), so this branch is unreachable
    // in practice; kept defensive rather than silently wrong.
    throw new NetlistError("spliceExactSubcircuit: unexpected empty sub-circuit");
  }
  return localToGlobal.get(2 + n + sub.gates.length - 1)!;
}

function nandGate(ctx: BuildCtx, a: number, b: number): number {
  const sig = 2 + ctx.nInTotal + ctx.nl.length;
  ctx.nl.push({ kind: "NAND", a, b });
  return sig;
}

/**
 * Shannon/cofactor decomposition on variable order `order` (a permutation of
 * 0..nIn-1 - `order[0]` is decomposed first, i.e. becomes the OUTERMOST mux
 * select). Bottoms out at exact.ts (proven minimum DEPTH) once <=
 * EXACT_SYNTHESIS_MAX_INPUTS variables remain. Identical cofactors (by
 * (remaining-count, truth-table) - see note below) are memoized and their
 * signal reused, which is where real gate sharing comes from for larger
 * functions; this is the "rewriting" BUILD.md 1.5 asks for.
 *
 * CALLER MUST pre-permute `tt` via permuteBits(tt, order.length, order)
 * before the first call (optimize() does this) - this function's recursive
 * shift/mask cofactor split assumes bit position i already means global
 * variable order[i], established once at the top, not re-derived here.
 *
 * NOTE: memoization is sound only because decomposition always strips the
 * CURRENT LAST-remaining variable in `order` - so a given (remaining-count,
 * tt) pair always depends on exactly the same fixed variable set regardless
 * of which branch reached it.
 */
function synthesizeWithOrder(ctx: BuildCtx, order: number[], tt: TruthTable): number {
  const n = order.length;
  const key = `${n}:${tt.toString()}`;
  const cached = ctx.memo.get(key);
  if (cached !== undefined) return cached;

  let result: number;
  if (n <= EXACT_SYNTHESIS_MAX_INPUTS) {
    const sub = exactSynthesize(n, tt);
    result = spliceExactSubcircuit(ctx, sub, n, order);
  } else {
    const half = 1 << (n - 1);
    const mask = (1n << BigInt(half)) - 1n;
    const f0 = tt & mask;
    const f1 = (tt >> BigInt(half)) & mask;
    const subOrder = order.slice(0, n - 1);
    if (f0 === f1) {
      // Function doesn't depend on this variable - skip the mux entirely.
      result = synthesizeWithOrder(ctx, subOrder, f0);
    } else {
      const s0 = synthesizeWithOrder(ctx, subOrder, f0);
      const s1 = synthesizeWithOrder(ctx, subOrder, f1);
      const selSignal = 2 + order[n - 1];
      // Standard 4-NAND multiplexer: out = sel'.f0 + sel.f1
      const nsel = nandGate(ctx, selSignal, selSignal);
      const t1 = nandGate(ctx, selSignal, s1);
      const t2 = nandGate(ctx, nsel, s0);
      result = nandGate(ctx, t1, t2);
    }
  }
  ctx.memo.set(key, result);
  return result;
}

function finalize(ctx: BuildCtx, nIn: number, outSig: number): Netlist {
  const lastGateSignal = 2 + nIn + ctx.nl.length - 1;
  if (ctx.nl.length > 0 && outSig === lastGateSignal) {
    return { nIn, nOut: 1, gates: ctx.nl };
  }
  // outSig is a base signal or an earlier (shared/memoized) gate - append a
  // double-negation buffer so "output = last gate" still holds.
  const n1 = nandGate(ctx, outSig, outSig);
  nandGate(ctx, n1, n1);
  return { nIn, nOut: 1, gates: ctx.nl };
}

export interface DedupeResult {
  netlist: Netlist;
  certificate: DedupeCertificate;
}

/** Strips structurally-redundant NAND gates (same canonical (a,b) pair as an earlier gate) and renumbers signals densely. Depth-neutral, strictly gate-count-reducing. Also returns a certificate (certificate.ts) that an independent checker (verify-certificate.ts) can use to prove the result is equivalent in linear time, without SAT. */
export function dedupe(nl: Netlist): DedupeResult {
  const { canonical } = structuralHash(nl);
  const keep: number[] = []; // original gate indices to keep, in order
  for (let i = 0; i < nl.gates.length; i++) {
    const ownSignal = 2 + nl.nIn + i;
    if (canonical.get(ownSignal) === ownSignal) keep.push(i);
  }
  const remap = new Map<number, number>();
  for (let i = 0; i <= 1 + nl.nIn; i++) remap.set(i, i);
  keep.forEach((origIdx, newIdx) => {
    const origSignal = 2 + nl.nIn + origIdx;
    remap.set(origSignal, 2 + nl.nIn + newIdx);
  });
  // Non-canonical (removed) gates' signals must resolve through canonical -> remap too.
  for (let i = 0; i < nl.gates.length; i++) {
    const ownSignal = 2 + nl.nIn + i;
    if (!remap.has(ownSignal)) remap.set(ownSignal, remap.get(canonical.get(ownSignal)!)!);
  }
  const kept: Gate[] = keep.map((origIdx) => {
    const g = nl.gates[origIdx] as NandGate;
    return { kind: "NAND", a: remap.get(g.a)!, b: remap.get(g.b)! };
  });

  // Output signals must be the LAST nOut gates post-dedup (netlist.ts's
  // convention). Check whether they already landed there in order; if not,
  // append fresh double-negation buffers (correct in all cases, including
  // two outputs that happen to be equal - each still needs its own slot).
  const firstOutOrig = 2 + nl.nIn + (nl.gates.length - nl.nOut);
  const outSignals: number[] = [];
  for (let k = 0; k < nl.nOut; k++) outSignals.push(remap.get(firstOutOrig + k)!);

  const trailingStart = 2 + nl.nIn + kept.length - nl.nOut;
  const alreadyTrailing = kept.length >= nl.nOut && outSignals.every((sig, k) => sig === trailingStart + k);

  // BUG FIX (found via benchmarks/fourier39 against a real on-chain nOut=4 circuit, 2026-11-18):
  // pushing each output's (NOT, NOT) pair back-to-back put only the LAST floor(nOut/2)-ish
  // outputs' own second-NOT gates in the final "last nOut gates" trailing window - the others'
  // designated output slots were actually some OTHER output's first-NOT buffer, silently
  // computing the wrong function whenever nOut>1 and dedup needed this fallback at all (every
  // nOut=1 case, and every nOut>1 case that happened to already land trailing, hid this). Fixed
  // by pushing all first-NOT buffers first, then all second-NOT buffers last, so the trailing
  // nOut gates are exactly one second-NOT per output, in order.
  const gates: Gate[] = [...kept];
  if (!alreadyTrailing) {
    const firstNot: number[] = [];
    for (const sig of outSignals) {
      const n1 = 2 + nl.nIn + gates.length;
      gates.push({ kind: "NAND", a: sig, b: sig });
      firstNot.push(n1);
    }
    for (const n1 of firstNot) {
      gates.push({ kind: "NAND", a: n1, b: n1 });
    }
  }
  const optimized: Netlist = { nIn: nl.nIn, nOut: nl.nOut, gates };

  // Certificate: for every ORIGINAL gate, the signal in `optimized` that is its DIRECT structural
  // match (always a real one-step NAND(a,b) correspondence - never the output's buffered final
  // signal, which can sit 2 gates further down the chain when the !alreadyTrailing branch above
  // ran). verify-certificate.ts's checker independently re-derives that the buffer chain (if any)
  // really connects this direct match to the real output signal - gateMap itself stays honest
  // about what it actually is.
  const gateMap: number[] = [];
  for (let i = 0; i < nl.gates.length; i++) gateMap.push(remap.get(2 + nl.nIn + i)!);

  return { netlist: optimized, certificate: { nIn: nl.nIn, nOut: nl.nOut, gateMap } };
}

/**
 * If `tt` is EXACTLY a constant or a single input literal (no actual logic
 * needed - a pure wire), returns a minimal 2-gate double-negation buffer
 * netlist directly, bypassing Shannon decomposition entirely. Without this,
 * optimize() would decompose on every variable down to exact.ts's base case
 * even for a bare pass-through output, building a full mux tree (8+ gates)
 * for what should cost ~2 - a real inefficiency this caught in step 1.10's
 * FabX replay (GC-025, a bit-reverser, whose outputs are bare input
 * literals), not a cosmetic one.
 */
function literalNetlistIfTrivial(nIn: number, tt: TruthTable): Netlist | null {
  const width = 1 << nIn;
  const fullMask = (1n << BigInt(width)) - 1n;
  const bufferFrom = (baseSignal: number): Netlist => ({
    nIn,
    nOut: 1,
    gates: [
      { kind: "NAND", a: baseSignal, b: baseSignal },
      { kind: "NAND", a: 2 + nIn, b: 2 + nIn },
    ],
  });
  if (tt === 0n) return bufferFrom(0);
  if (tt === fullMask) return bufferFrom(1);
  for (let i = 0; i < nIn; i++) {
    let v = 0n;
    for (let x = 0; x < width; x++) if ((x >> i) & 1) v |= 1n << BigInt(x);
    if (tt === v) return bufferFrom(2 + i);
  }
  return null;
}

/** C = A . max(d,1)^3, A = g + 6s (BUILD.md section 3 / FabX cost formula). s=0 here (combinational only). */
export function computeC(gates: number, depth: number, latches = 0): number {
  const A = gates + 6 * latches;
  return A * Math.max(depth, 1) ** 3;
}

export interface OptimizeResult {
  netlist: Netlist;
  objective: Objective;
  gates: number;
  depth: number;
  c?: number;
  metCref4xCap: boolean | null; // null if no cref given
}

export interface OptimizeOptions {
  cref?: number;
  /**
   * The netlist the caller wants improved (single output, NAND-only). It is always a candidate, so
   * the result is never worse than it on the chosen objective. Every candidate must be equivalent
   * to it (checkEquivalence) or it is dropped; the reference itself must match the truth table.
   */
  reference?: Netlist;
  /** Extra single-output candidates built by the caller (e.g. from an expression). Same rules as `reference`. */
  seeds?: Netlist[];
}

/**
 * Synthesizes a single-output combinational netlist for `tt` over `nIn` inputs.
 * Candidates: Shannon synthesis under every variable order (all n! orders for n <= 4, the natural
 * and reversed orders otherwise), each deduped; the trivial literal if the function is one; the
 * caller's `reference` and `seeds`, each deduped. Every candidate must pass checkEquivalence against
 * the reference (or against the synthesized netlist when there is no reference), or it is dropped.
 * The result is the best candidate for the objective. If `cref` is given and a candidate already
 * reaches C <= cref/4 (the FabX q-cap), further synthesis orders are skipped (BUILD.md 1.5).
 */
export function optimize(
  nIn: number,
  tt: TruthTable,
  objective: Objective = "balanced",
  opts?: OptimizeOptions
): OptimizeResult {
  if (nIn > 20) throw new NetlistError("optimize: nIn > 20 impractical for exhaustive truth tables");

  const ref = opts?.reference && opts.reference.nIn === nIn && opts.reference.nOut === 1 ? opts.reference : undefined;
  const cap = opts?.cref !== undefined ? opts.cref / 4 : undefined;

  const pool: Netlist[] = [];
  for (const order of variableOrders(nIn)) {
    const ctx: BuildCtx = { nl: [], memo: new Map(), nInTotal: nIn };
    const outSig = synthesizeWithOrder(ctx, order, permuteBits(tt, nIn, order));
    const deduped = dedupe(finalize(ctx, nIn, outSig)).netlist;
    pool.push(deduped);
    if (cap !== undefined && computeC(deduped.gates.length, circuitDepth(deduped)) <= cap) break;
  }
  const trivial = literalNetlistIfTrivial(nIn, tt);
  if (trivial) pool.push(trivial);
  if (ref) pool.push(ref, dedupe(ref).netlist);
  for (const seed of opts?.seeds ?? []) {
    if (seed.nIn === nIn && seed.nOut === 1) pool.push(seed, dedupe(seed).netlist);
  }

  const spec = ref ?? pool[0];
  if (!matchesTruthTable(spec, tt, nIn)) {
    throw new NetlistError("optimize: the reference netlist does not match the truth table");
  }

  // Collect the distinct candidates first; each one is checked against the spec before it can be
  // returned. Identical netlists (e.g. a rewrite that changed nothing) are collected once.
  const seenKeys = new Set<string>();
  const unverified: { netlist: Netlist; gates: number; depth: number; c: number }[] = [];
  const add = (nl: Netlist) => {
    const key = `${nl.nIn}/${nl.nOut}/${JSON.stringify(nl.gates)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const gates = nl.gates.length;
    const depth = circuitDepth(nl);
    unverified.push({ netlist: nl, gates, depth, c: computeC(gates, depth) });
  };
  // local rewriting (exact 1-3 input cones) of every candidate, added as its own candidate
  for (const nl of [...pool]) pool.push(rewriteExact(nl));
  for (const nl of pool) add(nl);

  // BUILD.md 1c.2: also try ABC (optional, never required) on our own synthesized netlist. Its
  // results are checked against the spec like every other candidate, and added, not substituted.
  if (isAbcOnPath()) {
    for (const abcNl of tryAbcCandidates(pool[0])) add(abcNl);
  }

  // The exhaustive check is the expensive part at 14+ inputs, so candidates are checked in order of
  // the objective, best first, and the first one that passes is returned. That is the same choice
  // as taking the best of all verified candidates, because the best candidate for any objective is
  // never dominated (gates, depth, and the buffered C all grow with gates and depth).
  const score = (c: { gates: number; depth: number }): number => {
    if (objective === "area") return c.gates;
    if (objective === "depth") return c.depth;
    if (objective === "c") return bufferedC(c.gates, c.depth);
    return c.gates + c.depth; // balanced
  };
  unverified.sort((x, y) => score(x) - score(y) || x.depth - y.depth);
  let best: (typeof unverified)[number] | undefined;
  for (const cand of unverified) {
    let ok = false;
    try {
      ok = checkEquivalence(cand.netlist, spec).equivalent;
    } catch {
      ok = false;
    }
    if (ok) {
      best = cand;
      break;
    }
  }
  if (!best) throw new NetlistError("optimize: no candidate passed the equivalence check");

  return {
    netlist: best.netlist,
    objective,
    gates: best.gates,
    depth: best.depth,
    c: best.c,
    metCref4xCap: opts?.cref !== undefined ? best.c <= opts.cref / 4 : null,
  };
}

/** Variable orders to synthesize under: all n! for n <= 4, else the natural and reversed orders. */
function variableOrders(nIn: number): number[][] {
  const identity = Array.from({ length: nIn }, (_, i) => i);
  if (nIn > 4) return [identity, [...identity].reverse()];
  const out: number[][] = [];
  const build = (prefix: number[], rest: number[]) => {
    if (rest.length === 0) {
      out.push(prefix);
      return;
    }
    for (let i = 0; i < rest.length; i++) build([...prefix, rest[i]], rest.filter((_, j) => j !== i));
  };
  build([], identity);
  return out;
}

/** True when nl's single output equals tt on every row (exhaustive). */
function matchesTruthTable(nl: Netlist, tt: TruthTable, nIn: number): boolean {
  const rows = exhaustiveTruthTable(nl);
  for (let x = 0; x < 1 << nIn; x++) {
    if (rows[x][0] !== Number((tt >> BigInt(x)) & 1n)) return false;
  }
  return true;
}
