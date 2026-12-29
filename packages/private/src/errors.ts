// Turns any error from the wallet, the RPC or the contract into text a person can act on.
// Rules: the contract's revert reasons match EXACTLY (never by substring). Wallet errors keep their code and
// message (hex redacted) and name the step that failed. The original error is kept for the problem report.

export class PlainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlainError';
  }
}

/** The only text shown when the testnet cannot be reached. Nothing is added to it. */
export const NETWORK_MESSAGE = "Can’t reach X Layer testnet from your network. Try another network or a VPN.";

/** True when the RPC could not be reached at all (every URL failed), not when the chain answered with an error. */
export function isNetworkFailure(err: unknown): boolean {
  if (err instanceof StepError) return err.network;
  return (err as { network?: unknown })?.network === true;
}

export type Step = 'network' | 'reading' | 'balance' | 'simulation' | 'approval' | 'sending' | 'confirming';

export const STEP_NAME: Record<Step, string> = {
  network: 'switching to X Layer testnet',
  reading: 'reading the chain',
  balance: 'checking your test OKB balance',
  simulation: 'checking the transaction',
  approval: 'your wallet approval',
  sending: 'sending the transaction',
  confirming: 'confirming on chain',
};

/** The contract's revert reasons, exactly as the contract writes them, and what to tell the person. */
export const REVERTS: Record<string, string> = {
  registered: 'This commitment is already registered by this address.',
  shape: 'The circuit shape is outside the limits (1–16 inputs, 1–8 outputs).',
  window: 'The answer window must be between 10 minutes and 7 days.',
  unregistered: 'This circuit is not registered.',
  closed: 'This circuit is closed for new questions.',
  'too early': 'Questions can be asked in the block after registration. Try again in a moment.',
  'asker not allowed': 'The owner has restricted who may ask this circuit a question.',
  'x too large': 'That input does not fit the circuit’s input count.',
  'no question': 'There is no such question.',
  'not owner': 'Only the circuit owner can answer this question.',
  answered: 'This question has already been answered.',
  late: 'The deadline for this question has passed, so it can no longer be answered.',
  'y too large': 'That output does not fit the circuit’s output count.',
  'bad proof': 'The proof does not verify for this question. The answer was not recorded.',
  // The verifier's own custom errors, when a proof fails.
  SumcheckFailed: 'The proof does not verify for this answer. The answer was not recorded.',
  ShpleminiFailed: 'The proof does not verify for this answer. The answer was not recorded.',
};

