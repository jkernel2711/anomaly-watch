// Anomaly Watch: a seismograph for your Mac. Node 18+, no packages, only reachable from this computer.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { Worker } = require('worker_threads');
const { Detector } = require('./lib/detector');
const mac = require('./lib/mac');

const PORT = +process.env.PORT || 7400;
const PUB = path.join(__dirname, 'public');
const FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'state.json');
const KEEP = 1800;                                                // 30 minutes of one-second readings
const SIGNALS = {
  cpu:  { label: 'Processor',  unit: '%',    floor: 3,   max: 100 },
  mem:  { label: 'Memory',     unit: '%',    floor: 0.6, max: 100 },
  disk: { label: 'Disk',       unit: 'MB/s', floor: 4 },
  net:  { label: 'Network',    unit: 'KB/s', floor: 80 },
  lat:  { label: 'Connection', unit: 'ms',   floor: 6 },
};
const KEYS = Object.keys(SIGNALS);
const det = Object.fromEntries(KEYS.map(k => [k, new Detector(SIGNALS[k].floor)]));

let saved = {}; try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
let limit = Math.min(8, Math.max(2, +saved.limit || 4));
let incidents = (Array.isArray(saved.incidents) ? saved.incidents : []).map(i => ({ ...i, end: i.end || i.start }));
let nextId = incidents.reduce((m, i) => Math.max(m, i.id), 0) + 1;
let history = [];
const open = {}, extra = {}, clients = new Set();
function save() {
  incidents = incidents.slice(-200);
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify({ limit, incidents })); fs.renameSync(FILE + '.tmp', FILE); }
  catch (e) { console.error('Could not save incidents:', e.message); }
}
const emit = (ev, d) => clients.forEach(c => c.write(`event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`));
const topBy = (k, n) => [...mac.live.apps].sort((a, b) => b[k] - a[k]).slice(0, n);

function tick() {
  mac.cpu();
  const t = Date.now(), L = mac.live, rec = { t, v: {}, s: {}, o: {}, b: {}, cores: L.cores };
  for (const k of KEYS) {
    let v = L[k];
    if (v === null) { rec.v[k] = null; continue; }
    if (extra[k]) { if (t < extra[k].until) v += extra[k].add * (0.85 + Math.random() * 0.3); else delete extra[k]; }
    if (SIGNALS[k].max) v = Math.min(v, SIGNALS[k].max);
    const r = det[k].step(v, limit);
    rec.v[k] = +v.toFixed(2); rec.s[k] = +r.score.toFixed(2); rec.o[k] = r.open ? 1 : 0;
    rec.b[k] = [Math.max(0, r.lo), r.mid, r.hi].map(x => +x.toFixed(2)); if (r.learning) rec.learning = true;
    if (r.event === 'start') {
      // only CPU and memory can honestly be tied to an app; macOS does not expose disk/network per app
      const app = k === 'cpu' || k === 'mem' ? topBy(k, 1)[0] : null;
      open[k] = { id: nextId++, signal: k, start: t, end: null, dir: r.dir, peak: v, usual: r.mid, score: r.score, app: app ? app.name : null, test: !!extra[k] || t < testUntil };
      incidents.push(open[k]); emit('incident', open[k]);
    }
    const i = open[k];
    if (i) {
      i.peak = i.dir === 'up' ? Math.max(i.peak, v) : Math.min(i.peak, v); i.score = Math.max(i.score, r.score);
      if (r.event === 'end') { i.end = t; delete open[k]; emit('incident', i); save(); }
    }
  }
  history.push(rec); if (history.length > KEEP) history.shift();
  emit('tick', rec);
}
function system() {
  const L = mac.live; let d = null; try { const f = fs.statfsSync('/'); d = { total: f.blocks * f.bsize, free: f.bavail * f.bsize }; } catch {}
  return { specs: L.specs, battery: L.battery, swap: L.swap, memUsed: L.memUsed, memTotal: os.totalmem(), disk: d, uptime: os.uptime(), awake: L.awake, byCpu: topBy('cpu', 6), byMem: topBy('mem', 6) };
}

