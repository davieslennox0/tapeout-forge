// Runs the equivalence check off the main thread, so the page stays responsive and Cancel works
// (the page terminates this worker).
import { verifyTexts, VerifyInputError, type NetlistText } from './verify-lib.js';

interface Request { original: NetlistText; optimized: NetlistText }

self.onmessage = (event: MessageEvent<Request>) => {
  try {
    const result = verifyTexts(event.data.original, event.data.optimized);
    self.postMessage({ ok: true, result });
  } catch (err) {
    const message = (err as Error)?.message ?? String(err);
    self.postMessage({ ok: false, input: err instanceof VerifyInputError, message });
  }
};
