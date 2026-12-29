// "See it work": no wallet, no network except the verifier's own files. One pre-made proof for a hidden
// 4-input circuit (puzzle-1). "Check the proof" runs the real verifier on it. "Fake the answer" changes the
// output in the public values and runs the same verifier, which must refuse it. Every result shown is the
// verifier's answer; nothing here is written in advance.
import { getVerifier, hexToBytes, CHECK_DOWNLOAD_MB } from './verifier.js';

interface DemoProof {
  x: number;
  y: number;
  proof: string;
  publicInputs: string;
}
interface DemoPuzzle {
  proofs: DemoProof[];
}

const FIELD_Y = 4; // public inputs: commit, n_in, n_out, x, y, binding[4]; y is the fifth 32-byte field
const base = import.meta.env.BASE_URL;
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const bits = (x: number) => [0, 1, 2, 3].map((j) => (x >> j) & 1).join(' ');

let puzzle: DemoPuzzle | null = null;
let verifierReady = false;
let timer: number | null = null;

function say(id: string, text: string): void {
  $(id).textContent = text;
}

function selected(): DemoProof {
  const x = Number(($('demo-x') as HTMLSelectElement).value);
  return puzzle!.proofs.find((p) => p.x === x)!;
}

function renderAnswer(): void {
  const p = selected();
  say('demo-answer', `Output for input ${bits(p.x)} (x = ${p.x}): ${p.y}. This comes from the public proof.`);
}

/** Copies the public values and changes the output field: the faked answer. */
function fakedPublicInputs(p: DemoProof): Uint8Array {
  const pi = hexToBytes(p.publicInputs);
  const at = FIELD_Y * 32;
  const flipped = p.y === 1 ? 0 : 1;
  for (let i = at; i < at + 32; i++) pi[i] = 0;
  pi[at + 31] = flipped;
  return pi;
}

function startTimer(label: string): number {
  const t0 = performance.now();
  timer = window.setInterval(() => {
    const s = ((performance.now() - t0) / 1000).toFixed(0);
    say('demo-progress', `${label} ${s} s`);
  }, 500);
  return t0;
}

function stopTimer(): void {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
}

function setBusy(busy: boolean): void {
  ($('demo-check') as HTMLButtonElement).disabled = busy;
  ($('demo-fake') as HTMLButtonElement).disabled = busy;
  ($('demo-x') as HTMLSelectElement).disabled = busy;
}

/** Runs the real verifier on the given public values. Returns the verifier's answer and the check time. */
async function runVerifier(p: DemoProof, pi: Uint8Array, label: string): Promise<{ verified: boolean; seconds: number; firstVisit: boolean }> {
  setBusy(true);
  const firstVisit = !verifierReady;
  try {
    startTimer(firstVisit ? `Loading the verifier (first visit, about ${CHECK_DOWNLOAD_MB} MB) …` : 'Loading the verifier …');
    const v = await getVerifier(base);
    verifierReady = true;
    stopTimer();
    const t1 = startTimer(`${label} …`);
    const verified = await v.verify(hexToBytes(p.proof), pi);
    stopTimer();
    return { verified, seconds: (performance.now() - t1) / 1000, firstVisit };
  } finally {
    stopTimer();
    setBusy(false);
    say('demo-progress', '');
  }
}

/** The time line shown under a result. */
const took = (seconds: number, firstVisit: boolean) =>
  `Checked in ${seconds.toFixed(1)} s${firstVisit ? ' (the download came before this and is not counted)' : ''}.`;

async function onCheck(): Promise<void> {
  const p = selected();
  try {
    const { verified, seconds, firstVisit } = await runVerifier(p, hexToBytes(p.publicInputs), 'Checking the proof');
    say(
      'demo-result',
      verified
        ? `The verifier accepted the proof for input ${bits(p.x)}, output ${p.y}. ${took(seconds, firstVisit)}`
        : `The verifier did NOT accept the real proof. This should not happen; please report it. ${took(seconds, firstVisit)}`,
    );
  } catch (e) {
    say('demo-result', `The verifier could not run in this browser: ${(e as Error).message}`);
  }
}

async function onFake(): Promise<void> {
  const p = selected();
  const faked = p.y === 1 ? 0 : 1;
  try {
    const { verified, seconds, firstVisit } = await runVerifier(p, fakedPublicInputs(p), 'Checking the faked answer');
    say(
      'demo-result',
      verified
        ? `The verifier ACCEPTED the faked answer (output ${faked} instead of ${p.y}). That is a bug; please report it. ${took(seconds, firstVisit)}`
        : `Rejected. The verifier refused the faked answer (output ${faked} instead of ${p.y}). ${took(seconds, firstVisit)}`,
    );
  } catch (e) {
    say('demo-result', `The verifier could not run in this browser: ${(e as Error).message}`);
  }
}

async function main(): Promise<void> {
  puzzle = (await (await fetch(`${base}proofs/puzzle-1.json`)).json()) as DemoPuzzle;
  const sel = $('demo-x') as HTMLSelectElement;
  for (const p of [...puzzle.proofs].sort((a, b) => a.x - b.x)) {
    const o = document.createElement('option');
    o.value = String(p.x);
    o.textContent = `${bits(p.x)}  (x = ${p.x})`;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => {
    say('demo-result', '');
    renderAnswer();
  });
  $('demo-check').addEventListener('click', () => void onCheck());
  $('demo-fake').addEventListener('click', () => void onFake());
  renderAnswer();
  say('demo-notice', `The first check downloads about ${CHECK_DOWNLOAD_MB} MB (the verifier and setup data), once per visit. Later checks are quick.`);
}

main().catch(() => say('demo-result', 'The demo could not load its proof. Reload the page.'));