let testUntil = 0;
function test(kind) {                                            // every test cleans up after 8 seconds
  const until = Date.now() + 8000;
  if (kind === 'net') extra.net = { until, add: 5000 };
  else if (kind === 'lat') extra.lat = { until, add: 300 };
  else if (Date.now() < testUntil) return 'A test is already running';
  else if (kind === 'cpu') { testUntil = until; for (let i = 1; i < os.cpus().length; i++) new Worker('const e=Date.now()+8000;while(Date.now()<e)Math.sqrt(Math.random())', { eval: true }); }
  else if (kind === 'mem') { testUntil = until; let hog = Buffer.alloc(Math.min(2 ** 31, os.freemem() * 0.6 + 2 ** 28), 1); setTimeout(() => { hog = null; }, 8000); }
  else if (kind === 'disk') {
    testUntil = until; const f = path.join(os.tmpdir(), `anomaly-watch-${process.pid}.tmp`), fd = fs.openSync(f, 'w'), chunk = Buffer.alloc(2 ** 25, 7);
    const iv = setInterval(() => { try { fs.writeSync(fd, chunk, 0, chunk.length, 0); fs.fsyncSync(fd); } catch {} if (Date.now() > until) { clearInterval(iv); fs.closeSync(fd); fs.unlinkSync(f); } }, 120);
  } else return null;
  return 'Test running for 8 seconds';
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const json = (res, code, d) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
const body = req => new Promise((ok, no) => { let b = ''; req.on('data', d => { b += d; if (b.length > 1e4) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}') || {}); } catch (e) { no(e); } }); });
const LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

http.createServer(async (req, res) => {
  // refuse other websites (and DNS tricks) trying to reach this server through the browser
  if (!LOCAL.test(req.headers.host || '') || (req.headers.origin && !LOCAL.test(req.headers.origin.replace(/^http:\/\//, '')))) return json(res, 403, { error: 'local use only' });
  const url = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'POST') {
    let b; try { b = await body(req); } catch { return json(res, 400, { error: 'bad request' }); }
    if (url === '/api/test') { const msg = test(b.kind); return json(res, msg ? 200 : 400, { msg: msg || 'Unknown test' }); }
    if (url === '/api/limit') { limit = Math.min(8, Math.max(2, +b.value || 4)); emit('limit', limit); save(); return json(res, 200, { limit }); }
    if (url === '/api/awake') { mac.keepAwake(!!b.on); emit('system', system()); return json(res, 200, { msg: b.on ? 'Your Mac will stay awake' : 'Normal sleep is back on' }); }
    if (url === '/api/clear') { incidents = incidents.filter(i => !i.end); save(); emit('incidents', incidents); return json(res, 200, { msg: 'Finished incidents cleared' }); }
    return json(res, 404, { error: 'not found' });
  }
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(`event: init\ndata: ${JSON.stringify({ signals: SIGNALS, history, incidents, limit, system: system() })}\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  if (url === '/api/readings.csv') {
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename=anomaly-watch.csv' });
    return res.end(['time,' + KEYS.map(k => `${k}_${SIGNALS[k].unit},${k}_score`).join(','), ...history.map(h => new Date(h.t).toISOString() + ',' + KEYS.map(k => `${h.v[k] ?? ''},${h.s[k] ?? ''}`).join(','))].join('\n'));
  }
  const f = path.join(PUB, path.normalize(url === '/' ? '/index.html' : url));
  if (!f.startsWith(PUB + path.sep)) return json(res, 403, { error: 'forbidden' });
  fs.readFile(f, (e, d) => { if (e) return json(res, 404, { error: 'not found' }); res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); });
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Anomaly Watch may already be open at http://localhost:${PORT}` : e.message); process.exit(1); })
  .listen(PORT, '127.0.0.1', () => { mac.start(process.env.PROBE_HOST || '1.1.1.1'); setInterval(tick, 1000); setInterval(() => emit('system', system()), 3000); console.log(`Anomaly Watch: http://localhost:${PORT}  (Ctrl+C to stop)`); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { save(); process.exit(0); });
