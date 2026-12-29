// "See it work": no wallet, no network except the verifier's own files. One pre-made proof for a hidden
// 4-input circuit (puzzle-1). "Check the proof" runs the real verifier on it. "Fake the answer" changes the
// output in the public values and runs the same verifier, which must refuse it. Every badge and sentence
// shown is the verifier's answer; nothing here is written in advance.
import { getVerifier, hexToBytes, verifierBytesLoaded, CHECK_DOWNLOAD_MB } from './verifier.js';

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
const LOAD_NOTICE = `loads about ${CHECK_DOWNLOAD_MB} MB in the background. Nothing is saved to your files.`;

let puzzle: DemoPuzzle | null = null;
let verifierReady = false;
let timer: number | null = null;

function say(id: string, text: string): void {
  $(id).textContent = text;
}

/** The badge above a result: green "Verified", red "Rejected", or grey when the verifier could not run. */
function badge(kind: 'verified' | 'rejected' | 'not-run'): void {
  const el = $('demo-badge');
  const looks = {
    verified: { text: 'Verified', bg: '#E6F4EA', fg: '#137333', border: '#34A853' },
    rejected: { text: 'Rejected', bg: '#FCE8E6', fg: '#A50E0E', border: '#D93025' },
    'not-run': { text: 'Not run', bg: '#2A2F36', fg: '#B7BEC4', border: '#3A4149' },
  }[kind];
  el.hidden = false;
  el.textContent = looks.text;
  el.style.cssText = `display:inline-block;margin-top:12px;padding:4px 12px;border-radius:999px;font-weight:600;font-size:14px;background:${looks.bg};color:${looks.fg};border:1px solid ${looks.border}`;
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

/** The loading bar: shows MB loaded out of about 16 MB while the verifier loads. */
let barTimer: number | null = null;
function showLoadBar(on: boolean): void {
  $('demo-loading').hidden = !on;
  if (barTimer !== null) window.clearInterval(barTimer);
  barTimer = null;
  if (!on) return;
  const bar = $('demo-bar') as HTMLProgressElement;
  bar.max = CHECK_DOWNLOAD_MB;
  const update = () => {
    const mb = verifierBytesLoaded() / (1024 * 1024);
    bar.value = Math.min(mb, CHECK_DOWNLOAD_MB);
    say('demo-mb', `${mb.toFixed(1)} MB of about ${CHECK_DOWNLOAD_MB} MB loaded`);
  };
  update();
  barTimer = window.setInterval(update, 250);
}

/** Runs the real verifier on the given public values. Returns the verifier's answer and the check time. */
async function runVerifier(p: DemoProof, pi: Uint8Array, label: string): Promise<{ verified: boolean; seconds: number; firstVisit: boolean }> {
  setBusy(true);
  const firstVisit = !verifierReady;
  try {
    if (firstVisit) showLoadBar(true);
    startTimer(firstVisit ? 'Loading the verifier …' : 'Loading the verifier …');
    const v = await getVerifier(base);
    verifierReady = true;
    stopTimer();
    showLoadBar(false);
    const t1 = startTimer(`${label} …`);
    const verified = await v.verify(hexToBytes(p.proof), pi);
    stopTimer();
    return { verified, seconds: (performance.now() - t1) / 1000, firstVisit };
  } finally {
    stopTimer();
    showLoadBar(false);
    setBusy(false);
    say('demo-progress', '');
  }
}

/** The time line shown under a result. */
const took = (seconds: number, firstVisit: boolean) =>
  `Checked in ${seconds.toFixed(1)} s${firstVisit ? ' (the first load came before this and is not counted)' : ''}.`;

async function onCheck(): Promise<void> {
  const p = selected();
  try {
    const { verified, seconds, firstVisit } = await runVerifier(p, hexToBytes(p.publicInputs), 'Checking the proof');
    badge(verified ? 'verified' : 'rejected');
    say(
      'demo-result',
      verified
        ? `The verifier accepted the proof for input ${bits(p.x)}, output ${p.y}. ${took(seconds, firstVisit)}`
        : `The verifier did NOT accept the real proof. This should not happen; please report it. ${took(seconds, firstVisit)}`,
    );
  } catch (e) {
    badge('not-run');
    say('demo-result', `The verifier could not run in this browser: ${(e as Error).message}`);
  }
}

async function onFake(): Promise<void> {
  const p = selected();
  const faked = p.y === 1 ? 0 : 1;
  try {
    const { verified, seconds, firstVisit } = await runVerifier(p, fakedPublicInputs(p), 'Checking the faked answer');
    badge(verified ? 'verified' : 'rejected');
    say(
      'demo-result',
      verified
        ? `The verifier ACCEPTED the faked answer (output ${faked} instead of ${p.y}). That is a bug; please report it. ${took(seconds, firstVisit)}`
        : `The verifier refused the faked answer (output ${faked} instead of ${p.y}). ${took(seconds, firstVisit)}`,
    );
  } catch (e) {
    badge('not-run');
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
    $('demo-badge').hidden = true;
    renderAnswer();
  });
  $('demo-check').addEventListener('click', () => void onCheck());
  $('demo-fake').addEventListener('click', () => void onFake());
  renderAnswer();
  say('demo-notice', `The first check ${LOAD_NOTICE} Later checks are quick.`);
}

main().catch(() => say('demo-result', 'The demo could not load its proof. Reload the page.'));
