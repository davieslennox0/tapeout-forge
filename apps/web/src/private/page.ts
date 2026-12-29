// The Private page (testnet). Hide, register, ask, answer, check. Secrets live in this module's memory only:
// never in storage, never in a URL, never in a request other than the proof generation inside this tab.
import {
  checkSecretShape, checkPrivateLimits, computeCommitment, randomNetlist, randomSalt, buildProveInputs, evalSecretValue,
  encodeRegister, encodeAsk, encodeSubmit, encodeAnswer, SecretShapeError, sendTransaction, ensureTestnet, simulate,
  readQuestion, waitForReceipt, explorerTxUrl, plainError, type SecretNetlist, type Eip1193Provider, type WalletTxHash,
} from '@forgeout/private';
import { PRIVATE_TAP_ADDRESS, PRIVATE_CHAIN } from '../config.js';
import { readNetlist } from '../verify-lib.js';
import { installReportButtons, recordError, recordWalletTxHash, scrubForReport } from '../report.js';
import { proveInWorker, verifyInWorker, ProveError, type ProofResult } from './prover-client.js';

const base = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ZERO = '0x0000000000000000000000000000000000000000';

interface Secret { secret: SecretNetlist; salt: bigint; commit: bigint }
interface LastProof extends ProofResult { id: bigint; y: number }

// In memory only. Replaced when the page is reloaded; never written anywhere.
let secret: Secret | null = null;
let lastProof: LastProof | null = null;
let account: string | null = null;

const provider = (): Eip1193Provider => {
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (!eth) throw new Error('No wallet found. Install a browser wallet, then reload this page.');
  return eth;
};
const hex = (n: bigint) => '0x' + n.toString(16);
const say = (id: string, text: string): void => {
  $(id).textContent = text;
};
const notDeployed = () => PRIVATE_TAP_ADDRESS === '';

async function connect(): Promise<string> {
  const p = provider();
  const accounts = (await p.request({ method: 'eth_requestAccounts' })) as string[];
  account = accounts[0];
  await ensureTestnet(p, PRIVATE_CHAIN.chainIdHex);
  say('wallet-state', `Connected: ${account.slice(0, 6)}…${account.slice(-4)} on X Layer testnet`);
  ($('ask-owner') as HTMLInputElement).value ||= account;
  return account;
}

async function ensureAccount(): Promise<string> {
  if (account) {
    await ensureTestnet(provider(), PRIVATE_CHAIN.chainIdHex);
    return account;
  }
  return connect();
}

function link(hash: WalletTxHash): string {
  return `<a href="${explorerTxUrl(PRIVATE_CHAIN.explorer, hash)}" target="_blank" rel="noopener noreferrer">view on explorer</a>`;
}

/** Sends a transaction the wallet is asked to sign, after a simulation, then waits for the receipt. */
async function sendChecked(
  to: string,
  data: string,
  label: string,
  out: string,
  block: 'latest' | 'pending' = 'latest',
): Promise<{ hash: WalletTxHash; ok: boolean }> {
  const from = await ensureAccount();
  await simulate(provider(), from, to, data, block); // throws a plain sentence if it would revert
  say(out, `${label}: waiting for your wallet…`);
  const hash = await sendTransaction(provider(), { from, to, data, chainId: PRIVATE_CHAIN.chainIdHex });
  recordWalletTxHash(hash);
  $(out).innerHTML = `${label}: sent. ${link(hash)}. Waiting for confirmation…`;
  const ok = await waitForReceipt(provider(), hash, 180_000);
  $(out).innerHTML = ok
    ? `${label}: confirmed. ${link(hash)}.`
    : `${label}: the transaction failed on chain. ${link(hash)}.`;
  return { hash, ok };
}

// ---------- 1. Hide ----------
function setSecret(s: SecretNetlist, salt: bigint, commit: bigint): void {
  secret = { secret: s, salt, commit };
  $('hide-save').hidden = false;
  say('hide-out', `Hidden. Commitment: ${hex(commit).slice(0, 18)}…  (this is what goes on chain)`);
}

