/// <reference lib="webworker" />
// Makes one proof in a Web Worker. The page creates the worker for one answer and terminates it afterwards,
// so the prover's memory is freed when the answer is done. The secret inputs arrive only in this message.
import { Noir } from '@noir-lang/noir_js';
import { Barretenberg, BackendType, UltraHonkBackend } from '@aztec/bb.js';
import { checkVerificationKey, sessionVerificationKey } from '@forgeout/private';
import { crsFetch } from './crs-shim.js';
import { classifyProveError } from './memory.js';

export type ProveRequest =
  | {
      op: 'prove';
      id: number;
      base: string;
      inputs: Record<string, string | string[]>;
      /** The verification key, if the page already has it for this visit. Checked again here. */
      vk?: Uint8Array;
    }
  | { op: 'verify'; id: number; base: string; proof: Uint8Array; publicInputs: string; vk?: Uint8Array };

export type ProveReply =
  | { id: number; type: 'stage'; stage: 'setup' | 'witness' | 'prove' }
  | { id: number; type: 'done'; proof: Uint8Array; publicInputs: string; vk: Uint8Array }
  | { id: number; type: 'verified'; ok: boolean; vk: Uint8Array }
  | { id: number; type: 'error'; kind: 'memory' | 'failed' };

const post = (m: ProveReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const SRS_LOG2 = 17;
const EVM_SETTINGS = { ipaAccumulation: false, oracleHashType: 'keccak', disableZk: false, optimizedSolidityVerifier: false } as const;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** noir_js returns the witness gzip-compressed; the browser's own DecompressionStream reads it. */
async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

self.onmessage = async (ev: MessageEvent<ProveRequest>) => {
  const req = ev.data;
  const { id, base } = req;
  try {
    globalThis.fetch = crsFetch(base, globalThis.fetch.bind(globalThis));
    post({ id, type: 'stage', stage: 'setup' });
    const circuit = await (await fetch(`${base}circuits/private_tap.json`)).json();
    const api = await Barretenberg.new({ backend: BackendType.Wasm, skipSrsInit: true });
    await api.initSRSChonk(2 ** SRS_LOG2);
    const backend = new UltraHonkBackend(circuit.bytecode, api);
    const knownVk = req.vk;
    const vk = await sessionVerificationKey(async () => {
      if (knownVk) return knownVk;
      return backend.getVerificationKey({ verifierTarget: 'evm' });
    });
    await checkVerificationKey(vk);

    if (req.op === 'verify') {
      const fields = req.proof;
      const frs: Uint8Array[] = [];
      for (let i = 0; i < fields.length; i += 32) frs.push(fields.slice(i, i + 32));
      const pis = (req.publicInputs.match(/.{64}/g) ?? []).map((h) => Uint8Array.from(h.match(/.{2}/g)!, (b) => parseInt(b, 16)));
      const { verified } = await api.circuitVerify({ verificationKey: vk, publicInputs: pis, proof: frs, settings: EVM_SETTINGS });
      post({ id, type: 'verified', ok: verified, vk });
      return;
    }

    const inputs = req.inputs;
    post({ id, type: 'stage', stage: 'witness' });
    const { witness } = await new Noir(circuit).execute(inputs);

    post({ id, type: 'stage', stage: 'prove' });
    // Prove with the session key directly: bb.js's generateProof would compute its own key again.
    const acir = (backend as unknown as { acirUncompressedBytecode: Uint8Array }).acirUncompressedBytecode;
    const { proof: fields, publicInputs: piFields } = await api.circuitProve({
      witness: await gunzip(witness),
      circuit: { name: 'circuit', bytecode: acir, verificationKey: vk },
      settings: EVM_SETTINGS,
    });
    const proof = new Uint8Array(fields.length * 32);
    fields.forEach((fr: Uint8Array, i: number) => proof.set(fr, i * 32));
    const publicInputs = piFields.map((f: Uint8Array) => hex(f)).join('');
    const reply: ProveReply = { id, type: 'done', proof, publicInputs, vk };
    post(reply, [proof.buffer as ArrayBuffer, vk.buffer as ArrayBuffer]);
  } catch (err) {
    // Never log the error text: it can contain an input value. The kind is enough to diagnose.
    console.error('prover failed:', classifyProveError(err));
    post({ id, type: 'error', kind: classifyProveError(err) });
  }
};
