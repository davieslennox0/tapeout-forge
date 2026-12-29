import { describe, it, expect } from 'vitest';
import { scrubForReport, buildReportUrl } from './report.js';
import { REPORT_PROBLEM_URL } from './config.js';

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
