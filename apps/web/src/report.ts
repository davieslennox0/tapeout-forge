// "Report a problem" for every page. The report carries the page path, the browser and the last
// error text only. It never carries a circuit, a netlist, a truth table or a salt: error text is
// scrubbed of hex and bit strings before it is used.
import { REPORT_PROBLEM_URL } from './config.js';
import type { WalletTxHash } from '@forgeout/private';

let lastError: string | null = null;
let lastTxHash: WalletTxHash | null = null;

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/**
 * Records a transaction hash for the report. Accepts only a WalletTxHash, which only the wallet send
 * function in @forgeout/private can create. A plain string does not type-check here.
 */
export function recordWalletTxHash(hash: WalletTxHash): void {
  lastTxHash = TX_HASH.test(hash) ? hash : null;
}

/** Test and reset hook. */
export function clearReportState(): void {
  lastError = null;
  lastTxHash = null;
}

/** Keeps only the error's words; long hex and bit strings (netlists, circuits) become [redacted]. */
export function scrubForReport(text: string): string {
  return text
    .replace(/0x[0-9a-fA-F]+/g, '[redacted]')
    .replace(/[0-9a-fA-F]{16,}/g, '[redacted]')
    .replace(/[01]{8,}/g, '[redacted]')
    .slice(0, 500);
}

export function recordError(message: string): void {
  lastError = scrubForReport(message);
}

/** Builds the prefilled issue URL. Kept separate so a form can replace it later. */
export function buildReportUrl(page: string, browser: string, error: string | null, txHash: WalletTxHash | null = null): string {
  const body = [
    `Page: ${page}`,
    `Browser: ${browser}`,
    `Error: ${error ?? 'none recorded'}`,
    ...(txHash !== null && TX_HASH.test(txHash) ? [`Transaction: ${txHash}`] : []),
    '',
    'What were you doing? (Please do not paste your circuit or netlist here.)',
    '',
  ].join('\n');
  const params = new URLSearchParams({ title: `Problem on ${page}`, body });
  return `${REPORT_PROBLEM_URL}?${params.toString()}`;
}

/** The report as plain text, for Copy report: the same content as the issue body. */
export function buildReportText(page: string, browser: string, error: string | null, txHash: WalletTxHash | null = null): string {
  return [
    `Problem on ${page}`,
    '',
    `Page: ${page}`,
    `Browser: ${browser}`,
    `Error: ${error ?? 'none recorded'}`,
    ...(txHash !== null && TX_HASH.test(txHash) ? [`Transaction: ${txHash}`] : []),
  ].join('\n');
}

function currentReportText(): string {
  return buildReportText(location.pathname, navigator.userAgent, lastError, lastTxHash);
}

/** Shows a message next to the report buttons. Every report action ends with one of these. */
function reportStatus(text: string): HTMLElement {
  const host = document.querySelector<HTMLElement>('[data-report-status]') ?? createStatus();
  host.textContent = text;
  return host;
}

function createStatus(): HTMLElement {
  const span = document.createElement('p');
  span.setAttribute('data-report-status', '');
  span.setAttribute('aria-live', 'polite');
  span.className = 'dim';
  document.querySelector('[data-report-problem]')?.parentElement?.appendChild(span);
  return span;
}

/**
 * Turns each "Report a problem" button into a normal link (target _blank), which browsers do not block the way
 * they block window.open, and adds a Copy report button. The link's address is refreshed just before it is used,
 * so it carries the latest error.
 */
export function installReportButtons(): void {
  window.addEventListener('error', (e) => recordError(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => recordError(String((e.reason as Error)?.message ?? e.reason)));
  document.querySelectorAll<HTMLButtonElement>('[data-report-problem]').forEach((btn) => {
    const link = document.createElement('a');
    link.className = btn.className;
    link.textContent = btn.textContent;
    link.setAttribute('data-report-problem', '');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const refresh = () => {
      link.href = buildReportUrl(location.pathname, navigator.userAgent, lastError, lastTxHash);
    };
    refresh();
    for (const ev of ['pointerdown', 'focus', 'keydown']) link.addEventListener(ev, refresh);
    link.addEventListener('click', () => reportStatus('Opening the report in a new tab. If nothing opens, use Copy report.'));
    btn.replaceWith(link);

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = btn.className;
    copy.textContent = 'Copy report';
    copy.setAttribute('data-copy-report', '');
    copy.addEventListener('click', () => void copyReport());
    link.after(' ', copy);
  });
  if (!document.querySelector('[data-report-status]') && document.querySelector('[data-report-problem]')) createStatus();
}

/** Copies the report text. If the browser will not copy, the text is shown so it can be selected by hand. */
export async function copyReport(): Promise<void> {
  const text = currentReportText();
  try {
    if (!navigator.clipboard) throw new Error('no clipboard');
    await navigator.clipboard.writeText(text);
    reportStatus('Report copied. Paste it into your message.');
  } catch {
    let box = document.querySelector<HTMLTextAreaElement>('[data-report-text]');
    if (!box) {
      box = document.createElement('textarea');
      box.setAttribute('data-report-text', '');
      box.readOnly = true;
      box.rows = 6;
      box.style.cssText = 'width:100%;max-width:100%;box-sizing:border-box;margin-top:8px';
      document.querySelector('[data-report-status]')?.after(box);
    }
    box.value = text;
    box.hidden = false;
    box.select();
    reportStatus('Could not copy automatically. The report is shown below: select it and copy it.');
  }
}