async function hideText(): Promise<void> {
  const nIn = Number(($('hide-nin') as HTMLInputElement).value);
  const nOut = Number(($('hide-nout') as HTMLInputElement).value);
  const text = ($('hide-text') as HTMLTextAreaElement).value;
  const nl = readNetlist('your netlist', { text, nIn, nOut });
  checkPrivateLimits(nl);
  const s: SecretNetlist = {
    nIn: nl.nIn,
    nOut: nl.nOut,
    gates: nl.gates.map((g) => {
      if (g.kind !== 'NAND') throw new SecretShapeError('only NAND gates');
      return [g.a, g.b] as [number, number];
    }),
  };
  checkSecretShape(s);
  const salt = randomSalt();
  setSecret(s, salt, await computeCommitment(s, salt));
}

async function hideExample(): Promise<void> {
  const nIn = Number(($('hide-nin') as HTMLInputElement).value);
  const nOut = Number(($('hide-nout') as HTMLInputElement).value);
  const s = randomNetlist(nIn, nOut, 16);
  const salt = randomSalt();
  setSecret(s, salt, await computeCommitment(s, salt));
}

function saveSecretFile(): void {
  if (!secret) return;
  const body = {
    type: 'forgeout-private-secret',
    version: 1,
    warning: 'Keep this file. It is the only copy of the secret. Losing it means no more answers. Never share it.',
    nIn: secret.secret.nIn,
    nOut: secret.secret.nOut,
    gates: secret.secret.gates,
    salt: secret.salt.toString(),
    commit: hex(secret.commit),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(body)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `forgeout-secret-${hex(secret.commit).slice(2, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say('hide-out', 'Secret file saved. Store it somewhere safe.');
}

async function loadSecretFile(file: File): Promise<void> {
  const body = JSON.parse(await file.text());
  if (body?.type !== 'forgeout-private-secret' || body.version !== 1) throw new Error('This is not a Forgeout secret file.');
  const s: SecretNetlist = { nIn: body.nIn, nOut: body.nOut, gates: body.gates };
  checkSecretShape(s);
  const salt = BigInt(body.salt);
  const commit = await computeCommitment(s, salt);
  if (hex(commit) !== body.commit) throw new Error('The secret file does not match its commitment. It may be damaged.');
  setSecret(s, salt, commit);
  say('hide-out', `Loaded. Commitment: ${hex(commit).slice(0, 18)}…`);
}

// ---------- 2. Register and ask ----------
async function register(): Promise<void> {
  if (notDeployed()) return say('chain-out', 'The contract is not deployed yet, so nothing can be sent.');
  if (!secret) return say('chain-out', 'Hide a netlist first (step 1).');
  const asker = ($('reg-asker') as HTMLInputElement).value.trim() || ZERO;
  const window = Number(($('reg-window') as HTMLSelectElement).value);
  const data = encodeRegister(secret.commit, secret.secret.nIn, secret.secret.nOut, asker, window);
  await sendChecked(PRIVATE_TAP_ADDRESS, data, 'Register', 'chain-out');
}

async function ask(): Promise<void> {
  if (notDeployed()) return say('chain-out', 'The contract is not deployed yet, so nothing can be sent.');
  const owner = ($('ask-owner') as HTMLInputElement).value.trim();
  const commitText = ($('ask-commit') as HTMLInputElement).value.trim() || (secret ? hex(secret.commit) : '');
  const x = Number(($('ask-x') as HTMLInputElement).value);
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) return say('chain-out', 'Enter the owner’s address.');
  if (!/^0x[0-9a-fA-F]+$/.test(commitText)) return say('chain-out', 'Enter the commitment.');
  if (!Number.isInteger(x) || x < 0) return say('chain-out', 'Enter an input number.');
  const data = encodeAsk(owner, BigInt(commitText), x);
  const from = await ensureAccount();
  // Simulate on 'pending': the ask must land in a block after the registration, and 'latest' is that block.
  const idHex = await simulate(provider(), from, PRIVATE_TAP_ADDRESS, data, 'pending');
  const id = BigInt(idHex);
  ($('ans-id') as HTMLInputElement).value = id.toString();
  await sendChecked(PRIVATE_TAP_ADDRESS, data, `Ask (question ${id.toString().slice(0, 12)}…)`, 'chain-out', 'pending');
}

// ---------- 3. Answer ----------
async function makeProof(): Promise<void> {
  const out = 'ans-out';
  try {
    if (notDeployed()) return say(out, 'The contract is not deployed yet.');
    if (!secret) return say(out, 'Hide a netlist or load your secret file first (step 1).');
    const from = await ensureAccount();
    const id = BigInt(($('ans-id') as HTMLInputElement).value.trim());
    const q = await readQuestion(provider(), PRIVATE_TAP_ADDRESS, id);
    if (q.owner.toLowerCase() !== from.toLowerCase()) return say(out, 'Only the owner of this circuit can answer. Switch to the owner’s wallet.');
    if (q.answered) return say(out, 'This question has already been answered.');
    if (q.commit !== secret.commit) return say(out, 'This question is about a different circuit than the one you hid.');
    if (Math.floor(Date.now() / 1000) > q.deadline) return say(out, 'The deadline for this question has passed.');
    const inputs = buildProveInputs({
      secret: secret.secret,
      salt: secret.salt,
      commit: secret.commit,
      x: q.x,
      binding: [BigInt(PRIVATE_CHAIN.chainId), BigInt(PRIVATE_TAP_ADDRESS), BigInt(from), id],
    });
    const y = evalSecretValue(secret.secret, q.x);
    say(out, 'Making the proof. The first time downloads about 16 MB.');
    const result = await proveInWorker(inputs, {
      base,
      vk: lastProof?.vk,
      onStage: (s) => say(out, s === 'setup' ? 'Loading the prover…' : s === 'witness' ? 'Working out the witness…' : 'Proving (this takes a few seconds)…'),
    });
    lastProof = { ...result, id, y };
    ($('ans-send') as HTMLButtonElement).disabled = false;
    ($('check-go') as HTMLButtonElement).disabled = false;
    say(out, `Proof ready (${result.proof.length} bytes). Sending it will make the answer ${y} public, even if the transaction fails.`);
  } catch (e) {
    if (e instanceof ProveError) return say(out, e.message);
    recordError(String((e as Error).message));
    say(out, plainError(e));
  }
}

async function sendAnswer(): Promise<void> {
  if (!lastProof) return;
  if (!window.confirm(`Sending makes the answer (${lastProof.y}) public, even if the transaction fails. Send it?`)) return;
  try {
    const data = encodeSubmit(lastProof.id, lastProof.y, lastProof.proof);
    await sendChecked(PRIVATE_TAP_ADDRESS, data, 'Answer', 'ans-out');
  } catch (e) {
    recordError(String((e as Error).message));
    say('ans-out', plainError(e));
  }
}

// ---------- 4. Check ----------
async function check(): Promise<void> {
  if (!lastProof) return;
  say('check-out', 'Checking…');
  try {
    const ok = await verifyInWorker(lastProof.proof, lastProof.publicInputs, base, lastProof.vk);
    say('check-out', ok ? 'The proof verifies for this question.' : 'The proof does NOT verify.');
  } catch (e) {
    recordError(String((e as Error).message));
    say('check-out', 'Could not check the proof in this browser. The page is otherwise unaffected.');
  }
}

function wire(): void {
  installReportButtons();
  const on = (id: string, fn: () => unknown) => $(id).addEventListener('click', () => void Promise.resolve().then(fn).catch((e) => {
    recordError(String((e as Error).message));
    console.error('action failed:', scrubForReport(String((e as Error)?.stack ?? e)));
    say('chain-out', plainError(e));
  }));
  on('hide-go', hideText);
  on('hide-example', hideExample);
  on('save-go', saveSecretFile);
  on('wallet-connect', connect);
  on('reg-go', register);
  on('ask-go', ask);
  on('ans-prove', makeProof);
  on('ans-send', sendAnswer);
  on('check-go', check);
  $('load-file').addEventListener('change', (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) loadSecretFile(f).catch((e) => say('hide-out', (e as Error).message));
  });
  if (notDeployed()) say('chain-out', 'The contract is not deployed yet. Hiding and proving still work here.');
}

wire();