/** The plain text for a contract revert, only if the reason is one of the exact reasons above. */
export function revertReason(raw: string): string | null {
  const m = /execution reverted:?\s*([^"'\n\r]*)/i.exec(raw);
  if (m) {
    const reason = m[1].trim().replace(/[.!]+$/, '');
    if (Object.prototype.hasOwnProperty.call(REVERTS, reason)) return REVERTS[reason];
  }
  const custom = /\b(SumcheckFailed|ShpleminiFailed)\b/.exec(raw);
  if (custom) return REVERTS[custom[1]];
  return null;
}

export interface WalletFailure {
  /** The innermost error code as text ("4001", "-32603", "ACTION_REJECTED"), or null if none was given. */
  code: string | null;
  /** The innermost message with hex redacted, or null. */
  message: string | null;
  /** Every message in the error and what it wraps, redacted. Used for matching wording. */
  texts: string[];
}

export function redactHex(text: string): string {
  return text.replace(/0x[0-9a-fA-F]+/g, '0x…').replace(/\b[0-9a-fA-F]{16,}\b/g, '…');
}

/** The error and the errors nested in it: data.originalError, cause, error, data. Depth-limited, cycle-safe. */
function candidates(err: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<unknown>();
  const visit = (e: unknown, depth: number): void => {
    if (depth > 4 || e === null || e === undefined) return;
    if (typeof e === 'string') {
      out.push({ message: e });
      return;
    }
    if (typeof e !== 'object' || seen.has(e)) return;
    seen.add(e);
    const rec = e as Record<string, unknown>;
    out.push(rec);
    for (const k of ['data', 'originalError', 'cause', 'error']) visit(rec[k], depth + 1);
  };
  visit(err, 0);
  return out;
}

/** A code as text. Numbers, numeric strings and names are all accepted. */
function codeText(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string' && v.trim() !== '') return /^-?\d+$/.test(v.trim()) ? String(Number(v.trim())) : v.trim();
  return null;
}

/**
 * The code and message of the innermost error that has them (the wallet's own detail is usually nested under
 * data.originalError or cause), and every message in the chain for matching.
 */
export function describeFailure(err: unknown): WalletFailure {
  const inner = candidates(err).reverse(); // innermost first
  let code: string | null = null;
  let message: string | null = null;
  const texts: string[] = [];
  for (const c of inner) {
    const own = codeText(c.code) ?? codeText((c.data as Record<string, unknown> | undefined)?.code ?? null);
    if (code === null && own !== null) code = own;
    if (typeof c.message === 'string' && c.message.trim() !== '') {
      const t = redactHex(c.message.trim()).slice(0, 300);
      texts.push(t);
      if (message === null) message = t;
    }
  }
  return { code, message, texts };
}

/** The wallet or the person cancelled: code 4001, the "ACTION_REJECTED" family, or a "user rejected" message. */
export function isCancelled(f: WalletFailure): boolean {
  return f.code === '4001' || /ACTION_REJECTED|USER_REJECTED/i.test(f.code ?? '') || f.texts.some((t) => /user (rejected|denied|cancel)/i.test(t));
}

/** "Insufficient balance" in the wallet's own words, however it is worded. */
export function isInsufficientFunds(f: WalletFailure): boolean {
  return f.texts.some((t) => /insufficient (funds|balance)|not enough (funds|balance)|exceeds (the )?balance/i.test(t));
}

/** The step failure text: which step, and the wallet's (or node's) code and message. */
export function stepDetail(f: WalletFailure, source: 'wallet' | 'node'): string {
  const who = source === 'wallet' ? 'The wallet said' : 'The node said';
  const code = f.code !== null ? `code ${f.code}: ` : '';
  const m = f.message ?? 'no message';
  return `${who}: ${code}${m}${/[.!?]$/.test(m) ? '' : '.'}`;
}

/** What the problem report keeps: the original error, with hex redacted. */
export function reportOf(err: unknown): string {
  if (err instanceof StepError) return err.reportText;
  const f = describeFailure(err);
  return `error name=${(err as { name?: string })?.name ?? 'unknown'} code=${f.code ?? 'none'} message=${f.message ?? 'none'}`;
}

/** An error for one step. Its message names the step; `reportText` is kept for the problem report. */
export class StepError extends PlainError {
  readonly reportText: string;
  readonly network: boolean;
  constructor(
    readonly step: Step,
    message: string,
    readonly original: unknown,
    reportText: string,
    network = false,
  ) {
    super(message);
    this.name = 'StepError';
    this.reportText = reportText;
    this.network = network;
  }
}

/**
 * Wraps an error from one step. Cancellations and known contract reasons become a plain sentence (still
 * prefixed with the step). Anything else names the step and shows the code and message.
 */
export function stepError(step: Step, err: unknown, source: 'wallet' | 'node'): StepError {
  if (err instanceof StepError) return err;
  const f = describeFailure(err);
  const raw = String((err as { message?: string })?.message ?? err ?? '');
  const report = `step=${step} source=${source} code=${f.code ?? 'none'} message=${f.message ?? 'none'}`;
  if (isNetworkFailure(err)) return new StepError(step, NETWORK_MESSAGE, err, `step=${step} network=unreachable`, true);
  if (isCancelled(f)) {
    return new StepError(step, 'You cancelled this in your wallet. Nothing was sent.', err, report);
  }
  const reverted = revertReason(raw) ?? f.texts.map(revertReason).find((r) => r !== null) ?? null;
  if (reverted) return new StepError(step, `Step failed: ${STEP_NAME[step]}. ${reverted}`, err, report);
  return new StepError(step, `Step failed: ${STEP_NAME[step]}. ${stepDetail(f, source)}`, err, report);
}

/** One plain sentence for any error. Used where no step is known. */
export function plainError(err: unknown): string {
  if (err instanceof PlainError) return err.message;
  if (isNetworkFailure(err)) return NETWORK_MESSAGE;
  const f = describeFailure(err);
  if (isCancelled(f)) return 'You cancelled this in your wallet. Nothing was sent.';
  const raw = String((err as { message?: string })?.message ?? err ?? '');
  const reverted = revertReason(raw) ?? f.texts.map(revertReason).find((r) => r !== null) ?? null;
  if (reverted) return reverted;
  if (isInsufficientFunds(f)) return 'This wallet has no test OKB.';
  return `Something went wrong. ${stepDetail(f, 'wallet')} You can report the problem; the report never includes your circuit.`;
}
