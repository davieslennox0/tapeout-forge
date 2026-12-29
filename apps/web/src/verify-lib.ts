// Pure verification logic for the Verify page. No DOM, so the tests can run it in Node.
// Mirrors `forgeout verify` (packages/cli): same input forms, same limits, same messages.
import { parse, evalCombinational, checkEquivalence, type Netlist } from '@forgeout/core';

export const VERIFY_MAX_INPUTS = 20;

export class VerifyInputError extends Error {}

export interface NetlistText { text: string; nIn?: number; nOut?: number }

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new VerifyInputError('netlist is not an even-length hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

/** Reads a netlist from JSON {netlistHex,nIn,nOut} or from hex text (then nIn and nOut are required). */
export function readNetlist(label: string, input: NetlistText): Netlist {
  const trimmed = input.text.trim();
  if (trimmed.length === 0) throw new VerifyInputError(`${label}: paste a netlist`);
  let hex: string;
  let nIn: unknown;
  let nOut: unknown;
  if (trimmed.startsWith('{')) {
    let rec: any;
    try {
      rec = JSON.parse(trimmed);
    } catch {
      throw new VerifyInputError(`${label}: not valid JSON`);
    }
    if (typeof rec.netlistHex !== 'string') throw new VerifyInputError(`${label}: netlistHex must be a string`);
    hex = rec.netlistHex;
    nIn = rec.nIn;
    nOut = rec.nOut;
  } else {
    if (input.nIn === undefined || input.nOut === undefined) {
      throw new VerifyInputError(`${label}: a hex netlist needs nIn and nOut`);
    }
    hex = trimmed;
    nIn = input.nIn;
    nOut = input.nOut;
  }
  if (!Number.isInteger(nIn) || (nIn as number) < 0) throw new VerifyInputError(`${label}: nIn must be a non-negative integer`);
  if (!Number.isInteger(nOut) || (nOut as number) < 1) throw new VerifyInputError(`${label}: nOut must be a positive integer`);
  try {
    return parse(hexToBytes(hex), nIn as number, nOut as number);
  } catch (e) {
    throw new VerifyInputError(`${label}: ${(e as Error).message}`);
  }
}

/** The limits from the CLI: NAND-only and at most 20 inputs. Several outputs are allowed. */
export function checkLimits(label: string, nl: Netlist): void {
  const bad = nl.gates.find((g) => g.kind !== 'NAND');
  if (bad) {
    throw new VerifyInputError(`not supported: the ${label} netlist has ${bad.kind} gates; verify covers combinational NAND-only netlists`);
  }
  if (nl.nIn > VERIFY_MAX_INPUTS) {
    throw new VerifyInputError(`not supported: the ${label} netlist has ${nl.nIn} inputs; verify covers up to ${VERIFY_MAX_INPUTS}`);
  }
}

export type VerifyResult =
  | { status: 'PASS'; nIn: number; nOut: number; method: string }
  | {
      status: 'FAIL';
      reason: 'outputs' | 'shape';
      message: string;
      nIn?: number;
      nOut?: number;
      method?: string;
      inputBits?: number[];
      originalOutputs?: number[];
      optimizedOutputs?: number[];
    };

/** Full check of two netlist texts. Throws VerifyInputError for bad or unsupported input. */
export function verifyTexts(original: NetlistText, optimized: NetlistText): VerifyResult {
  const orig = readNetlist('original', original);
  const opt = readNetlist('optimized', optimized);
  for (const [label, nl] of [['original', orig], ['optimized', opt]] as const) checkLimits(label, nl);
  if (orig.nIn !== opt.nIn || orig.nOut !== opt.nOut) {
    return {
      status: 'FAIL',
      reason: 'shape',
      message: `shape mismatch: original nIn=${orig.nIn} nOut=${orig.nOut}, optimized nIn=${opt.nIn} nOut=${opt.nOut}`,
    };
  }
  const result = checkEquivalence(orig, opt);
  if (result.equivalent) {
    return { status: 'PASS', nIn: orig.nIn, nOut: orig.nOut, method: result.method };
  }
  const bits = result.counterexample ?? [];
  return {
    status: 'FAIL',
    reason: 'outputs',
    message: 'outputs differ',
    nIn: orig.nIn,
    nOut: orig.nOut,
    method: result.method,
    inputBits: bits,
    originalOutputs: evalCombinational(orig, bits),
    optimizedOutputs: evalCombinational(opt, bits),
  };
}
