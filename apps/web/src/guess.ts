// Guess the circuit. No wallet, and this page never loads the prover. It shows the public answers from
// the pre-made proofs; a proof can be checked on request, after the page says how much will download.
import { checkGuess, type GuessAnswer } from '@forgeout/private';
import { readNetlist, VerifyInputError } from './verify-lib.js';
import { getVerifier, hexToBytes, CHECK_DOWNLOAD_MB } from './private/verifier.js';
import { installReportButtons, recordError, scrubForReport } from './report.js';

interface PuzzleProof {
  x: number;
  y: number;
  proof: string; // hex
  publicInputs: string; // hex: 9 public values as 32-byte fields
}
interface Puzzle {
  commit: string;
  nIn: number;
  nOut: number;
  proofs: PuzzleProof[];
}

const base = import.meta.env.BASE_URL;
const $ = (id: string) => document.getElementById(id) as HTMLElement;

function bits(x: number): string {
  return [0, 1, 2, 3].map((j) => (x >> j) & 1).join(' ');
}

function renderTable(puzzle: Puzzle): void {
  const rows = puzzle.proofs
    .map(
      (p) => `<tr>
        <td class="mono">${bits(p.x)}</td>
        <td class="mono" style="font-weight:600">${p.y}</td>
        <td><button type="button" class="btn btn-small" data-check="${p.x}">Check this proof</button></td>
        <td class="check-out" id="check-${p.x}" aria-live="polite"></td>
      </tr>`,
    )
    .join('');
  $('answers').innerHTML = `<table>
      <thead><tr><th>input x0 x1 x2 x3</th><th>output</th><th></th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>`;
}

function showCheckNotice(x: number, onConfirm: () => void): void {
  const out = $(`check-${x}`);
  out.innerHTML = `<p class="muted">Checking a proof downloads about ${CHECK_DOWNLOAD_MB} MB (verifier and setup data, once per visit).</p>
    <button type="button" class="btn btn-small" data-go="${x}">Download and check (about ${CHECK_DOWNLOAD_MB} MB)</button>`;
  out.querySelector<HTMLButtonElement>(`[data-go="${x}"]`)!.addEventListener('click', onConfirm);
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

function wireChecks(puzzle: Puzzle): void {
  document.querySelectorAll<HTMLButtonElement>('[data-check]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = puzzle.proofs.find((q) => q.x === Number(btn.dataset.check))!;
      showCheckNotice(p.x, () => checkProof(p));
    });
  });
}

function wireGuess(puzzle: Puzzle): void {
  const answers: GuessAnswer[] = puzzle.proofs.map((p) => ({ x: p.x, y: p.y }));
  $('guess-go').addEventListener('click', () => {
    const text = (document.getElementById('guess-text') as HTMLTextAreaElement).value;
    const out = $('guess-out');
    try {
      const netlist = readNetlist('your guess', { text, nIn: 4, nOut: 1 });
      const r = checkGuess(netlist, answers);
      out.textContent = r.ok
        ? 'Your guess matches all 16 answers.'
        : `Your guess differs on input ${bits(r.x)}: the answer is ${r.expected}, your guess gives ${r.got}.`;
    } catch (e) {
      out.textContent = e instanceof VerifyInputError || e instanceof Error ? (e as Error).message : 'Could not read that netlist.';
    }
  });
}

async function main(): Promise<void> {
  installReportButtons();
  const puzzle = (await (await fetch(`${base}guess/puzzle.json`)).json()) as Puzzle;
  $('commit').textContent = puzzle.commit.slice(0, 18) + '…';
  renderTable(puzzle);
  wireChecks(puzzle);
  wireGuess(puzzle);
}

main().catch((e) => {
  recordError(String((e as Error).message));
  $('answers').textContent = 'Could not load the puzzle. Reload the page.';
});
