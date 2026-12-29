// bb.js downloads its setup data (CRS) from two hard-coded hosts. This shim sends those requests to
// the copy served from this site, honouring HTTP Range requests. Other requests pass through untouched.
export const CRS_HOSTS = ['https://crs.aztec-cdn.foundation/', 'https://crs.aztec-labs.com/'] as const;

/** The local path for a CRS URL, or null if the URL is not on a CRS host. */
export function localCrsPath(url: string, base: string): string | null {
  const host = CRS_HOSTS.find((h) => url.startsWith(h));
  if (!host) return null;
  const file = url.slice(host.length).split('?')[0];
  if (!/^[A-Za-z0-9_.-]+$/.test(file)) return null; // no paths, no traversal
  return `${base}crs/${file}`;
}

function rangeOf(init: RequestInit | undefined): [number, number] | null {
  const h = init?.headers;
  let value: string | null = null;
  if (h instanceof Headers) value = h.get('Range');
  else if (Array.isArray(h)) value = h.find(([k]) => k.toLowerCase() === 'range')?.[1] ?? null;
  else if (h) value = (h as Record<string, string>)['Range'] ?? (h as Record<string, string>)['range'] ?? null;
  const m = value ? /^bytes=(\d+)-(\d+)$/.exec(value) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Returns a fetch that serves CRS hosts from `base` and delegates everything else to `realFetch`. */
export function crsFetch(base: string, realFetch: typeof fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const local = localCrsPath(url, base);
    if (!local) return realFetch(input, init);
    const res = await realFetch(local);
    if (!res.ok) return res;
    const range = rangeOf(init);
    if (!range) return res;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const part = bytes.slice(range[0], range[1] + 1);
    return new Response(part, { status: 206, headers: { 'content-length': String(part.byteLength) } });
  };
}
