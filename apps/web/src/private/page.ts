// The Private page (testnet). Hide, save, register, ask, answer, check, and look up a question.
// Secrets live in this module's memory only, and as the text the person saves or copies. Never in storage,
// never in a URL, never in a request other than the proof generation inside this tab.
import {
  checkSecretShape, checkPrivateLimits, computeCommitment, randomSalt, EXAMPLES, buildProveInputs, evalSecretValue,
  encodeRegister, encodeAsk, encodeSubmit, SecretShapeError, sendTransaction, ensureTestnet,
  testnetAddParams, simulate, readQuestion, readAnswer, questionStatus, waitForReceipt, explorerTxUrl, plainError, PlainError,
  encodeSecretFile, decodeSecretFile, checkSecretRecord, onAccountsChanged, onChainChanged,
  type SecretNetlist, type Eip1193Provider, type WalletTxHash,
} from '@forgeout/private';
import { PRIVATE_TAP_ADDRESS, PRIVATE_CHAIN } from '../config.js';
import { NETWORK_MESSAGE, isNetworkFailure, checkFunds, describeFailure, isCancelled, isInsufficientFunds, NoFundsError, reportOf, rpcReader, StepError, stepError, waitForOnchainMatch, headBlock, type Expectation, type SendOutcome } from '@forgeout/private';
import { readNetlist } from '../verify-lib.js';
import { installReportButtons, recordError, recordWalletTxHash } from '../report.js';
import { proveInWorker, verifyInWorker, ProveError, type ProofResult } from './prover-client.js';

const base = import.meta.env.BASE_URL;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------- wizard: one step at a time ----------
// Each step is a block marked data-step. A step moves on by itself once it is confirmed (see advance()).
const STEPS = ['hide', 'save', 'connect', 'register', 'ask', 'answer'] as const;
type StepId = (typeof STEPS)[number];
const TITLES: Record<StepId, string> = { hide: 'Hide', save: 'Save', connect: 'Connect', register: 'Register', ask: 'Ask', answer: 'Answer' };
const DONE_INDEX = STEPS.length;
let stepIndex = 0;
/** What has been confirmed on chain for the current secret. Reset when a new secret is hidden. */
const progress = { registered: false, asked: false, answered: false };
/** The explorer link and the output of the answer that finished the flow. */
let lastAnswer: { hash: WalletTxHash; y: number } | null = null;
const isDone: Record<StepId, () => boolean> = {
  hide: () => secret !== null,
  save: () => secretKept && ($('saved-check') as HTMLInputElement).checked,
  connect: () => account !== null,
  register: () => progress.registered,
  ask: () => progress.asked,
  answer: () => progress.answered,
};

function renderWizard(): void {
  const current = stepIndex >= DONE_INDEX ? 'done' : STEPS[stepIndex];
  document.querySelectorAll<HTMLElement>('[data-step]').forEach((el) => {
    el.hidden = el.dataset.step !== current;
  });
  $('wiz-progress').textContent = stepIndex >= DONE_INDEX ? 'Finished' : `Step ${stepIndex + 1} of ${STEPS.length}: ${TITLES[STEPS[stepIndex]]}`;
  ($('wiz-back') as HTMLButtonElement).disabled = stepIndex === 0;
  $('ask-switches').hidden = !(exampleKey !== null && current === 'ask');
  $('ask-x-wrap').hidden = exampleKey !== null;
}

/** Moves on past every step that is already confirmed, so the next thing to do is always on screen. */
function advance(): void {
  while (stepIndex < DONE_INDEX && isDone[STEPS[stepIndex]]()) stepIndex += 1;
  renderWizard();
  if (stepIndex < DONE_INDEX || lastAnswer) $('wizard').scrollIntoView({ block: 'start' });
}

function wizBack(): void {
  stepIndex = Math.max(0, stepIndex - 1);
  say('wiz-out', '');
  renderWizard();
  $('wizard').scrollIntoView({ block: 'start' });
}

