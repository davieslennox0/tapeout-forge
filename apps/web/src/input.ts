// Turns what the user pasted into an optimizer target, and runs the optimizer on it. Pure functions:
// the homepage and the tests call the same code.
import {
  parse as parseNetlist, exhaustiveTruthTable, fromRows, parseHex, optimize, computeCost, checkEquivalence,
  exprToRows, exprToNandNetlist, type Netlist, type Objective,
} from '@forgeout/core';

export type InputFormat = 'expr' | 'csv' | 'hex';

export interface Target {
  nIn: number;
  /** Truth table, when the input defines one (expression, csv, truth-table hex, single-output netlist). */
  tt?: bigint;
  /** The netlist the user pasted, when there was one. Never returned worse than this. */
  before?: Netlist;
  /** The netlist the optimizer must match and may start from (single-output, NAND-only). */
  reference?: Netlist;
  /** A pasted netlist the optimizer cannot improve (several outputs, or gates other than NAND). */
  keepAsIs?: boolean;
}

export interface OptimizedTarget {
  netlist: Netlist;
  /** Why it is unchanged, when it is. */
  note?: string;
}

const GAS = { gasFixed: 43783, gasPerGate: 1952 };

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error('not hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

/** Reads the pasted content in the chosen format. `nin` and `nout` are used for hex only (and csv's nIn). */
export function parseTarget(fmt: InputFormat, content: string, opts: { nin?: number; nout?: number } = {}): Target {
  const text = content.trim();
  if (fmt === 'expr') {
    const { vars, rows } = exprToRows(text);
    if (vars.length === 0) throw new Error('no variables found in expression');
    return { nIn: vars.length, tt: fromRows(rows), reference: exprToNandNetlist(text) };
  }
  if (fmt === 'csv') {
    const rows = text.split(/\r?\n/).filter((l) => l.length > 0).map((l) => (l.trim() === '1' ? 1 : 0));
    const nIn = opts.nin ?? Math.log2(rows.length);
    if (!Number.isInteger(nIn) || rows.length !== 1 << nIn) throw new Error(`csv has ${rows.length} rows; not a power of 2, or doesn't match nIn`);
    return { nIn, tt: fromRows(rows) };
  }
  // hex: a netlist, or a truth table
  const nin = opts.nin;
  if (!nin) throw new Error('nIn is required for hex input');
  const nout = opts.nout ?? 1;
  if (/^0x?[0-9a-fA-F]+$/i.test(text) && text.replace(/^0x/i, '').length > (1 << nin) / 4) {
    try {
      const before = parseNetlist(hexToBytes(text), nin, nout);
      const nandOnly = before.gates.every((g) => g.kind === 'NAND');
      if (before.nOut !== 1 || !nandOnly) return { nIn: nin, before, keepAsIs: true };
      return { nIn: nin, tt: fromRows(exhaustiveTruthTable(before).map((r) => r[0])), before, reference: before };
    } catch {
      /* not a netlist: read it as a truth table */
    }
  }
  return { nIn: nin, tt: parseHex(nin, text) };
}

/** The number the chosen objective ranks by. Lower is better. */
export function score(nl: Netlist, objective: Objective): number {
  const c = computeCost(nl, GAS);
  if (objective === 'area') return c.userGates;
  if (objective === 'depth') return c.depthWithoutBuffers;
  if (objective === 'c') return c.fabx.withBuffers.C;
  return c.userGates + c.depthWithoutBuffers; // balanced
}

/**
 * Runs the optimizer. The reference is passed exactly as the CLI passes it. A pasted netlist is never
 * returned worse than it: if the result scores worse on the objective, the pasted netlist is returned.
 */
export function optimizeTarget(t: Target, objective: Objective, cref?: number): OptimizedTarget {
  if (t.keepAsIs && t.before) {
    return { netlist: t.before, note: 'Several outputs or non-NAND gates: this netlist is shown unchanged.' };
  }
  if (t.tt === undefined) throw new Error('no truth table');
  const result = optimize(t.nIn, t.tt, objective, { cref, reference: t.reference });
  if (t.before) {
    const eq = checkEquivalence(t.before, result.netlist);
    if (!eq.equivalent) throw new Error('the optimized netlist is not equivalent to the pasted one');
    if (score(t.before, objective) < score(result.netlist, objective)) {
      return { netlist: t.before, note: 'The pasted netlist is already better on this objective, so it is shown unchanged.' };
    }
  }
  return { netlist: result.netlist };
}
