import { Noir } from '@noir-lang/noir_js';
import { type SecretNetlist, gateWords, checkSecretShape } from './secret.js';
import commitCircuit from '../artifacts/commit.json';

/** The public commitment for a secret netlist and salt, computed by running the commit circuit. */
export async function computeCommitment(s: SecretNetlist, salt: bigint): Promise<bigint> {
  checkSecretShape(s);
  const noir = new Noir(commitCircuit as never);
  const { returnValue } = await noir.execute({
    gates: gateWords(s),
    g: String(s.gates.length),
    salt: salt.toString(),
    n_in: String(s.nIn),
    n_out: String(s.nOut),
  });
  return BigInt(String(returnValue));
}
