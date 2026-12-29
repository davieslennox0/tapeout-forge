import { VK_SHA256 } from './pins.js';

export class VerificationKeyMismatch extends Error {
  constructor(actual: string) {
    super(`verification key does not match the pinned hash (got ${actual.slice(0, 12)}...)`);
    this.name = 'VerificationKeyMismatch';
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Throws VerificationKeyMismatch unless the bytes hash to the pinned sha256. */
export async function checkVerificationKey(vk: Uint8Array): Promise<void> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', vk as BufferSource));
  const actual = toHex(digest);
  if (actual !== VK_SHA256) throw new VerificationKeyMismatch(actual);
}

let cached: Promise<Uint8Array> | null = null;

/**
 * The verification key is computed once per session (about 2 s on a laptop, about 6 s on a slow
 * phone) and then reused. It is checked against the pinned hash before it is ever returned. A failed
 * computation or check is not cached, so the next call tries again.
 */
export function sessionVerificationKey(compute: () => Promise<Uint8Array>): Promise<Uint8Array> {
  if (!cached) {
    cached = (async () => {
      const vk = await compute();
      await checkVerificationKey(vk);
      return vk;
    })();
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

/** Test hook: forget the session key. */
export function resetSessionVerificationKey(): void {
  cached = null;
}