/** Starts again from the first step. Clears the circuit from this tab. */
function resetAll(): void {
  secret = null;
  secretKept = false;
  lastProof = null;
  lastAnswer = null;
  progress.registered = false;
  progress.asked = false;
  progress.answered = false;
  exampleKey = null;
  ['ex-s0', 'ex-s1', 'ex-s2'].forEach((id) => ((($(id) as HTMLInputElement).checked = false)));
  ($('saved-check') as HTMLInputElement).checked = false;
  ($('secret-box-wrap') as HTMLElement).hidden = true;
  ($('hide-text') as HTMLTextAreaElement).value = '';
  ($('ans-prove') as HTMLElement).hidden = false;
  ($('ans-send') as HTMLElement).hidden = true;
  ($('ans-confirm') as HTMLElement).hidden = true;
  ($('start-confirm') as HTMLElement).hidden = true;
  ['hide-out', 'save-out', 'reg-out', 'ask-out', 'ans-out', 'wiz-out'].forEach((id) => say(id, ''));
  stepIndex = 0;
  updateGate();
  renderWizard();
}

/** Shows what the answer should be for the switches chosen. Switch 1 is bit 0 of input x. */
function updateExample(): void {
  if (!exampleKey) return;
  const ex = EXAMPLES[exampleKey];
  const ids = ['ex-s0', 'ex-s1', 'ex-s2'];
  const x = ids.reduce((acc, id, j) => acc | ((($(id) as HTMLInputElement).checked ? 1 : 0) << j), 0);
  const y = evalSecretValue(ex.netlist, x);
  ($('ask-x') as HTMLInputElement).value = String(x);
  $('ex-expect').textContent = `The answer should be ${y}.`;
}

/** A link (or a button) that runs an action and shows any error in its output. */
function actionLink(id: string, out: string, fn: () => unknown): void {
  linkAction(id, () => void Promise.resolve().then(fn).catch((e) => fail(out, e)));
}

function toggleBetween(show: string, hide: string): void {
  $(show).hidden = !$(show).hidden;
  $(hide).hidden = true;
}

function toggleSection(id: string): void {
  $(id).hidden = !$(id).hidden;
  if (!$(id).hidden) $(id).scrollIntoView({ block: 'start' });
}

/** The finish screen: the answer, its explorer link, and the next choices. */
function showDone(): void {
  if (!lastAnswer) return;
  $('done-text').textContent = `Done. You proved the answer is ${lastAnswer.y} without showing the circuit.`;
  ($('done-link') as HTMLAnchorElement).href = explorerTxUrl(PRIVATE_CHAIN.explorer, lastAnswer.hash);
}

/** Back to the Ask step, keeping the circuit and its registration. */
function askAnother(): void {
  progress.asked = false;
  progress.answered = false;
  lastProof = null;
  lastAnswer = null;
  ($('ans-prove') as HTMLElement).hidden = false;
  ($('ans-send') as HTMLElement).hidden = true;
  ($('ans-confirm') as HTMLElement).hidden = true;
  $('start-confirm').hidden = true;
  stepIndex = STEPS.indexOf('ask');
  say('ask-out', '');
  renderWizard();
  $('wizard').scrollIntoView({ block: 'start' });
}

/** A link that does its job in place, without jumping to the top of the page. */
function linkAction(id: string, fn: () => void): void {
  $(id).addEventListener('click', (ev) => {
    ev.preventDefault();
    fn();
  });
}
const ZERO = '0x0000000000000000000000000000000000000000';

interface Secret { secret: SecretNetlist; salt: bigint; commit: bigint }
interface LastProof extends ProofResult { id: bigint; y: number }

// In memory only. Gone on reload; the saved text is the only copy.
let secret: Secret | null = null;
let secretKept = false; // saved (downloaded or copied), or restored from a file or paste
let lastProof: LastProof | null = null;
let account: string | null = null;
let listening = false;

