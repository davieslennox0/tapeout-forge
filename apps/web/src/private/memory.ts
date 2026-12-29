// Sorts a prover failure into "the device ran out of memory" and everything else.
export type ProveFailure = 'memory' | 'failed';

export function classifyProveError(err: unknown): ProveFailure {
  const e = err as { name?: string; message?: string } | null;
  const text = `${e?.name ?? ''} ${e?.message ?? String(err)}`;
  if (e?.name === 'RangeError' || /out of memory|memory access|cannot enlarge|allocation|Maximum call stack|could not allocate|OOM/i.test(text)) {
    return 'memory';
  }
  return 'failed';
}

export const MEMORY_MESSAGE =
  'This device does not have enough memory to make the proof. Try again with other tabs closed, or use a computer.';
export const FAILED_MESSAGE = 'The proof could not be made. Check the answer and try again.';
