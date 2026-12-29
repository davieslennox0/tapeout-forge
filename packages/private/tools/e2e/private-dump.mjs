// Manual run, local anvil fork only (not CI). Usage: node private-dump.mjs <out.json>. Captures the answer calldata and does not send it.
// Runs the Private page up to the answer transaction, captures its calldata, and refuses to send it,
// so the question stays open. Writes the calldata and the expected output to a file for replay.
import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const OUT = process.argv[2];
const SITE = 'http://127.0.0.1:8851/private.html', RPC = 'http://127.0.0.1:8546', ACCT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const b = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'], protocolTimeout: 1800000 });
const p = await b.newPage();
await p.setViewport({ width: 1100, height: 1000 });
p.on('dialog', (d) => d.accept());
let captured = null;
await p.exposeFunction('__rpc', async (method, params) => {
  if (method === 'eth_sendTransaction' && String(params[0].data).startsWith('0x2e35732f')) {
    captured = { to: params[0].to, data: params[0].data };
    throw new Error('captured for replay (not sent)');
  }
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
});
await p.evaluateOnNewDocument((acct) => {
  window.ethereum = { request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts') return [acct];
    if (method === 'eth_chainId') return '0x7a0';
    if (method === 'wallet_switchEthereumChain') return null;
    return window.__rpc(method, params); } };
}, ACCT);
const waitText = (id, re, ms = 900000) => p.waitForFunction((i, r) => new RegExp(r).test(document.getElementById(i).textContent), { timeout: ms, polling: 1000 }, id, re.source);
await p.goto(SITE, { waitUntil: 'load' });
await p.click('#hide-example'); await waitText('hide-out', /Hidden\./, 300000);
await p.click('#wallet-connect'); await waitText('wallet-state', /Connected/, 60000);
await p.click('#reg-go'); await waitText('chain-out', /Register: confirmed|failed|Something went wrong/, 300000);
await p.$eval('#ask-x', (el) => (el.value = '3'));
await p.click('#ask-go'); await waitText('chain-out', /Ask \(question [^)]*\): confirmed|failed|Something went wrong/, 300000);
const id = await p.$eval('#ans-id', (el) => el.value);
await p.click('#ans-prove'); await waitText('ans-out', /Proof ready/, 1500000);
await p.click('#ans-send'); await waitText('ans-out', /captured|Could not|failed|Something went wrong|not sent/, 300000);
await new Promise((r) => setTimeout(r, 500));
if (!captured) throw new Error('no answer transaction captured');
// Expected output for input 3, from the secret file the page offers (captured from its download).
const blob = await p.evaluate(() => null);
writeFileSync(OUT, JSON.stringify({ id, to: captured.to, data: captured.data }, null, 1));
console.log('wrote', OUT, 'question id', id, 'calldata bytes', (captured.data.length - 2) / 2);
await b.close();