const hex = (n: bigint) => '0x' + n.toString(16);
const say = (id: string, text: string): void => {
  $(id).textContent = text;
};
const notDeployed = () => PRIVATE_TAP_ADDRESS === '';
/** Green "Verified" or red "Rejected" above a result. Grey when the check could not run. */
function badge(id: string, kind: 'verified' | 'rejected' | 'not-run' | null): void {
  const el = $(id);
  if (!kind) {
    el.hidden = true;
    return;
  }
  const looks = {
    verified: { text: 'Verified', bg: '#E6F4EA', fg: '#137333', border: '#34A853' },
    rejected: { text: 'Rejected', bg: '#FCE8E6', fg: '#A50E0E', border: '#D93025' },
    'not-run': { text: 'Not run', bg: '#2A2F36', fg: '#B7BEC4', border: '#3A4149' },
  }[kind];
  el.hidden = false;
  el.textContent = looks.text;
  el.style.cssText = `display:inline-block;margin-top:12px;padding:4px 12px;border-radius:999px;font-weight:600;font-size:14px;background:${looks.bg};color:${looks.fg};border:1px solid ${looks.border}`;
}

/** The two ways to reach a wallet, always both: phones and computers. */
const NO_WALLET_PHONE = "On a phone: open this page in your wallet app's browser";
const NO_WALLET_COMPUTER = 'On a computer: install a wallet extension';

/** The wallet, or a plain sentence saying there is none. */
function provider(): Eip1193Provider {
  const eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (!eth) throw new PlainError(`No wallet found. ${NO_WALLET_PHONE}. ${NO_WALLET_COMPUTER}, then reload this page.`);
  return eth;
}

/** Every read goes through the testnet RPC, with the fallback URL. The wallet is used only to connect, switch
 *  network and send. */
const reader: Eip1193Provider = rpcReader([PRIVATE_CHAIN.rpc, PRIVATE_CHAIN.rpcFallback]);

/** Shows an error where it happened. A step failure names the step and shows the wallet's code and message.
 *  The original error is kept for the problem report. */
function fail(out: string, e: unknown): void {
  recordError(reportOf(e));
  if (isNetworkFailure(e)) {
    say(out, NETWORK_MESSAGE);
    return;
  }
  console.error('action failed:', (e as Error)?.name ?? 'error');
  if (e instanceof NoFundsError) {
    showNoFunds(out, e.address);
    return;
  }
  say(out, plainError(e));
}

/** The "no test OKB" message, with the faucet link and a copy-address button. */
function showNoFunds(out: string, address: string): void {
  const box = $(out);
  box.textContent = '';
  box.append('This wallet has no test OKB. ');
  const faucet = document.createElement('a');
  faucet.href = PRIVATE_CHAIN.faucet;
  faucet.target = '_blank';
  faucet.rel = 'noopener noreferrer';
  faucet.textContent = 'Get test OKB from the faucet';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn btn-small';
  copy.textContent = 'Copy address';
  const status = document.createElement('span');
  status.className = 'muted';
  status.style.marginLeft = '8px';
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(address).then(
      () => (status.textContent = 'Address copied.'),
      () => (status.textContent = `Could not copy. The address is ${address}`),
    );
  });
  box.append(faucet, ' ', copy, status);
}

/** Wires a button to an action. Any error goes to that section's output. */
function on(button: string, out: string, action: () => unknown): void {
  $(button).addEventListener('click', () => void Promise.resolve().then(action).catch((e) => fail(out, e)));
}

// ---------- wallet ----------
function listen(p: Eip1193Provider): void {
  const events = p as unknown as { on?: (name: string, fn: (...a: unknown[]) => void) => void };
  if (listening || typeof events.on !== 'function') return;
  listening = true;
  events.on('accountsChanged', (accs) => {
    const previous = account;
    const r = onAccountsChanged(accs as string[]);
    account = r.account;
    // The owner field follows the wallet only if it still holds the previous account (not something typed).
    const owner = $('ask-owner') as HTMLInputElement;
    if (r.account && (owner.value === '' || owner.value === previous)) owner.value = r.account;
    say('wallet-state', r.message);
  });
  events.on('chainChanged', (cid) => {
    const r = onChainChanged(String(cid));
    account = r.account;
    say('wallet-state', r.message);
  });
}

