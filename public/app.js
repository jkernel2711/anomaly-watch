const $ = s => document.querySelector(s), LANE = 92;
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let S = {}, KEYS = [], H = [], INC = [], sys = null, limit = 4, span = 300, until = null, cursor = null, sort = 'cpu';

const num = (k, v) => v == null ? 'offline' : k === 'net' && v >= 1024 ? (v / 1024).toFixed(1) : v >= 100 ? Math.round(v).toString() : v.toFixed(1);
const unit = (k, v) => v == null ? '' : k === 'net' && v >= 1024 ? 'MB/s' : S[k].unit;
const both = (k, v) => `${num(k, v)} ${unit(k, v)}`.replace(' %', '%');
const gb = b => (b / 2 ** 30).toFixed(b < 1e11 ? 1 : 0) + ' GB';
const time = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const when = t => new Date(t).toDateString() === new Date().toDateString() ? time(t) : new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const lasted = i => { const s = Math.max(1, Math.round((i.end - i.start) / 1000)); return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`; };
const headline = i => `${S[i.signal].label} ${i.dir === 'up' ? 'jumped to' : 'dropped to'} ${both(i.signal, i.peak)}`;

const es = new EventSource('/events');
const on = (ev, fn) => es.addEventListener(ev, e => fn(JSON.parse(e.data)));
on('init', d => {
  S = d.signals; KEYS = Object.keys(S); H = d.history; INC = d.incidents; limit = d.limit; sys = d.system;
  $('#names').innerHTML = KEYS.map(k => `<div class="name" id="n-${k}"><span>${S[k].label}</span><b>&ndash;</b></div>`).join('');
  $('#link').textContent = 'Live'; $('#link').classList.remove('off'); $('#limit').value = limit; showLimit(); system(); incidents(); refresh();
});
on('tick', r => { H.push(r); if (H.length > 1800) H.shift(); refresh(); });
on('incident', i => { const n = INC.findIndex(x => x.id === i.id); n < 0 ? INC.push(i) : INC[n] = i; incidents(); });
on('incidents', d => { INC = d; incidents(); });
on('system', d => { sys = d; system(); });
on('limit', v => { limit = v; $('#limit').value = v; showLimit(); });
es.onerror = () => { $('#link').textContent = 'Disconnected. Is the Anomaly Watch window still open?'; $('#link').classList.add('off'); };

function refresh() { verdict(); names(); cores(); draw(); }
function verdict() {
  const r = H.at(-1); if (!r) return;
  const act = INC.filter(i => !i.end), box = $('.verdict'); let h, p;
  if (act.length) {
    const i = [...act].sort((a, b) => b.score - a.score)[0], more = act.filter(x => x !== i).map(x => S[x.signal].label.toLowerCase());
    h = headline(i);
    p = `Usually around ${both(i.signal, i.usual)}.` + (i.app ? ` ${i.app} was the busiest app when it started.` : '') + (more.length ? ` Also unusual: ${more.join(', ')}.` : '');
  } else if (r.learning) { h = 'Learning what’s normal'; p = 'Alerts start after about 30 seconds of readings.'; }
  else { h = 'Everything looks normal'; const last = INC.at(-1); p = last ? `Last incident: ${S[last.signal].label.toLowerCase()}, ${when(last.start)}.` : 'No incidents recorded yet.'; }
  if ($('#verdict').textContent !== h) $('#verdict').textContent = h;
  if ($('#why').textContent !== p) $('#why').textContent = p;
  box.classList.toggle('bad', act.length > 0); document.title = act.length ? `(${act.length}) Anomaly Watch` : 'Anomaly Watch';
}
const shown = () => cursor == null ? (until ? H.findLast(r => r.t <= until) : null) || H.at(-1) : H.reduce((a, b) => Math.abs(b.t - cursor) < Math.abs(a.t - cursor) ? b : a, H[0]);
function names() {
  const r = shown(); if (!r) return;
  for (const k of KEYS) { const el = $('#n-' + k), v = r.v[k]; el.classList.toggle('bad', !!r.o[k]); el.lastChild.innerHTML = `${num(k, v)} <small>${unit(k, v)}</small>`; }
}
function cores() {
  const c = H.at(-1)?.cores || [], box = $('#cores');
  if (box.children.length !== c.length) box.innerHTML = c.map(() => '<i></i>').join('');
  c.forEach((v, i) => { box.children[i].style.setProperty('--h', v + '%'); box.children[i].title = `Core ${i + 1}: ${v}%`; });
}

const cv = $('#chart'), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function draw() {
  const W = cv.clientWidth, Ht = KEYS.length * LANE, d = devicePixelRatio || 1; if (!W || !H.length) return;
  if (cv.width !== Math.round(W * d) || cv.height !== Ht * d) { cv.width = Math.round(W * d); cv.height = Ht * d; }
  const g = cv.getContext('2d'), end = until || H.at(-1).t, from = end - span * 1000, X = t => (t - from) / (span * 1000) * (W - 10);
  const C = { ink: css('--ink'), rule: css('--rule'), band: css('--band'), red: css('--red'), soft: css('--soft') };
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, Ht); g.font = '12px "Avenir Next", sans-serif'; g.lineJoin = 'round';
  const step = { 60: 10, 300: W < 500 ? 120 : 60, 1800: W < 500 ? 600 : 300 }[span] * 1000;
  g.strokeStyle = C.rule; g.lineWidth = 1; g.textAlign = 'center';
  for (let t = Math.ceil(from / step) * step; t < end; t += step) {
    const x = Math.round(X(t)) + .5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, Ht); g.stroke();
    if (x > 34 && x < W - 40) { g.fillStyle = C.soft; g.fillText(new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(span === 60 && { second: '2-digit' }) }), x, Ht - 5); }
  }
  const pts = H.filter(r => r.t >= from - 1500 && r.t <= end);
  KEYS.forEach((k, n) => {
    const top = n * LANE, P = pts.filter(r => r.v[k] != null);
    if (n) { g.strokeStyle = C.rule; g.lineWidth = 1; g.beginPath(); g.moveTo(0, top - .5); g.lineTo(W, top - .5); g.stroke(); }
    if (!P.length) return;
    let lo = Math.min(...P.map(r => Math.min(r.v[k], r.b[k][0]))), hi = Math.max(...P.map(r => Math.max(r.v[k], Math.min(r.b[k][2], S[k].max || Infinity))));
    const pad = Math.max((hi - lo) * .08, S[k].floor); lo = Math.max(0, lo - pad); hi += pad;
    const room = n === KEYS.length - 1 ? 22 : 8, Y = v => top + LANE - room - (Math.min(v, hi) - lo) / (hi - lo) * (LANE - room - 8);
    g.fillStyle = C.band; g.beginPath(); P.forEach(r => g.lineTo(X(r.t), Y(r.b[k][2]))); [...P].reverse().forEach(r => g.lineTo(X(r.t), Y(r.b[k][0]))); g.fill();
    for (const odd of [0, 1]) {
      g.strokeStyle = odd ? C.red : C.ink; g.lineWidth = odd ? 2.6 : 1.5; g.beginPath();
      for (let i = 1; i < P.length; i++) if ((P[i].o[k] ? 1 : 0) === odd && P[i].t - P[i - 1].t < 5000) { g.moveTo(X(P[i - 1].t), Y(P[i - 1].v[k])); g.lineTo(X(P[i].t), Y(P[i].v[k])); }
      g.stroke();
    }
  });
  if (cursor != null) { const r = shown(), x = X(r.t); g.strokeStyle = C.ink; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, Ht); g.stroke(); g.fillStyle = C.ink; g.textAlign = x > W / 2 ? 'right' : 'left'; g.fillText(time(r.t), x + (x > W / 2 ? -6 : 6), 14); }
}
const view = () => { const end = until || H.at(-1).t; return [end - span * 1000, end]; };
cv.onpointermove = e => { if (!H.length) return; const [a, b] = view(); cursor = a + e.offsetX / (cv.clientWidth - 10) * (b - a); names(); draw(); };
cv.onpointerleave = cv.onblur = () => { cursor = null; names(); draw(); };
cv.onkeydown = e => { if (!/^Arrow(Left|Right)$/.test(e.key) || !H.length) return; e.preventDefault(); const [a, b] = view(); cursor = Math.min(b, Math.max(a, (cursor ?? b) + (e.key === 'ArrowLeft' ? -1 : 1) * span * 10)); names(); draw(); };
new ResizeObserver(draw).observe(cv); matchMedia('(prefers-color-scheme:dark)').onchange = draw;

function incidents() {
  $('#incidents').innerHTML = [...INC].reverse().map(i => `<li><button data-id="${i.id}" class="${i.end ? '' : 'on'}"><b>${esc(headline(i))}</b><span>${when(i.start)}, ${i.end ? 'lasted ' + lasted(i) : 'happening now'}. Usually ${both(i.signal, i.usual)}.${i.app ? ' Busiest: ' + esc(i.app) + '.' : ''}${i.test ? ' Test.' : ''}</span></button></li>`).join('') || '<li class="empty">Nothing unusual yet. When a signal leaves its usual range, it’s listed here with the time and the size of the change.</li>';
  if (H.length) verdict();
}
function system() {
  if (!sys) return; const s = sys, sp = s.specs, up = s.uptime;
  $('#machine').textContent = sp.model ? `${sp.model}, ${sp.chip}` : '';
  $('#apps tbody').innerHTML = (sort === 'cpu' ? s.byCpu : s.byMem).map(a => `<tr><td>${esc(a.name)}${a.n > 1 ? ` <small>${a.n} processes</small>` : ''}</td><td>${sort === 'cpu' ? a.cpu.toFixed(1) + '%' : gb(a.mem)}</td></tr>`).join('');
  const f = [['Memory', `${gb(s.memUsed)} of ${gb(s.memTotal)}`], ['Swap', s.swap && (s.swap.used < 1e6 ? 'Not used' : gb(s.swap.used))], ['Disk free', s.disk && `${gb(s.disk.free)} of ${gb(s.disk.total)}`], ['Battery', s.battery && `${s.battery.pct}%${s.battery.plugged ? ', plugged in' : ''}`], ['Running for', up > 86400 ? `${Math.floor(up / 86400)} d ${Math.floor(up % 86400 / 3600)} h` : `${Math.floor(up / 3600)} h ${Math.floor(up % 3600 / 60)} min`], ['Graphics', sp.gpu], ['System', sp.os]];
  $('#facts').innerHTML = f.filter(x => x[1]).map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('');
  $('#awake').textContent = s.awake ? 'Staying awake' : 'Keep awake'; $('#awake').setAttribute('aria-pressed', s.awake);
}

let tm; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tm); tm = setTimeout(() => t.classList.remove('on'), 2800); };
const post = (u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b || {}) }).then(r => r.json()).then(r => { if (r.msg) toast(r.msg); }).catch(() => toast('Can’t reach Anomaly Watch. Open it again from OPEN.command.'));
const pick = (box, fn) => $(box).onclick = e => { const b = e.target.closest('button'); if (!b) return; [...$(box).children].forEach(x => x.classList.toggle('on', x === b)); fn(b.dataset); };
const showLimit = () => { const v = +$('#limit').value; $('#limitText').textContent = v < 3.5 ? 'small changes' : v < 5.5 ? 'clear changes' : 'only big changes'; };
pick('#span', d => { span = +d.s; draw(); }); pick('#sort', d => { sort = d.k; system(); });
$('#limit').oninput = showLimit; $('#limit').onchange = e => post('/api/limit', { value: +e.target.value });
$('#tests').onclick = e => { if (e.target.dataset.k) post('/api/test', { kind: e.target.dataset.k }); };
$('#awake').onclick = () => post('/api/awake', { on: !sys.awake }); $('#clear').onclick = () => post('/api/clear');
$('#live').onclick = () => { until = null; $('#live').hidden = true; names(); draw(); };
$('#incidents').onclick = e => {
  const i = INC.find(x => x.id === +e.target.closest('button')?.dataset.id); if (!i) return;
  if (!H.length || i.start < H[0].t) return toast('That incident is older than the 30 minutes on the chart');
  until = Math.min(H.at(-1).t, (i.end || Date.now()) + span * 300); $('#live').hidden = false; names(); draw(); $('.recorder').scrollIntoView({ block: 'center' });
};
