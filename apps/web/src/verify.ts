import { verifyTexts, VerifyInputError } from './verify-lib.js';
import { XOR_ORIGINAL, XOR_MATCHING, XOR_BROKEN } from './examples/xor-pairs.js';
import { installReportButtons, recordError } from './report.js';

installReportButtons();

const $ = (id: string) => document.getElementById(id)!;
const original = $('orig') as HTMLTextAreaElement;
const optimized = $('opt') as HTMLTextAreaElement;
const nInInput = $('nin') as HTMLInputElement;
const nOutInput = $('nout') as HTMLInputElement;
const runBtn = $('run') as HTMLButtonElement;
const cancelBtn = $('cancel') as HTMLButtonElement;
const out = $('out');
const status = $('status');

let worker: Worker | null = null;
let timer: number | null = null;

function setRunning(running: boolean) {
  runBtn.disabled = running;
  cancelBtn.hidden = !running;
}

function stopTimer() {
  if (timer !== null) { clearInterval(timer); timer = null; }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

function showError(message: string) {
  out.innerHTML = `<div role="alert" style="color:#E07878;font-size:15px">${esc(message)}</div>`;
}

function showResult(r: Awaited<ReturnType<typeof verifyTexts>>) {
  if (r.status === 'PASS') {
    out.innerHTML = `
      <span class="badge-ok" style="display:inline-block;font-size:16px;padding:6px 12px;border-radius:6px">PASS</span>
      <p style="margin:16px 0 0;font-size:15px">The two netlists compute the same function for every input (${r.nIn} inputs, ${r.nOut} output${r.nOut === 1 ? '' : 's'}; method: ${esc(r.method)}).</p>`;
    return;
  }
  const bits = r.inputBits ?? [];
  const row = (label: string, values: number[]) =>
    `<div style="display:grid;grid-template-columns:minmax(120px,auto) 1fr;gap:12px;padding:8px 0;border-bottom:1px solid #20252A"><span class="muted">${label}</span><span class="mono" style="word-break:break-all">[${values.join(', ')}]</span></div>`;
  out.innerHTML = `
    <span style="display:inline-block;font-size:16px;padding:6px 12px;border-radius:6px;background:#b00020;color:#E8EAEC;font-weight:500">FAIL</span>
    <p style="margin:16px 0 12px;font-size:15px">${esc(r.message === 'outputs differ'
      ? 'The outputs differ on the input below. The two netlists do not compute the same function.'
      : `Not checked: ${r.message}.`)}</p>
    ${r.reason === 'outputs' ? `
      <div class="mono" style="font-size:14px;margin-bottom:8px">input bits (input 0 first): ${bits.join(', ')}</div>
      ${row('original outputs', r.originalOutputs ?? [])}
      ${row('optimized outputs', r.optimizedOutputs ?? [])}` : ''}`;
}

function run() {
  stopTimer();
  setRunning(true);
  const started = Date.now();
  status.textContent = 'Checking every input row…';
  timer = window.setInterval(() => {
    status.textContent = `Checking every input row… ${Math.round((Date.now() - started) / 1000)} s (Cancel stops it)`;
  }, 500);

  worker?.terminate();
  worker = new Worker(new URL('./verify.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<any>) => {
    stopTimer();
    setRunning(false);
    worker?.terminate();
    worker = null;
    if (event.data.ok) {
      status.textContent = `Finished in ${((Date.now() - started) / 1000).toFixed(1)} s.`;
      showResult(event.data.result);
    } else {
      status.textContent = '';
      if (!event.data.input) recordError(event.data.message);
      showError(event.data.input ? event.data.message : `Internal error: ${event.data.message}`);
    }
  };
  worker.onerror = (e) => {
    stopTimer();
    setRunning(false);
    worker?.terminate();
    worker = null;
    status.textContent = '';
    recordError(e.message || 'worker error');
    showError('The checker stopped unexpectedly. Try again, or use a smaller circuit.');
  };
  worker.postMessage({
    original: { text: original.value, nIn: nInInput.value ? Number(nInInput.value) : undefined, nOut: nOutInput.value ? Number(nOutInput.value) : undefined },
    optimized: { text: optimized.value, nIn: nInInput.value ? Number(nInInput.value) : undefined, nOut: nOutInput.value ? Number(nOutInput.value) : undefined },
  });
}

runBtn.addEventListener('click', run);
cancelBtn.addEventListener('click', () => {
  stopTimer();
  worker?.terminate();
  worker = null;
  setRunning(false);
  status.textContent = 'Cancelled.';
  out.innerHTML = '';
});
function fillPair(a: unknown, b: unknown) {
  original.value = JSON.stringify(a, null, 2);
  optimized.value = JSON.stringify(b, null, 2);
  status.textContent = '';
  run();
}
$('try-match').addEventListener('click', () => fillPair(XOR_ORIGINAL, XOR_MATCHING));
$('try-broken').addEventListener('click', () => fillPair(XOR_ORIGINAL, XOR_BROKEN));

// nIn and nOut are only read for raw hex, so they are shown only when a box holds raw hex.
const hexFields = $('hexfields');
const looksLikeRawHex = (text: string) => /^\s*0x?[0-9a-fA-F]+\s*$/.test(text);
function updateHexFields() {
  hexFields.hidden = !(looksLikeRawHex(original.value) || looksLikeRawHex(optimized.value));
}
original.addEventListener('input', updateHexFields);
optimized.addEventListener('input', updateHexFields);
updateHexFields();