async function connect(): Promise<string> {
  const p = provider();
  let accounts: string[];
  try {
    accounts = (await p.request({ method: 'eth_requestAccounts' })) as string[];
  } catch (e) {
    throw stepError('approval', e, 'wallet');
  }
  if (!accounts.length) throw new PlainError('The wallet did not give an account. Unlock it and try again.');
  account = accounts[0];
  await ensureTestnet(p, PRIVATE_CHAIN.chainIdHex, testnetAddParams(PRIVATE_CHAIN));
  listen(p);
  advance();
  say('wallet-state', `Connected: ${account.slice(0, 6)}…${account.slice(-4)} on X Layer testnet`);
  ($('ask-owner') as HTMLInputElement).value ||= account;
  return account;
}

async function ensureAccount(): Promise<string> {
  if (!account) return connect();
  await ensureTestnet(provider(), PRIVATE_CHAIN.chainIdHex, testnetAddParams(PRIVATE_CHAIN));
  return account;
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
  expect: (from: string) => Expectation,
  block: 'latest' | 'pending' = 'latest',
): Promise<{ hash: WalletTxHash; ok: boolean }> {
  const from = await ensureAccount();
  await simulate(reader, from, to, data, block); // a revert becomes a step error that names the simulation step
  try {
    await checkFunds(reader, from, to, data); // throws NoFundsError when the balance is too low
  } catch (e) {
    if (e instanceof NoFundsError) throw e;
    throw stepError('balance', e, 'node');
  }
  // The block before sending, so the chain search only looks at blocks after it. If the read fails the send still goes ahead.
  const startBlock = await headBlock(reader).catch(() => null);
  say(out, `${label}: waiting for your wallet…`);
  let outcome: SendOutcome;
  try {
    outcome = await sendTransaction(provider(), { from, to, data, chainId: PRIVATE_CHAIN.chainIdHex });
  } catch (e) {
    // The wallet's own "insufficient balance" wording gets the same message as the balance check.
    if (isInsufficientFunds(describeFailure(e))) throw new NoFundsError(from, 0n, 0n);
    throw stepError(isCancelled(describeFailure(e)) ? 'approval' : 'sending', e, 'wallet');
  }
  let hash: WalletTxHash;
  if (outcome.hash !== null) {
    hash = outcome.hash;
  } else {
    // The wallet gave no usable hash. It may still have sent: look on chain for this action's event.
    recordError(`no usable hash from the wallet; return shape: ${outcome.shape}`);
    say(out, `${label}: Checking whether it went through…`);
    const from0 = startBlock ?? (await headBlock(reader).catch(() => 0n)) - 300n;
    const found = await waitForOnchainMatch(reader, PRIVATE_TAP_ADDRESS, expect(from), from0 < 0n ? 0n : from0);
    if (!found) {
      throw new PlainError(`We couldn't confirm it. Check your wallet's activity before trying again. (The wallet returned: ${outcome.shape}.)`);
    }
    hash = found;
  }
  recordWalletTxHash(hash);
  $(out).innerHTML = `${label}: sent. ${link(hash)}. Waiting for confirmation…`;
  const ok = await waitForReceipt(reader, hash, 180_000);
  $(out).innerHTML = ok ? `${label}: confirmed. ${link(hash)}.` : `${label}: the transaction failed on chain. ${link(hash)}.`;
  return { hash, ok };
}

// ---------- copy, with a button next to each full value ----------
async function copyText(text: string, out: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    say(out, `${what} copied.`);
  } catch {
    say(out, `Could not copy here. Select the text and copy it yourself.`);
  }
}

/** A full value with a copy button. Built from DOM nodes, never from HTML strings. */
function fullValue(container: HTMLElement, label: string, value: string, out: string): void {
  const row = document.createElement('div');
  row.style.cssText = 'margin-top:8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center';
  const name = document.createElement('span');
  name.className = 'muted';
  name.textContent = `${label}: `;
  const v = document.createElement('code');
  v.className = 'mono';
  v.style.cssText = 'word-break:break-all;font-size:14px';
  v.textContent = value;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-small';
  btn.textContent = `Copy ${label.toLowerCase()}`;
  btn.addEventListener('click', () => void copyText(value, out, label));
  row.append(name, v, btn);
  container.appendChild(row);
}

