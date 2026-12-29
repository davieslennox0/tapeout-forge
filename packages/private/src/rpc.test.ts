import { describe, it, expect } from 'vitest';
import { rpcReader } from './rpc.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('RPC reader with fallback', () => {
  it('reads from the first URL when it answers', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return json({ result: '0x2a' }); }) as typeof fetch;
    const r = rpcReader(['https://a', 'https://b'], f);
    expect(await r.request({ method: 'eth_blockNumber', params: [] })).toBe('0x2a');
    expect(urls).toEqual(['https://a']);
  });

  it('falls back on a network error', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); if (u === 'https://a') throw new TypeError('Failed to fetch'); return json({ result: '0x1' }); }) as typeof fetch;
    expect(await rpcReader(['https://a', 'https://b'], f).request({ method: 'eth_chainId', params: [] })).toBe('0x1');
    expect(urls).toEqual(['https://a', 'https://b']);
  });

  it('falls back on a 5xx or 429 answer', async () => {
    const f = (async (u: string) => (u === 'https://a' ? new Response('busy', { status: 503 }) : json({ result: 'ok' }))) as typeof fetch;
    expect(await rpcReader(['https://a', 'https://b'], f).request({ method: 'eth_chainId', params: [] })).toBe('ok');
    const g = (async (u: string) => (u === 'https://a' ? new Response('slow', { status: 429 }) : json({ result: 'ok2' }))) as typeof fetch;
    expect(await rpcReader(['https://a', 'https://b'], g).request({ method: 'eth_chainId', params: [] })).toBe('ok2');
  });

  it('a JSON-RPC error (a revert) is returned at once, with its code and data, and does not fall back', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return json({ error: { code: 3, message: 'execution reverted: late', data: '0x08c379a0' } }); }) as typeof fetch;
    await expect(rpcReader(['https://a', 'https://b'], f).request({ method: 'eth_call', params: [] })).rejects.toMatchObject({ code: 3, message: 'execution reverted: late' });
    expect(urls).toEqual(['https://a']);
  });

  it('when every URL fails, the error says the RPC could not be reached', async () => {
    const f = (async () => { throw new TypeError('offline'); }) as typeof fetch;
    await expect(rpcReader(['https://a', 'https://b'], f).request({ method: 'eth_chainId', params: [] })).rejects.toMatchObject({ network: true });
  });

  it('a body that is not JSON moves on to the next URL', async () => {
    const f = (async (u: string) => (u === 'https://a' ? new Response('<html>', { status: 200 }) : json({ result: 'fine' }))) as typeof fetch;
    expect(await rpcReader(['https://a', 'https://b'], f).request({ method: 'eth_chainId', params: [] })).toBe('fine');
  });
});
