// Main-thread side of the prover: one worker per answer, terminated when the answer is done (or fails).
import type { ProveReply, ProveRequest } from './prover.worker.js';
import { MEMORY_MESSAGE, FAILED_MESSAGE } from './memory.js';

export interface ProofResult {
  proof: Uint8Array;
  publicInputs: string;
  vk: Uint8Array;
}

export class ProveError extends Error {
  constructor(public readonly kind: 'memory' | 'failed') {
    super(kind === 'memory' ? MEMORY_MESSAGE : FAILED_MESSAGE);
    this.name = 'ProveError';
  }
}

let nextId = 1;

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

function runWorker(
  req: WithoutId<ProveRequest>,
  onStage?: (s: 'setup' | 'witness' | 'prove') => void,
): Promise<ProveReply & { type: 'done' | 'verified' }> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const worker = new Worker(new URL('./prover.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = () => {
      worker.terminate();
      reject(new ProveError('failed'));
    };
    worker.onmessage = (ev: MessageEvent<ProveReply>) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.type === 'stage') return onStage?.(m.stage);
      worker.terminate();
      if (m.type === 'error') return reject(new ProveError(m.kind));
      resolve(m as ProveReply & { type: 'done' | 'verified' });
    };
    worker.postMessage({ ...req, id } as ProveRequest);
  });
}

export async function proveInWorker(
  inputs: Record<string, string | string[]>,
  opts: { base: string; vk?: Uint8Array; onStage?: (s: 'setup' | 'witness' | 'prove') => void },
): Promise<ProofResult> {
  const m = await runWorker({ op: 'prove', base: opts.base, inputs, vk: opts.vk }, opts.onStage);
  if (m.type !== 'done') throw new ProveError('failed');
  return { proof: m.proof, publicInputs: m.publicInputs, vk: m.vk };
}

/** Checks a proof with the same verification key the prover uses. Returns false for a proof that does not verify. */
export async function verifyInWorker(proof: Uint8Array, publicInputs: string, base: string, vk?: Uint8Array): Promise<boolean> {
  const m = await runWorker({ op: 'verify', base, proof, publicInputs, vk });
  if (m.type !== 'verified') throw new ProveError('failed');
  return m.ok;
}
