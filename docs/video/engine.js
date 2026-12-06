// Every frame is a pure function of time: setT(t). Timings come from timeline.js (tts.py measures
// real Kokoro audio), so captions and visual beats land when the voice actually says them.
const TOTAL = TL.total;
const SC = Object.fromEntries(TL.scenes.map(s => [s.id, s]));
const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const step = (t, t0, d = .4) => ease((t - t0) / d);
const mix = (a, b, p) => a + (b - a) * p;
const $ = id => document.getElementById(id);
const ln = (sid, ev) => SC[sid].lines.find(l => l.ev === ev);
const fmt = n => Math.round(n).toLocaleString('en-US');

function reveal(id, sid, t) {
  let L = null;
  SC[sid].lines.forEach(l => { if (t >= l.a) L = l; });
  const el = $(id);
  if (!L) { el.textContent = ''; return; }
  const words = L.show.split(' ');
  const w = words.map(x => x.length + 1), total = w.reduce((a, b) => a + b, 0);
  const p = clamp((t - L.a) / (L.dur * 0.94));
  let acc = 0, n = 0;
  words.forEach((_, i) => { acc += w[i]; if (acc / total <= p + 0.001) n = i + 1; });
  el.textContent = words.slice(0, n).join(' ');
}

// ---- problem: NAND gate tiles
const NAND = '<svg width="74" height="44" viewBox="0 0 74 44" fill="none" stroke="#B7BEC4" stroke-width="2"><path d="M4 13h14M4 31h14M58 22h12"/><path d="M18 6h16a16 16 0 0 1 0 32H18z"/><circle cx="54" cy="22" r="4"/></svg>';
const EXTRA = [3, 5, 8, 10];
$('tiles').innerHTML = Array.from({length: 12}, (_, i) => `<div class="gate" id="g${i}">${NAND}${EXTRA.includes(i) ? '<small>extra</small>' : ''}</div>`).join('');

// ---- demo: where the optimizer's controls sit in the screenshot (from capture_v3.py), scaled to the 790px view
const K = 790 / RECTS.W;
const mid = r => [(r.x + r.w / 2) * K, (r.y + r.h / 2) * K];

const LABELS = {tapeout: 'On X Layer', problem: 'The problem', demo: 'Live demo', proof: 'The evidence', silicon: 'Silicon path', ecosystem: 'Open source', close: 'Try it'};

