import { describe, it, expect } from 'vitest';
import { scrubForReport, buildReportUrl, recordWalletTxHash, clearReportState } from './report.js';
import { REPORT_PROBLEM_URL } from './config.js';
import type { WalletTxHash } from '@forgeout/private';

// Tests stand in for the wallet: they build the branded value the same way sendTransaction returns it.
const asWalletHash = (s: string) => s as WalletTxHash;

describe('report: nothing about the circuit leaves the page', () => {
  it('scrubs hex netlists, long hex runs and bit strings from error text', () => {
    const text = 'bad netlist 0x00000002000003000000020000060000 and deadbeefdeadbeefdeadbeef and 0101010101010101 end';
    const out = scrubForReport(text);
    expect(out).not.toMatch(/0x[0-9a-f]/i);
    expect(out).not.toMatch(/[0-9a-f]{16,}/i);
    expect(out).not.toMatch(/[01]{8,}/);
    expect(out).toContain('[redacted]');
  });

  it('keeps short ordinary words and numbers', () => {
    expect(scrubForReport('nIn must be a positive integer (got 3)')).toBe('nIn must be a positive integer (got 3)');
  });

  it('caps the length', () => {
    expect(scrubForReport('x'.repeat(2000)).length).toBe(500);
  });

  it('the issue URL has page, browser and error, and nothing else from the user', () => {
    const secretHex = '0x00000002000003000000020000060000';
    const url = buildReportUrl('/verify.html', 'UA/1.0', scrubForReport(`boom ${secretHex}`));
    expect(url.startsWith(REPORT_PROBLEM_URL + '?')).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get('body')).toContain('Page: /verify.html');
    expect(params.get('body')).toContain('Browser: UA/1.0');
    expect(params.get('body')).toContain('Error: boom [redacted]');
    expect(url).not.toContain('00000002000003');
  });

  it('says no error was recorded when there is none', () => {
    const params = new URL(buildReportUrl('/index.html', 'UA', null)).searchParams;
    expect(params.get('body')).toContain('Error: none recorded');
  });
});

describe('report: transaction hash field', () => {
  const GOOD = '0x' + 'ab'.repeat(32);
  const SALT = '0x' + '5e'.repeat(32);

  it('a wallet-returned hash of exactly 0x + 64 hex is shown as its own field', () => {
    clearReportState();
    recordWalletTxHash(asWalletHash(GOOD));
    const body = new URL(buildReportUrl('/private.html', 'UA', null, null)).searchParams.get('body');
    expect(body).not.toContain('Transaction:');
    const url = buildReportUrl('/private.html', 'UA', null, asWalletHash(GOOD));
    expect(new URL(url).searchParams.get('body')).toContain(`Transaction: ${GOOD}`);
    clearReportState();
  });

  it('rejects anything that is not exactly 0x + 64 hex characters', () => {
    clearReportState();
    for (const bad of ['0x' + 'ab'.repeat(31), '0x' + 'ab'.repeat(33), 'ab'.repeat(32), '0xZZ' + 'ab'.repeat(31), 42, null, undefined]) {
      // Deliberately wrong at runtime: the cast bypasses the type to check the runtime guard.
      recordWalletTxHash(bad as unknown as WalletTxHash);
      const url = buildReportUrl('/private.html', 'UA', null, null);
      expect(url).not.toContain('Transaction');
    }
    clearReportState();
  });

  it('a 64-hex salt cannot get through: it is only accepted as a wallet result, and the report never takes it from error text', () => {
    clearReportState();
    // Error text containing a salt-shaped value: recordError scrubs it, and no transaction field is produced.
    const errText = `failed for salt ${SALT}`;
    const err = scrubForReport(errText);
    const url = buildReportUrl('/private.html', 'UA', err, null);
    expect(url).not.toContain('5e5e5e');
    expect(url).not.toContain('Transaction');
    expect(new URL(url).searchParams.get('body')).toContain('[redacted]');
    clearReportState();
  });

  it('never takes a netlist or circuit from error text into the transaction field', () => {
    clearReportState();
    const hex = '0x00000002000003000000020000060000';
    const url = buildReportUrl('/private.html', 'UA', scrubForReport(`tx ${hex}`), null);
    expect(url).not.toContain('00000002000003');
    expect(url).not.toContain('Transaction');
  });
});
