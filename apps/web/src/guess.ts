// Guess the circuit. No wallet, and the prover never loads. The puzzle data holds the answers and the
// proofs, so anyone can read the answers: this is for fun, not prizes. The page shows one answer at a
// time, counts questions, and lets the player guess one of eight rules.
import {
  askGame,
  checkGuess,
  guessGame,
  NEW_GAME,
  RULES,
  shareText,
  type Answer,
  type GameState,
  type GuessAnswer,
} from '@forgeout/private';
import { readNetlist, VerifyInputError } from './verify-lib.js';
import { getVerifier, hexToBytes, CHECK_DOWNLOAD_MB } from './private/verifier.js';
import { installReportButtons, recordError, scrubForReport } from './report.js';

interface PuzzleProof {
  x: number;
  y: number;
  proof: string; // hex
  publicInputs: string; // hex: public values as 32-byte fields
}
interface Puzzle {
  commit: string;
  nIn: number;
  nOut: number;
  proofs: PuzzleProof[];
}

const SITE_URL = 'https://forgeout.xyz/guess.html';
const base = import.meta.env.BASE_URL;
const $ = (id: string) => document.getElementById(id) as HTMLElement;

let puzzle: Puzzle;
let answers: Answer[];
let state: GameState = NEW_GAME;
const switches = [false, false, false, false];

const inputOf = (s: boolean[]) => s.reduce((x, on, j) => x | ((on ? 1 : 0) << j), 0);
const bitsText = (x: number) => [0, 1, 2, 3].map((j) => (x >> j) & 1).join(' ');

function say(id: string, text: string): void {
  $(id).textContent = text;
}

function renderSwitches(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((btn) => {
    const j = Number(btn.dataset.switch);
    btn.setAttribute('aria-pressed', String(switches[j]));
    btn.querySelector('span')!.textContent = switches[j] ? 'on' : 'off';
  });
}

function renderCount(): void {
  $('count').textContent = String(state.questions);
}

function renderLog(): void {
  const log = $('log');
  log.innerHTML = '';
  for (const x of state.revealed) {
    const a = answers.find((q) => q.x === x)!;
    const li = document.createElement('li');
    li.innerHTML = `<span class="mono">${bitsText(x)}</span> → output <strong class="mono">${a.y}</strong>
      <div style="margin-top:6px"><button type="button" class="btn btn-small" data-check="${x}">Check this proof</button>
      <span class="check-out muted" id="check-${x}" aria-live="polite" style="margin-left:8px;font-size:14px"></span></div>`;
    log.appendChild(li);
  }
  log.querySelectorAll<HTMLButtonElement>('[data-check]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = puzzle.proofs.find((q) => q.x === Number(btn.dataset.check))!;
      showCheckNotice(p);
    });
  });
}

function renderRules(): void {
  const list = $('rules');
  list.innerHTML = '';
  for (const r of RULES) {
    const eliminated = state.eliminated.includes(r.id);
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rule';
    btn.textContent = r.text;
    btn.setAttribute('aria-disabled', String(eliminated || state.won));
    btn.addEventListener('click', () => onGuess(r.id));
    li.appendChild(btn);
    list.appendChild(li);
  }
}

function renderWon(): void {
  $('won').hidden = !state.won;
  if (state.won) {
    $('won-count').textContent = state.questions === 1 ? '1 question' : `${state.questions} questions`;
    $('won').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function render(): void {
  renderSwitches();
  renderCount();
  renderLog();
  renderRules();
  renderWon();
}

function onAsk(): void {
  const x = inputOf(switches);
  const r = askGame(state, x, answers);
  if (r.kind === 'revealed') {
    state = r.state;
    say('ask-out', `Input ${bitsText(x)}: the output is ${r.y}.`);
  } else if (r.kind === 'ignored') {
    say('ask-out', `Not counted: ${r.reason}.`);
  }
  render();
}

function onGuess(ruleId: string): void {
  if (state.won) return;
  const r = guessGame(state, ruleId, answers);
  if (r.kind === 'right') {
    state = r.state;
    say('guess-out', 'That is the rule.');
  } else if (r.kind === 'wrong') {
    state = r.state;
    say('guess-out', 'Not that rule. It counts as a question.');
  } else if (r.kind === 'ignored') {
    say('guess-out', `Not counted: ${r.reason}.`);
  }
  render();
}

async function onShare(): Promise<void> {
  // The text gives the count and the link only. It never names the rule or an answer.
  const text = shareText(state.questions, SITE_URL);
  try {
    if (navigator.share) {
      await navigator.share({ text });
      say('share-out', 'Shared.');
    } else {
      await navigator.clipboard.writeText(text);
      say('share-out', 'Copied to the clipboard.');
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    say('share-out', `Could not share here. Copy this text: ${text}`);
  }
}

function showCheckNotice(p: PuzzleProof): void {
  const out = $(`check-${p.x}`);
  out.innerHTML = `<span style="display:block;margin-bottom:6px">Checking a proof downloads about ${CHECK_DOWNLOAD_MB} MB
    (verifier and setup data, once per visit).</span>
    <button type="button" class="btn btn-small" data-go="${p.x}">Download and check (about ${CHECK_DOWNLOAD_MB} MB)</button>`;
  out.querySelector<HTMLButtonElement>(`[data-go="${p.x}"]`)!.addEventListener('click', () => checkProof(p));
}

async function checkProof(p: PuzzleProof): Promise<void> {
  const out = $(`check-${p.x}`);
  out.textContent = 'Loading the verifier…';
  try {
    const v = await getVerifier(base);
    out.textContent = 'Checking…';
    const ok = await v.verify(hexToBytes(p.proof), hexToBytes(p.publicInputs));
    out.textContent = ok ? `Proof verifies: output is ${p.y}.` : 'The proof does NOT verify.';
  } catch (e) {
    const message = String((e as Error).message);
    recordError(message);
    console.error('proof check failed:', scrubForReport(String((e as Error).stack ?? message)));
    out.textContent = 'Could not check this proof in this browser. The page is otherwise unaffected.';
  }
}

function onNetlist(): void {
  const text = (document.getElementById('guess-text') as HTMLTextAreaElement).value;
  const guessAnswers: GuessAnswer[] = answers.map((a) => ({ x: a.x, y: a.y }));
  try {
    const netlist = readNetlist('your guess', { text, nIn: 4, nOut: 1 });
    const r = checkGuess(netlist, guessAnswers);
    say(
      'netlist-out',
      r.ok
        ? 'Your netlist matches all 16 answers.'
        : `Your netlist differs on input ${bitsText(r.x)}: the answer is ${r.expected}, your netlist gives ${r.got}.`,
    );
  } catch (e) {
    say('netlist-out', e instanceof VerifyInputError || e instanceof Error ? (e as Error).message : 'Could not read that netlist.');
  }
}

async function main(): Promise<void> {
  installReportButtons();
  puzzle = (await (await fetch(`${base}guess/puzzle.json`)).json()) as Puzzle;
  answers = puzzle.proofs.map((p) => ({ x: p.x, y: p.y }));
  document.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const j = Number(btn.dataset.switch);
      switches[j] = !switches[j];
      renderSwitches();
    });
  });
  $('ask').addEventListener('click', onAsk);
  $('share').addEventListener('click', () => void onShare());
  $('netlist-go').addEventListener('click', onNetlist);
  render();
}

main().catch((e) => {
  recordError(String((e as Error).message));
  say('ask-out', 'Could not load the puzzle. Reload the page.');
});
