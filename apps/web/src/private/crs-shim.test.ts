import { describe, it, expect } from 'vitest';
import { localCrsPath, crsFetch } from './crs-shim.js';

describe('CRS shim', () => {
  it('maps both CRS hosts to the site copy', () => {
    expect(localCrsPath('https://crs.aztec-cdn.foundation/g1_compressed.dat', './')).toBe('./crs/g1_compressed.dat');
    expect(localCrsPath('https://crs.aztec-labs.com/g2.dat', '/')).toBe('/crs/g2.dat');
  });

  it('leaves other hosts alone and refuses paths', () => {
    expect(localCrsPath('https://example.com/g1_compressed.dat', './')).toBeNull();
    expect(localCrsPath('https://crs.aztec-cdn.foundation/../secret', './')).toBeNull();
    expect(localCrsPath('https://crs.aztec-cdn.foundation/a/b.dat', './')).toBeNull();
  });

  it('serves a Range request as a 206 slice of the local file', async () => {
    const seen: string[] = [];
    const real = (async (u: string) => {
      seen.push(String(u));
      return new Response(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), { status: 200 });
    }) as unknown as typeof fetch;
    const f = crsFetch('./', real);
    const res = await f('https://crs.aztec-cdn.foundation/x.dat', { headers: { Range: 'bytes=2-4' } });
    expect(res.status).toBe(206);
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([2, 3, 4]);
    expect(seen).toEqual(['./crs/x.dat']);
  });

  it('passes non-CRS requests through unchanged', async () => {
    const seen: string[] = [];
    const real = (async (u: string) => {
      seen.push(String(u));
      return new Response('ok');
    }) as unknown as typeof fetch;
    await crsFetch('./', real)('https://example.com/api');
    expect(seen).toEqual(['https://example.com/api']);
  });
});
