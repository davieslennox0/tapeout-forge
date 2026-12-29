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

/** Loads bb.js, sets up the setup data and computes the verification key once for this page. */
export function getVerifier(base = import.meta.env.BASE_URL): Promise<VerifierSession> {
  if (!session) {
    session = (async () => {
      const realFetch = globalThis.fetch.bind(globalThis);
      const cfetch = crsFetch(base, realFetch);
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