// ---------- secret: Hide, save, copy, paste, load ----------
function setSecret(s: SecretNetlist, salt: bigint, commit: bigint, kept: boolean): void {
  secret = { secret: s, salt, commit };
  secretKept = kept;
  lastProof = null;
  ($('secret-box-wrap') as HTMLElement).hidden = true;
  progress.registered = false;
  progress.asked = false;
  progress.answered = false;
  ($('ans-prove') as HTMLElement).hidden = false;
  ($('ans-send') as HTMLElement).hidden = true;
  ($('check-go') as HTMLButtonElement).disabled = true;
  ($('ans-send') as HTMLButtonElement).disabled = true;
  say('hide-out', `Hidden. Commitment: ${hex(commit).slice(0, 18)}…  (this is what goes on chain)`);
  updateGate();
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
  setSecret(s, salt, await computeCommitment(s, salt), false);
  advance();
}

/** The ready-made circuit chosen, if any. Its switches are set in the Ask step. */
let exampleKey: keyof typeof EXAMPLES | null = null;

/** Hides one of the ready-made circuits, so it can be tried without pasting a netlist. */
async function useExample(key: keyof typeof EXAMPLES): Promise<void> {
  const ex = EXAMPLES[key];
  const salt = randomSalt();
  setSecret(ex.netlist, salt, await computeCommitment(ex.netlist, salt), false);
  exampleKey = key;
  updateExample();
  advance();
}

function secretText(): string {
  if (!secret) throw new PlainError('Hide a netlist first (step 1).');
  return encodeSecretFile({ secret: secret.secret, salt: secret.salt, commit: secret.commit });
}

