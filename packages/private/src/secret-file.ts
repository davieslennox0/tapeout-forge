// The secret, as text: the same content whether it is downloaded, copied, pasted or loaded from a file.
// It never leaves the page except as the file the person saves. Nothing here touches storage or the network.
import { checkSecretShape, SecretShapeError, type SecretNetlist } from './secret.js';

export interface SecretRecord {
  secret: SecretNetlist;
  salt: bigint;
  commit: bigint;
}

const hex = (n: bigint) => '0x' + n.toString(16);

export function encodeSecretFile(r: SecretRecord): string {
  return JSON.stringify(
    {
      type: 'forgeout-private-secret',
      version: 1,
      warning: 'Keep this. It is the only copy of the secret. Losing it means no more answers. Never share it.',
      nIn: r.secret.nIn,
      nOut: r.secret.nOut,
      gates: r.secret.gates,
      salt: r.salt.toString(),
      commit: hex(r.commit),
    },
    null,
    2,
  );
}

/** Reads the text back. Refuses anything that is not a version-1 Forgeout secret. Does not check the commitment. */
export function decodeSecretFile(text: string): SecretRecord {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new SecretShapeError('This is not a Forgeout secret. It is not valid JSON.');
  }
  const b = body as Record<string, unknown>;
  if (!b || b.type !== 'forgeout-private-secret' || b.version !== 1) {
    throw new SecretShapeError('This is not a Forgeout secret file.');
  }
  if (typeof b.salt !== 'string' || !/^[0-9]+$/.test(b.salt)) throw new SecretShapeError('The salt in this file is not a number.');
  if (typeof b.commit !== 'string' || !/^0x[0-9a-fA-F]+$/.test(b.commit)) throw new SecretShapeError('The commitment in this file is missing.');
  const secret: SecretNetlist = { nIn: b.nIn as number, nOut: b.nOut as number, gates: b.gates as [number, number][] };
  checkSecretShape(secret);
  return { secret, salt: BigInt(b.salt), commit: BigInt(b.commit) };
}

/** Checks that the secret really opens its commitment. The caller passes the commitment function. */
export async function checkSecretRecord(
  r: SecretRecord,
  commitmentOf: (s: SecretNetlist, salt: bigint) => Promise<bigint>,
): Promise<void> {
  const c = await commitmentOf(r.secret, r.salt);
  if (c !== r.commit) throw new SecretShapeError('The secret does not match its commitment. It may be damaged or edited.');
}
