// Independent of dedupe()/structuralHash() by design: this file does not import optimize.ts or
// aig.ts, and re-derives every check from scratch, directly off the two netlists' own raw gate
// lists plus the certificate's gateMap. If this agrees with dedupe()'s own output, that is two
// separately-written pieces of code reaching the same answer, not one trusting the other.
//
// Why passing these checks proves equivalence (combinational only, no LATCH): primary inputs are
// identical by construction (dedupe() never renumbers nIn, only gate signals), so they trivially
// compute the same value under any input assignment. By induction over `original`'s gates in
// their stored topological order (every gate only references EARLIER signals, so by the time gate
// i is checked, every signal it references has already been proven to match its mapped
// counterpart): if gate i = NAND(a, b) and gateMap says it maps to `optimized`'s signal m, and m
// is itself a NAND gate whose two inputs are {map(a), map(b)} in either order, then gate i's
// output and signal m compute the identical NAND of two already-equal input pairs - so they're
// equal too. Finally, every declared output must reach `optimized`'s corresponding trailing
// output signal: either directly (gateMap's entry for that gate IS the output signal), or through
// exactly the one extra structure dedupe() can insert - a double-negation buffer, itself checked
// here the same inductive way (NAND(x,x) twice is the identity). Checking every original gate,
// then every output this way, proves the two netlists compute the identical function on every
// output, for every input - a full equivalence proof, no SAT, no truth table, linear in gate
// count.
import type { Netlist, NandGate } from "./netlist.js";
import type { DedupeCertificate } from "./certificate.js";

export interface CertificateCheckResult {
  valid: boolean;
  reason?: string;
}

function invalid(reason: string): CertificateCheckResult {
  return { valid: false, reason };
}

/** Resolves a signal from `original`'s numbering to the certificate's claimed value-equal signal
 *  in `optimized`'s numbering. Consts (0,1) and primary inputs (2..1+nIn) are identical in both -
 *  only gate signals (2+nIn+i) go through gateMap. */
function resolveViaCertificate(sig: number, nIn: number, gateMap: number[]): number | null {
  if (sig < 2 + nIn) return sig; // const or primary input, unchanged
  const origIdx = sig - (2 + nIn);
  if (origIdx < 0 || origIdx >= gateMap.length) return null; // out of range - malformed certificate
  return gateMap[origIdx];
}

export function checkCertificate(original: Netlist, optimized: Netlist, cert: DedupeCertificate): CertificateCheckResult {
  if (original.nIn !== cert.nIn || original.nIn !== optimized.nIn) {
    return invalid(`nIn mismatch: original=${original.nIn} optimized=${optimized.nIn} certificate=${cert.nIn}`);
  }
  if (original.nOut !== cert.nOut || original.nOut !== optimized.nOut) {
    return invalid(`nOut mismatch: original=${original.nOut} optimized=${optimized.nOut} certificate=${cert.nOut}`);
  }
  if (cert.gateMap.length !== original.gates.length) {
    return invalid(`gateMap length ${cert.gateMap.length} !== original gate count ${original.gates.length}`);
  }

  const nIn = original.nIn;
  const optGateAt = new Map<number, NandGate>(); // optimized signal -> its own gate, for O(1) lookup
  for (let i = 0; i < optimized.gates.length; i++) {
    const g = optimized.gates[i];
    if (g.kind !== "NAND") return invalid(`optimized gate ${i} is not NAND - certificate only covers pure-NAND netlists`);
    optGateAt.set(2 + nIn + i, g);
  }

  for (let i = 0; i < original.gates.length; i++) {
    const g = original.gates[i];
    if (g.kind !== "NAND") return invalid(`original gate ${i} is not NAND - certificate only covers pure-NAND netlists`);

    const mappedA = resolveViaCertificate(g.a, nIn, cert.gateMap);
    const mappedB = resolveViaCertificate(g.b, nIn, cert.gateMap);
    if (mappedA === null || mappedB === null) return invalid(`gate ${i}: input signal maps out of range`);

    const claimedSelf = cert.gateMap[i];
    const optGate = optGateAt.get(claimedSelf);
    if (!optGate) {
      return invalid(`gate ${i}: certificate maps it to signal ${claimedSelf}, which is not a gate in the optimized netlist (consts/inputs can't be a NAND gate's own output)`);
    }
    const sameInputs = (optGate.a === mappedA && optGate.b === mappedB) || (optGate.a === mappedB && optGate.b === mappedA);
    if (!sameInputs) {
      return invalid(
        `gate ${i} = NAND(${g.a},${g.b}) maps to optimized signal ${claimedSelf} = NAND(${optGate.a},${optGate.b}), ` +
          `but mapped inputs are (${mappedA},${mappedB}) - does not match in either order`
      );
    }
  }

  // Each output's gateMap entry is the DIRECT structural match (verified above, like any other
  // gate) - not necessarily `optimized`'s real trailing output signal for that index, which can
  // sit behind an inserted double-negation buffer (dedupe()'s "not already trailing" branch: two
  // extra NAND(x,x) stages, inserted when the structurally-matched signal didn't already land in
  // the required trailing slot). Verified independently here, structurally, from optimized's own
  // gates - not assumed from how dedupe() happened to build it.
  const firstOutOrig = 2 + nIn + (original.gates.length - original.nOut);
  const firstOutOpt = 2 + nIn + (optimized.gates.length - optimized.nOut);
  for (let k = 0; k < original.nOut; k++) {
    const direct = resolveViaCertificate(firstOutOrig + k, nIn, cert.gateMap);
    if (direct === null) return invalid(`output ${k}: original output signal maps out of range`);
    const target = firstOutOpt + k;
    if (target === direct) continue; // no buffering needed - direct match is already the output

    const outer = optGateAt.get(target);
    if (!outer || outer.a !== outer.b) {
      return invalid(`output ${k}: optimized's output signal ${target} is neither the direct match ${direct} nor a double-negation buffer of it`);
    }
    const inner = optGateAt.get(outer.a);
    if (!inner || inner.a !== inner.b || inner.a !== direct) {
      return invalid(`output ${k}: optimized's output signal ${target} = NAND(${outer.a},${outer.a}), but NAND(${outer.a},${outer.a})'s own input isn't a NAND(${direct},${direct}) buffer of the direct match ${direct}`);
    }
  }

  return { valid: true };
}