function saveSecretFile(): void {
  const text = secretText();
  const commit = secret!.commit;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `forgeout-secret-${hex(commit).slice(2, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  secretKept = true;
  say('save-out', 'Tried to download the secret file. If nothing was saved, use Copy secret instead.');
  updateGate();
  advance();
}

/** Copies the secret. If the browser blocks copying, the secret is shown in a box to select and copy by hand. */
async function copySecret(): Promise<void> {
  const text = secretText();
  let copied = false;
  try {
    if (!navigator.clipboard) throw new Error('no clipboard');
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    copied = false;
  }
  if (copied) {
    secretKept = true;
    ($('secret-box-wrap') as HTMLElement).hidden = true;
    say('save-out', 'Secret copied. Paste it somewhere safe. Anyone with it can answer for this circuit.');
  } else {
    showSecretBox(text);
  }
  updateGate();
  advance();
}

/** The secret, shown for selecting and copying by hand. The secret counts as saved once it is on screen. */
function showSecretBox(text: string): void {
  secretKept = true;
  ($('secret-box') as HTMLTextAreaElement).value = text;
  ($('secret-box-text') as HTMLElement).textContent = 'Copying is blocked here. Select this text and copy it.';
  ($('secret-box-wrap') as HTMLElement).hidden = false;
  say('save-out', '');
  ($('secret-box') as HTMLTextAreaElement).select();
}

/** Restores a secret from its text (a file or a paste). Refused unless it opens its commitment. */
async function restoreSecret(text: string, source: string): Promise<void> {
  let r: ReturnType<typeof decodeSecretFile>;
  try {
    r = decodeSecretFile(text);
    await checkSecretRecord(r, computeCommitment);
  } catch (e) {
    // The reason is our own sentence (not a crash), so it is shown as it is.
    if (e instanceof SecretShapeError) throw new PlainError(e.message);
    throw e;
  }
  secret = { secret: r.secret, salt: r.salt, commit: r.commit };
  secretKept = true;
  lastProof = null;
  say('hide-out', `Restored from ${source}. Commitment: ${hex(r.commit).slice(0, 18)}…`);
  updateGate();
  advance();
}

// ---------- gate: Register needs a saved secret and the tick ----------
function updateGate(): void {
  const box = $('saved-check') as HTMLInputElement;
  box.disabled = !secretKept;
  say('save-hint', secretKept ? '' : 'Save or copy the secret first.');
  const ticked = box.checked;
  let reason = '';
  if (!secret) reason = 'Hide a netlist or restore your secret first (step 1).';
  else if (!secretKept) reason = 'Save or copy the secret first.';
  else if (!ticked) reason = 'Tick “I saved it” to continue.';
  say('reg-gate', reason);
  ($('reg-go') as HTMLButtonElement).disabled = reason !== '';
  renderWizard();
}

// ---------- register and ask ----------
async function register(): Promise<void> {
  if (notDeployed()) throw new PlainError('The contract is not deployed yet, so nothing can be sent.');
  if (!secret || !secretKept || !($('saved-check') as HTMLInputElement).checked) {
    throw new PlainError('Save the secret and tick “I saved it” first.');
  }
  const asker = ($('reg-asker') as HTMLInputElement).value.trim() || ZERO;
  if (asker !== ZERO && !/^0x[0-9a-fA-F]{40}$/.test(asker)) throw new PlainError('The allowed asker must be an address, or blank.');
  const window = Number(($('reg-window') as HTMLSelectElement).value);
  const data = encodeRegister(secret.commit, secret.secret.nIn, secret.secret.nOut, asker, window);
  const r = await sendChecked(PRIVATE_TAP_ADDRESS, data, 'Register', 'reg-out', (owner) => ({ kind: 'register', owner, commit: secret!.commit }));
  if (r.ok) progress.registered = true;
  advance();
}

/** Shows the new question id, full, with a copy button, and fills the answer field. */
function showQuestionId(id: bigint): void {
  const box = $('ask-id-box');
  box.textContent = '';
  const t = document.createElement('div');
  t.textContent = 'Question id (copy it to answer or look it up later):';
  box.appendChild(t);
  fullValue(box, 'Question id', id.toString(), 'ask-out');
  ($('ans-id') as HTMLInputElement).value = id.toString();
}

async function ask(): Promise<void> {
  if (notDeployed()) throw new PlainError('The contract is not deployed yet, so nothing can be sent.');
  const owner = ($('ask-owner') as HTMLInputElement).value.trim();
  const commitText = ($('ask-commit') as HTMLInputElement).value.trim() || (secret ? hex(secret.commit) : '');
  const x = Number(($('ask-x') as HTMLInputElement).value);
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new PlainError('Enter the owner’s address.');
  if (!/^0x[0-9a-fA-F]+$/.test(commitText)) throw new PlainError('Enter the commitment.');
  if (!Number.isInteger(x) || x < 0) throw new PlainError('Enter an input number.');
  const data = encodeAsk(owner, BigInt(commitText), x);
  const from = await ensureAccount();
  // Simulate on 'pending': the ask must land in a block after the registration, and 'latest' is that block.
  const idHex = await simulate(reader, from, PRIVATE_TAP_ADDRESS, data, 'pending');
  const id = BigInt(idHex);
  showQuestionId(id);
  const r = await sendChecked(PRIVATE_TAP_ADDRESS, data, 'Ask', 'ask-out', (asker) => ({ kind: 'ask', asker, commit: BigInt(commitText) }), 'pending');
  if (r.ok) progress.asked = true;
  advance();
  showQuestionId(id);
}

// ---------- answer ----------
async function makeProof(): Promise<void> {
  const out = 'ans-out';
  if (notDeployed()) throw new PlainError('The contract is not deployed yet.');
  if (!secret) throw new PlainError('Hide a netlist or restore your secret first (step 1).');
  const from = await ensureAccount();
  const idText = ($('ans-id') as HTMLInputElement).value.trim();
  if (!/^[0-9]+$/.test(idText)) throw new PlainError('Enter the question id as a number.');
  const id = BigInt(idText);
  const q = await readQuestion(reader, PRIVATE_TAP_ADDRESS, id);
  if (q.owner.toLowerCase() !== from.toLowerCase()) throw new PlainError('Only the owner of this circuit can answer. Switch to the owner’s wallet.');
  if (q.answered) throw new PlainError('This question has already been answered.');
  if (q.commit !== secret.commit) throw new PlainError('This question is about a different circuit than the one you hid or restored.');
  if (Math.floor(Date.now() / 1000) > q.deadline) throw new PlainError('The deadline for this question has passed.');
  try {
    const inputs = buildProveInputs({
      secret: secret.secret,
      salt: secret.salt,
      commit: secret.commit,
      x: q.x,
      binding: [BigInt(PRIVATE_CHAIN.chainId), BigInt(PRIVATE_TAP_ADDRESS), BigInt(from), id],
    });
    const y = evalSecretValue(secret.secret, q.x);
    say(out, 'Making the proof. The first time loads about 16 MB in the background. Nothing is saved to your files.');
    const firstTime = !lastProof;
    const t0 = performance.now();
    const result = await proveInWorker(inputs, {
      base,
      vk: lastProof?.vk,
      onStage: (s) => say(out, s === 'setup' ? 'Loading the prover…' : s === 'witness' ? 'Working out the witness…' : 'Proving (this takes a few seconds)…'),
    });
    lastProof = { ...result, id, y };
    ($('ans-send') as HTMLButtonElement).disabled = false;
    ($('ans-prove') as HTMLElement).hidden = true;
    ($('ans-send') as HTMLElement).hidden = false;
    ($('check-go') as HTMLButtonElement).disabled = false;
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    say(out, `Proof ready in ${secs} s${firstTime ? ' (including loading the prover)' : ''}, ${result.proof.length} bytes. Sending it will make the answer ${y} public, even if the transaction fails.`);
  } catch (e) {
    if (e instanceof ProveError) throw new PlainError(e.message); // fixed sentences only
    throw e;
  }
}

/** Step 1 of sending an answer: shows the in-page confirmation. Nothing is sent until "Send it". */
function askAnswerConfirm(): void {
  if (!lastProof) throw new PlainError('Make the proof first.');
  $('ans-confirm-text').textContent = `This makes the answer ${lastProof.y} public, even if the transaction fails.`;
  $('ans-confirm').hidden = false;
  say('ans-out', 'Confirm below to send the answer, or cancel.');
}

/** Step 2: the person chose "Send it". */
async function sendAnswer(): Promise<void> {
  if (!lastProof) throw new PlainError('Make the proof first.');
  const data = encodeSubmit(lastProof.id, lastProof.y, lastProof.proof);
  const answeredId = lastProof.id;
  const answeredY = lastProof.y;
  const r = await sendChecked(PRIVATE_TAP_ADDRESS, data, 'Answer', 'ans-out', () => ({ kind: 'answer', id: answeredId }));
  if (r.ok) {
    progress.answered = true;
    lastAnswer = { hash: r.hash, y: answeredY };
    showDone();
  }
  advance();
}

// ---------- check ----------
async function check(): Promise<void> {
  if (!lastProof) throw new PlainError('Make a proof first.');
  say('check-out', 'Checking…');
  badge('check-badge', null);
  try {
    const ok = await verifyInWorker(lastProof.proof, lastProof.publicInputs, base, lastProof.vk);
    badge('check-badge', ok ? 'verified' : 'rejected');
    say('check-out', ok ? 'The proof verifies for this question.' : 'The proof does NOT verify.');
  } catch {
    recordError('check could not run');
    badge('check-badge', 'not-run');
    say('check-out', 'Could not check the proof in this browser. The page is otherwise unaffected.');
  }
}

// ---------- look up (no wallet) ----------
function parseQuestionId(text: string): bigint {
  const t = text.trim();
  if (/^[0-9]+$/.test(t) || /^0x[0-9a-fA-F]+$/.test(t)) return BigInt(t);
  throw new PlainError('Enter the question id as a number.');
}

async function lookup(): Promise<void> {
  const out = $('look-out');
  if (notDeployed()) throw new PlainError('The contract is not deployed yet.');
  const id = parseQuestionId(($('look-id') as HTMLInputElement).value);
  const q = await readQuestion(reader, PRIVATE_TAP_ADDRESS, id);
  const a = await readAnswer(reader, PRIVATE_TAP_ADDRESS, id);
  const now = Math.floor(Date.now() / 1000);
  const status = questionStatus(q, a, now);
  out.textContent = '';
  const rows: [string, string][] = [
    ['Status', status === 'none' ? 'no question with this id on testnet' : status === 'answered' ? 'answered' : status === 'open' ? 'open: can still be answered' : 'expired: the deadline has passed'],
  ];
  if (status !== 'none') {
    rows.push(['Input x', String(q.x)]);
    rows.push(['Answer', a.answered ? String(a.y) : 'not answered yet']);
    rows.push(['Deadline', `${new Date(q.deadline * 1000).toLocaleString()}${status === 'open' ? ` (${Math.max(0, Math.round((q.deadline - now) / 60))} min left)` : ''}`]);
  }
  for (const [k, v] of rows) {
    const p = document.createElement('div');
    p.style.marginTop = '6px';
    p.textContent = `${k}: ${v}`;
    out.appendChild(p);
  }
  if (status !== 'none') {
    fullValue(out, 'Owner', q.owner, 'look-out');
    fullValue(out, 'Commitment', hex(q.commit), 'look-out');
    fullValue(out, 'Question id', id.toString(), 'look-out');
  }
}

// ---------- no wallet ----------
function showNoWallet(): void {
  if ((window as unknown as { ethereum?: unknown }).ethereum) return;
  ($('sec-nowallet') as HTMLElement).hidden = false;
  say('nowallet-text', `No wallet was found in this browser. ${NO_WALLET_PHONE} (copy the link below and open it there), or ${NO_WALLET_COMPUTER}, then reload. You can still look up questions here.`);
}

function wire(): void {
  installReportButtons();
  on('hide-go', 'hide-out', hideText);
  on('ex-majority', 'hide-out', () => useExample('majority'));
  on('ex-count', 'hide-out', () => useExample('count'));
  ['ex-s0', 'ex-s1', 'ex-s2'].forEach((id) => $(id).addEventListener('change', updateExample));
  on('save-go', 'save-out', saveSecretFile);
  actionLink('copy-secret', 'save-out', copySecret);
  $('wiz-back').addEventListener('click', wizBack);
  linkAction('link-paste', () => toggleBetween('paste-panel', 'restore-panel'));
  linkAction('link-restore', () => toggleBetween('restore-panel', 'paste-panel'));
  linkAction('link-check', () => toggleSection('sec-check'));
  linkAction('link-lookup-open', () => toggleSection('sec-lookup'));
  on('done-ask', 'wiz-out', askAnother);
  on('done-start', 'wiz-out', () => {
    $('start-confirm').hidden = false;
  });
  on('start-yes', 'wiz-out', resetAll);
  on('start-no', 'wiz-out', () => {
    $('start-confirm').hidden = true;
  });
  on('use-paste', 'hide-out', () => restoreSecret(($('paste-text') as HTMLTextAreaElement).value, 'the pasted text'));
  $('load-file').addEventListener('change', (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) void f.text().then((t) => restoreSecret(t, 'the file')).catch((e) => fail('hide-out', e));
  });
  on('wallet-connect', 'wallet-state', connect);
  $('saved-check').addEventListener('change', () => {
    updateGate();
    advance();
  });
  on('reg-go', 'reg-out', register);
  on('ask-go', 'ask-out', ask);
  on('ans-prove', 'ans-out', makeProof);
  on('ans-send', 'ans-out', askAnswerConfirm);
  on('ans-confirm-yes', 'ans-out', () => {
    $('ans-confirm').hidden = true;
    return sendAnswer();
  });
  on('ans-confirm-no', 'ans-out', () => {
    $('ans-confirm').hidden = true;
    say('ans-out', 'Not sent. Nothing was sent.');
  });
  on('check-go', 'check-out', check);
  on('look-go', 'look-out', lookup);
  $('copy-link').addEventListener('click', () => void copyText(location.href, 'copy-link-out', 'Link'));
  showNoWallet();
  updateGate();
  renderWizard();
  if (notDeployed()) say('reg-out', 'The contract is not deployed yet. Hiding, saving and proving still work here.');
}

wire();
