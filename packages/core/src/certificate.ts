// Data contract only - no verification logic here. dedupe() (optimize.ts) produces a
// DedupeCertificate as a byproduct of its own structural-hashing pass; verify-certificate.ts
// checks one independently, from scratch, without importing anything from optimize.ts or aig.ts.
// Sharing this plain type is not "reusing dedupe's code" - it's the shape both sides agree a
// certificate has, nothing about how one is built or checked.

/**
 * Proof that `optimized` computes the identical function as the `original` netlist it was
 * produced from, for every input - IF every check in verify-certificate.ts's checkCertificate()
 * passes. Combinational only (no LATCH).
 *
 * gateMap[i] is the signal, in `optimized`'s own numbering, that has the same value as original
 * gate i's output signal (2+nIn+i) for every input. It is itself a valid `optimized` signal: 0,
 * 1, a primary input (2..1+nIn - unchanged between original and optimized), or one of
 * `optimized`'s own gate output signals.
 */
export interface DedupeCertificate {
  nIn: number;
  nOut: number;
  gateMap: number[]; // length === original.gates.length
}
