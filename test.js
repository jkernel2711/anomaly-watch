// node test.js : checks the detector, then runs the real server on a spare port
const assert = require('assert'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Detector } = require('./lib/detector');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let seed = 3; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  let d = new Detector(3), ev = []; const feed = (n, f) => { for (let i = 0; i < n; i++) { const r = d.step(f(), 4); if (r.event) ev.push(r.event); } };
  feed(600, () => 20 + rnd() * 6); assert.deepEqual(ev, [], 'steady noise raises nothing');
  feed(1, () => 90); feed(10, () => 22); assert.deepEqual(ev, [], 'a single blip raises nothing');
  feed(6, () => 90); feed(10, () => 22); assert.deepEqual(ev, ['start', 'end'], 'a real spike opens and closes once');
  ev = []; feed(400, () => 60 + rnd() * 4); assert.deepEqual(ev, ['start', 'end'], 'a lasting change becomes the new normal');
  console.log('ok  detector');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-')), base = 'http://127.0.0.1:7499';
  const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: 7499, DATA_DIR: dir }, stdio: 'inherit' });
  try {
    await wait(36000);
    const init = async () => { const c = new AbortController(), r = await fetch(base + '/events', { signal: c.signal }); let b = ''; const dec = new TextDecoder(); for await (const x of r.body) { b += dec.decode(x, { stream: true }); if (b.includes('\n\n')) break; } c.abort(); return JSON.parse(b.split('\n\n')[0].split('data: ')[1]); };
    const post = (u, b, h = {}) => fetch(base + u, { method: 'POST', body: JSON.stringify(b), headers: h });
    let s = await init(); const v = s.history.at(-1).v; console.log('    readings', JSON.stringify(v));
    assert(v.cpu >= 0 && v.mem > 5 && v.mem <= 100); assert(s.history.some(r => r.v.disk > 0), 'disk is live'); assert(s.history.some(r => r.v.net > 0), 'network is live');
    assert(s.system.byCpu.length === 6 && s.system.specs.os.startsWith('macOS ')); console.log('ok  live macOS readings');
    assert.equal((await post('/api/test', { kind: 'net' }, { Origin: 'http://evil.example' })).status, 403); assert.equal((await fetch(base + '/..%2fserver.js')).status, 404); console.log('ok  other websites are refused');
    await post('/api/test', { kind: 'net' }); let i; for (let n = 0; n < 45 && !(i && i.end); n++) { await wait(1000); s = await init(); i = s.incidents.find(x => x.signal === 'net' && x.test); }
    assert(i && i.end && i.peak > 3000, 'test spike recorded and closed'); console.log('ok  spike detected and closed');
    p.kill(); await wait(500); assert(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'))).incidents.some(x => x.id === i.id)); console.log('ok  incidents survive a restart');
  } finally { p.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('All good');
})().catch(e => { console.error('FAILED', e.message); process.exitCode = 1; });
