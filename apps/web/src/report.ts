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

export function installReportButtons(): void {
  window.addEventListener('error', (e) => recordError(String(e.message)));
  window.addEventListener('unhandledrejection', (e) => recordError(String((e.reason as Error)?.message ?? e.reason)));
  document.querySelectorAll<HTMLButtonElement>('[data-report-problem]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = buildReportUrl(location.pathname, navigator.userAgent, lastError, lastTxHash);
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  });
}
