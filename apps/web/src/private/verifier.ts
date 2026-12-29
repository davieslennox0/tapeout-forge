// Browser verifier for the private-tap proofs. Single-threaded only: the threads bundle of bb.js is
// never requested. The verification key is computed once per session, checked against the pinned
// hash, and then used for every check.
import { sessionVerificationKey } from '@forgeout/private';
import { crsFetch } from './crs-shim.js';

export const CHECK_DOWNLOAD_MB = 16; // measured first-visit download of a check: 15.97 MB (headless Chromium, uncached)
const SRS_LOG2 = 17; // bb.js needs at least 2^17 points here; 2^14 is rejected (see the notes)

export interface VerifierSession {
  /** proof: the raw proof bytes; publicInputs: the public values, concatenated as 32-byte fields. */
  verify(proof: Uint8Array, publicInputs: Uint8Array): Promise<boolean>;
}

const EVM_SETTINGS = { ipaAccumulation: false, oracleHashType: 'keccak', disableZk: false, optimizedSolidityVerifier: false } as const;

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) throw new Error('not a hex string');
  return Uint8Array.from(clean.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));
}

let session: Promise<VerifierSession> | null = null;

// Bytes the verifier has loaded so far: the browser's own transfer sizes for its files (setup data, circuit,
// the bb.js module), plus the inline wasm, which arrives as a data: URL through fetch. The page shows this as
// a progress bar.
let dataBytes = 0;
const VERIFIER_FILE = /\/(crs|circuits)\/|\/assets\/barretenberg[^/]*\.js$/;

export function verifierBytesLoaded(): number {
  let n = dataBytes;
  for (const e of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
    if (VERIFIER_FILE.test(e.name)) n += e.transferSize || e.decodedBodySize;
  }
  return n;
}

/** Counts the bytes of a data: URL response as they arrive. Other responses are counted by the browser. */
function countDataUrl(url: string, res: Response): Response {
  if (!url.startsWith('data:') || !res.body) return res;
  const body = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        dataBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export function getVerifier(base = import.meta.env.BASE_URL): Promise<VerifierSession> {
  if (!session) {
    session = (async () => {
      const realFetch = globalThis.fetch.bind(globalThis);
      const countingFetch: typeof fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return countDataUrl(url, await realFetch(input, init));
      };
      const cfetch = crsFetch(base, countingFetch);
      globalThis.fetch = cfetch;
      const { Barretenberg, BackendType, UltraHonkBackend } = await import('@aztec/bb.js');
      const api = await Barretenberg.new({ backend: BackendType.Wasm, skipSrsInit: true });
      await api.initSRSChonk(2 ** SRS_LOG2);
      const circuit = await (await cfetch(`${base}circuits/private_tap.json`)).json();
      const backend = new UltraHonkBackend(circuit.bytecode, api);
      const vk = await sessionVerificationKey(() => backend.getVerificationKey({ verifierTarget: 'evm' }));
      return {
        async verify(proof: Uint8Array, publicInputs: Uint8Array) {
          if (proof.length % 32 !== 0 || publicInputs.length % 32 !== 0) {
            throw new Error('proof or public inputs are not whole 32-byte fields');
          }
          const frs: Uint8Array[] = [];
          for (let i = 0; i < proof.length; i += 32) frs.push(proof.slice(i, i + 32));
          const pis: Uint8Array[] = [];
          for (let i = 0; i < publicInputs.length; i += 32) pis.push(publicInputs.slice(i, i + 32));
          const { verified } = await api.circuitVerify({
            verificationKey: vk,
            publicInputs: pis,
            proof: frs,
            settings: EVM_SETTINGS,
          });
          return verified;
        },
      };
    })();
    session.catch(() => {
      session = null;
    });
  }
  return session;
}

export function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
