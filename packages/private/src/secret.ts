// The hidden netlist and salt. These stay in memory until the owner saves them as a secret file.
export const MAX_IN = 16;
export const MAX_OUT = 8;
export const MAX_GATES = 128;
export const FIELD_MODULUS_SAFE_BITS = 248; // salts are kept below 2^248, well under the field modulus

export interface SecretNetlist {
  nIn: number;
  nOut: number;
  /** NAND gates as [a, b] signal references. Signals: 0 and 1 are constants, then inputs, then gates. */
  gates: [number, number][];
}

export class SecretShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretShapeError';
  }
}

/** Refuses a netlist the private circuit cannot take, or with a gate that reads a later signal. */
export function checkSecretShape(s: SecretNetlist): void {
  if (!Number.isInteger(s.nIn) || s.nIn < 1 || s.nIn > MAX_IN) throw new SecretShapeError(`inputs must be 1 to ${MAX_IN}`);
  if (!Number.isInteger(s.nOut) || s.nOut < 1 || s.nOut > MAX_OUT) throw new SecretShapeError(`outputs must be 1 to ${MAX_OUT}`);
  if (s.gates.length < 1 || s.gates.length > MAX_GATES) throw new SecretShapeError(`gates must be 1 to ${MAX_GATES}`);
  s.gates.forEach(([a, b], i) => {
    const limit = 2 + s.nIn + i;
    if (![a, b].every((v) => Number.isInteger(v) && v >= 0 && v < limit)) {
      throw new SecretShapeError(`gate ${i} reads a signal that is not yet defined`);
    }
  });
  if (s.nOut > s.gates.length + s.nIn + 2) throw new SecretShapeError('more outputs than signals');
}

/** A fresh salt: 31 random bytes, so it is always below 2^248. */
export function randomSalt(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): bigint {
  const bytes = random(31);
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

/** The 128-word encoding the circuit takes: gate word = a + (b << 24), zero-padded. */
export function gateWords(s: SecretNetlist): string[] {
  const words = s.gates.map(([a, b]) => (BigInt(a) + (BigInt(b) << 24n)).toString());
  while (words.length < MAX_GATES) words.push('0');
  return words;
}

/** A random valid netlist for trying the page out. Not for anything that matters. */
export function randomNetlist(nIn: number, nOut: number, gates: number, random: (n: number) => number = (n) => Math.floor(Math.random() * n)): SecretNetlist {
  const list: [number, number][] = [];
  for (let i = 0; i < gates; i++) {
    const limit = 2 + nIn + i;
    list.push([random(limit), random(limit)]);
  }
  const s = { nIn, nOut, gates: list };
  checkSecretShape(s);
  return s;
}
