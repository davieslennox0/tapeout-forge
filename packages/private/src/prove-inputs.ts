// Builds the circuit inputs for "answer question x". The output y is computed here from the secret
// netlist, and the circuit checks it. Nothing is sent anywhere: these inputs go to the prover worker.
import { checkSecretShape, gateWords, type SecretNetlist, MAX_GATES } from './secret.js';

/** The output bits for input x, signal by signal, as the circuit computes them. */
export function evalSecret(s: SecretNetlist, x: number): number[] {
  checkSecretShape(s);
  if (!Number.isInteger(x) || x < 0 || x >= 2 ** s.nIn) throw new RangeError('input is outside the circuit’s range');
  const sig: number[] = [0, 1];
  for (let j = 0; j < s.nIn; j++) sig.push((x >> j) & 1);
  for (const [a, b] of s.gates) sig.push(1 - (sig[a] & sig[b]));
  return sig.slice(sig.length - s.nOut);
}

/** The output as one number, bit k = output k (the packing the contract expects). */
export function evalSecretValue(s: SecretNetlist, x: number): number {
  return evalSecret(s, x).reduce((acc, bit, k) => acc | (bit << k), 0);
}

export interface ProveArgs {
  secret: SecretNetlist;
  salt: bigint;
  commit: bigint;
  x: number;
  /** [chainId, contract, caller, questionId] as the contract passes them. */
  binding: [bigint, bigint, bigint, bigint];
}

/** Input object for the private_tap circuit, with every value as a decimal string. */
export function buildProveInputs(a: ProveArgs): Record<string, string | string[]> {
  checkSecretShape(a.secret);
  const y = evalSecretValue(a.secret, a.x);
  return {
    gates: gateWords(a.secret),
    g: String(a.secret.gates.length),
    salt: a.salt.toString(),
    commit: a.commit.toString(),
    n_in: String(a.secret.nIn),
    n_out: String(a.secret.nOut),
    x: String(a.x),
    y: String(y),
    binding: a.binding.map((v) => v.toString()),
  };
}

export { MAX_GATES };