function setT(t) {
  TL.scenes.forEach((s, i) => {
    const el = $(s.id), inn = step(t, s.a, .5), out = 1 - step(t, s.b - .45, .45);
    el.style.opacity = (i === 0 ? 1 : inn) * (i === TL.scenes.length - 1 ? 1 : out);
    el.style.transform = `translateY(${(1 - inn) * 14}px)`;
  });
  $('progress').firstElementChild.style.width = (t / TOTAL * 100) + '%';
  const cur = TL.scenes.find(s => t >= s.a && t < s.b) || TL.scenes[TL.scenes.length - 1];
  $('stepcount').textContent = LABELS[cur.id] || '';
  ['tapeout', 'problem', 'demo', 'proof', 'silicon', 'ecosystem'].forEach(sid => reveal('cp_' + sid, sid, t));

  // hook: the gate is drawn stroke by stroke, then the caption reveals
  document.querySelectorAll('#biggate .dr').forEach((e, i) => { const L = e.getTotalLength(); e.style.strokeDasharray = L;
    e.style.strokeDashoffset = L * (1 - ease(clamp((t - .5 - i * .55) / .9))); });
  $('gatelab').style.opacity = step(t, 3.2, .5);
  reveal('cp_hook', 'hook', t);

  // tapeout: NAND appears, then LATCH, then the onchain label
  const o2 = ln('tapeout', 'onchain'), n2 = ln('tapeout', 'nandlatch'), p2 = ln('tapeout', 'open');
  const gn = step(t, o2.a + .2, .5), gl = step(t, n2.a + n2.dur * .4, .5);
  $('g_nand').style.opacity = gn; $('g_nand').style.transform = `translateY(${(1 - gn) * 14}px)`;
  $('g_latch').style.opacity = gl; $('g_latch').style.transform = `translateY(${(1 - gl) * 14}px)`;
  $('onchainlab').style.opacity = step(t, p2.a, .5);

  // problem: gates arrive, the meter climbs and the extra ones glow
  const c3 = ln('problem', 'cost');
  for (let i = 0; i < 12; i++) {
    const e = $('g' + i), on = step(t, c3.a + .1 + (c3.dur - .6) * i / 12, .3), x = EXTRA.includes(i);
    const hot = x ? step(t, c3.a + c3.dur * .55, .5) : 0;
    e.style.opacity = on; e.style.transform = `scale(${.8 + .2 * on})`;
    e.style.borderColor = hot > .5 ? '#E0904F' : '#3A4149';
    const s = e.querySelector('small'); if (s) s.style.opacity = hot;
  }
  $('costbox').style.opacity = step(t, c3.a + .3, .4);
  $('meter').style.width = (ease(clamp((t - c3.a - .3) / (c3.dur * .8))) * 100) + '%';
  $('costlab').textContent = t > c3.a + .6 ? 'grows with every gate, forever' : '';

  // demo: pointer goes to the objective dropdown, then the run button; screenshots swap when the
  // real page did (a_opt before, b_opt after picking "area", c_opt after the real Optimize click)
  const o4 = ln('demo', 'open_site'), p4 = ln('demo', 'pick_run'), f4 = ln('demo', 'found');
  const tPick = p4.a + p4.dur * .25, tClick = p4.b - .2;
  $('im_b').style.opacity = step(t, tPick + .3, .25); $('im_c').style.opacity = step(t, tClick + .2, .4);
  const pts = [[o4.a, [640, 60]], [o4.b, mid(RECTS.input)], [tPick, mid(RECTS.obj)], [tClick - .5, mid(RECTS.obj)], [tClick - .05, mid(RECTS.run)], [f4.a + .3, mid(RECTS.run)], [f4.a + 1.3, mid(RECTS.out)]];
  let P = pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) if (t >= pts[i][0]) { const p = ease((t - pts[i][0]) / (pts[i + 1][0] - pts[i][0])); P = [mix(pts[i][1][0], pts[i + 1][1][0], p), mix(pts[i][1][1], pts[i + 1][1][1], p)]; }
  const ptr = $('ptr4'); ptr.style.left = P[0] + 'px'; ptr.style.top = P[1] + 'px';
  ptr.style.opacity = step(t, o4.a + .3, .3);
  ptr.style.transform = `scale(${1 + .9 * clamp(1 - Math.abs(t - tClick) / .22)})`;
  const ring = $('ring4'), rr = t < tPick - .2 ? RECTS.input : t < f4.a ? (t < tClick - .5 ? RECTS.obj : RECTS.run) : RECTS.out;
  ring.style.left = (rr.x * K - 5) + 'px'; ring.style.top = (rr.y * K - 5) + 'px'; ring.style.width = (rr.w * K + 10) + 'px'; ring.style.height = (rr.h * K + 10) + 'px';
  ring.style.opacity = step(t, o4.a + .5, .3) * (1 - step(t, f4.a + .9, .3));
  const hC = $('im_c').naturalHeight / $('im_c').naturalWidth * 790, over = Math.max(0, hC - 538);
  const outTop = Math.max(0, Math.min(over, RECTS.out.y * K - 110));
  $('optwrap').style.transform = `translateY(${-outTop * step(t, f4.a + .5, 1.2)}px)`;

  // proof: the real /benchmarks screenshot scrolls from headline into the table, then 4 stats count up
  const s5 = ln('proof', 'set'), h5 = ln('proof', 'headline'), ce5 = ln('proof', 'cert'), b5 = ln('proof', 'bug');
  const hH = $('im_headline').naturalHeight / $('im_headline').naturalWidth * 790;
  $('im_table').style.opacity = step(t, h5.b - .2, .4);
  $('im_table').style.transform = `translateY(${hH}px)`;
  $('im_headline').style.opacity = 1 - step(t, h5.b + .3, .5);
  $('proofstats').style.opacity = step(t, ce5.a - .1, .4);
  $('pn1').textContent = (t > ce5.a ? '14/14' : '0/14');
  $('pn2').textContent = t > ce5.a + .2 ? '412' : '0';
  $('pn3').textContent = t > ce5.a + ce5.dur * .4 ? 'hrs → secs' : '—';
  $('pn4').style.opacity = step(t, b5.a + .2, .4);

  // silicon: the real GDS image fades in with its caption, then the status box
  const ex6 = ln('silicon', 'export'), g6 = ln('silicon', 'gds'), li6 = ln('silicon', 'exists');
  $('im_gds').style.opacity = step(t, ex6.a, .6);
  $('gdscap').style.opacity = step(t, g6.a - .1, .5);
  $('silbox').style.opacity = step(t, li6.a + .1, .4); $('silbox').style.transform = `translateY(${(1 - step(t, li6.a + .1, .4)) * 16}px)`;

  // ecosystem: the real DeWEB screenshot, then the open-source flow
  const d7 = ln('ecosystem', 'deweb'), ga7 = ln('ecosystem', 'gap'), li7 = ln('ecosystem', 'license');
  $('im_deweb').style.opacity = step(t, d7.a, .5);
  $('ecoflow').style.opacity = step(t, ga7.a + .3, .4);
  $('ecoflow').style.transform = `translateY(${(1 - step(t, ga7.a + .3, .4)) * 16}px)`;
  $('ecoflow').children[4].style.opacity = step(t, li7.a, .4);

  // close: the links, then the tagline
  const l8 = ln('close', 'links'), ta8 = ln('close', 'tag');
  $('url9').style.opacity = step(t, l8.a + .1, .5);
  $('tagline').style.opacity = step(t, ta8.a, .5);
  $('tagline').style.transform = `translateY(${(1 - step(t, ta8.a, .5)) * 14}px)`;
}
window.setT = setT;
Promise.all([...document.images].map(i => i.decode ? i.decode().catch(() => {}) : 0)).then(() => document.fonts.ready).then(() => { setT(0); window.ready = true; });
