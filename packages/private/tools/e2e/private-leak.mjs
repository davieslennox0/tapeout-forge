// Leak test: the circuit and salt must never reach a URL, request body, console line, browser storage or DOM.
// The secret file the page offers for download is the one allowed copy; it is captured from the download, not from disk.
// Manual run, not part of CI. Needs puppeteer-core and Chromium, a local anvil fork of chain 1952 with the
// PrivateTap deployed, and the Private page served with VITE_PRIVATE_TAP_ADDRESS set.
import puppeteer from 'puppeteer-core';
const SITE = process.env.SITE ?? 'http://127.0.0.1:8851/private.html';
const RPC = process.env.RPC ?? 'http://127.0.0.1:8546';
// Anvil's dev account 0, used only against a local fork. Never point RPC at a public network.
const ACCT = process.env.ACCT ?? '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const b = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], protocolTimeout: 1800000 });
const p = await b.newPage();
await p.setViewport({ width: 1100, height: 1000 });
const bodies = [], consoleLines = [];
p.on('request', (r) => bodies.push(r.url() + ' ' + (r.postData() ?? '')));
p.on('console', (m) => consoleLines.push(m.text()));
p.on('pageerror', (e) => consoleLines.push(String(e)));
p.on('dialog', (d) => d.accept());
await p.exposeFunction('__rpc', async (method, params) => {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
});
await p.evaluateOnNewDocument((acct) => {
  window.__blobs = [];
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { window.__blobs.push(blob); return orig(blob); };
  window.ethereum = { request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts') return [acct];
    if (method === 'eth_chainId') return '0x7a0';
    if (method === 'wallet_switchEthereumChain') return null;
    return window.__rpc(method, params); } };
}, ACCT);
const waitText = (id, re, ms = 900000) => p.waitForFunction((i, r) => new RegExp(r).test(document.getElementById(i).textContent), { timeout: ms, polling: 1000 }, id, re.source);
await p.goto(SITE, { waitUntil: 'load' });
await p.click('#hide-example');
await waitText('hide-out', /Hidden\./, 300000);
await p.click('#save-go');
await new Promise((r) => setTimeout(r, 1500));
const secretText = await p.evaluate(async () => (window.__blobs.length ? await window.__blobs[window.__blobs.length - 1].text() : ''));
if (!secretText.includes('"salt"')) throw new Error('secret file not captured');
const secret = JSON.parse(secretText);
await p.click('#wallet-connect');
await waitText('wallet-state', /Connected/, 60000);
await p.click('#reg-go'); await waitText('chain-out', /Register: confirmed|failed|Something went wrong/, 300000);
await p.$eval('#ask-x', (el) => (el.value = '3'));
await p.click('#ask-go'); await waitText('chain-out', /Ask \(question [^)]*\): confirmed|failed|Something went wrong/, 300000);
const id = await p.$eval('#ans-id', (el) => el.value);
await p.click('#ans-prove'); await waitText('ans-out', /Proof ready|could not|cannot|Only the owner|not be made|enough memory/, 1500000);
await p.click('#ans-send'); await waitText('ans-out', /Answer: confirmed|failed|Something went wrong/, 300000);
await p.click('#check-go'); await waitText('check-out', /verifies|does NOT|Could not/, 900000);

// Browser-side copies: storage, cookies, DOM.
const browserCopies = await p.evaluate(async () => {
  const out = [];
  out.push(document.documentElement.outerHTML);
  out.push(document.cookie);
  for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) out.push(s.key(i) + '=' + s.getItem(s.key(i)));
  const dbs = indexedDB.databases ? await indexedDB.databases() : [];
  out.push(JSON.stringify(dbs));
  return out.join('\n');
});

// The salt and netlist, in every form a leak could take.
const salt = BigInt(secret.salt);
const forms = [];
const addNum = (label, v) => {
  forms.push([label + ' dec', v.toString()]);
  forms.push([label + ' hex', v.toString(16)]);
  forms.push([label + ' 0x-hex', '0x' + v.toString(16)]);
  forms.push([label + ' hex64', v.toString(16).padStart(64, '0')]);
  forms.push([label + ' 0x-hex64', '0x' + v.toString(16).padStart(64, '0')]);
};
addNum('salt', salt);
secret.gates.forEach(([a, bb], i) => {
  const word = BigInt(a) + (BigInt(bb) << 24n);
  addNum(`gate${i}`, word);
  forms.push([`gate${i} a-dec`, String(a) + ',' + String(bb)]);
});
const haystacks = { requests: bodies.join('\n'), console: consoleLines.join('\n'), browser: browserCopies };
const leaks = [];
for (const [name, hay] of Object.entries(haystacks)) {
  for (const [label, needle] of forms) {
    // Short numbers can match inside other numbers: only long values are checked as substrings.
    if (needle.length < 6) continue;
    if (hay.includes(needle)) leaks.push(`${name}: ${label}`);
  }
}
console.log(JSON.stringify({ questionId: id ? 'set' : 'missing', gates: secret.gates.length, formsChecked: forms.length, requests: bodies.length, consoleLines: consoleLines.length, leaks }, null, 2));
await b.close();
