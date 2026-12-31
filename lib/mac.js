// Live readings from macOS built-in tools. No admin password, no packages.
const { spawn, execFile } = require('child_process');
const os = require('os'), net = require('net');
const run = (cmd, args) => new Promise(r => execFile(cmd, args, { maxBuffer: 8e6, timeout: 15000 }, (e, out) => r(String(out || ''))));
const live = { cpu: 0, cores: [], mem: 0, memUsed: 0, swap: null, disk: 0, net: 0, lat: null, apps: [], battery: null, awake: false, specs: {} };
const children = new Set();

let prev = os.cpus();
function cpu() {
  const now = os.cpus(); let busy = 0, all = 0;
  live.cores = now.map((c, i) => {
    let total = 0; for (const k in c.times) total += c.times[k] - prev[i].times[k];
    const used = total - (c.times.idle - prev[i].times.idle);
    busy += used; all += total; return total ? Math.round(100 * used / total) : 0;
  });
  prev = now; live.cpu = all ? 100 * busy / all : 0;
}

function disk() {
  const p = spawn('iostat', ['-d', '-w', '1']); children.add(p); p.on('error', () => {});
  let buf = '', first = true;
  p.stdout.on('data', d => {
    buf += d; const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) {
      const f = l.trim().split(/\s+/).map(Number);                // KB/t, tps, MB/s for each disk
      if (f.length < 3 || f.length % 3 || f.some(Number.isNaN)) continue;
      if (first) { first = false; continue; }                     // first row is the average since boot
      live.disk = f.reduce((s, v, i) => s + (i % 3 === 2 ? v : 0), 0);
    }
  });
}

let lastNet = null;
async function network() {
  const seen = new Set(); let bytes = 0;
  for (const l of (await run('netstat', ['-ibn'])).split('\n')) {
    const f = l.trim().split(/\s+/);
    if (!/^en\d+$/.test(f[0]) || !/^<Link/.test(f[2] || '') || seen.has(f[0])) continue;
    seen.add(f[0]); bytes += (+f.at(-5) || 0) + (+f.at(-2) || 0);
  }
  const t = Date.now();
  if (lastNet && bytes >= lastNet.bytes) live.net = (bytes - lastNet.bytes) / 1024 / ((t - lastNet.t) / 1000);
  lastNet = { t, bytes };
}

// Counted like Activity Monitor: apps + wired + compressed. File cache is not "used".
async function memory() {
  const [vm, sw] = await Promise.all([run('vm_stat', []), run('sysctl', ['-n', 'vm.swapusage'])]);
  const page = +(vm.match(/page size of (\d+)/) || [])[1] || 16384;
  const n = k => +((vm.match(new RegExp(k + ':\\s+(\\d+)')) || [])[1] || 0) * page;
  const used = n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor');
  live.memUsed = used > 0 ? Math.min(used, os.totalmem()) : os.totalmem() - os.freemem();
  live.mem = 100 * live.memUsed / os.totalmem();
  const s = sw.match(/total = ([\d.]+)M\s+used = ([\d.]+)M/);
  if (s) live.swap = { total: s[1] * 1048576, used: s[2] * 1048576 };
}

async function apps() {
  const by = {}, cores = os.cpus().length;
  for (const l of (await run('ps', ['-Aceo', 'pcpu=,rss=,comm='])).split('\n')) {
    const m = l.match(/^\s*([\d.]+)\s+(\d+)\s+(.+)$/); if (!m) continue;
    const name = m[3].trim().replace(/ Helper.*$/, ''), a = by[name] ||= { name, n: 0, cpu: 0, mem: 0 };
    a.n++; a.cpu += m[1] / cores; a.mem += m[2] * 1024;
  }
  live.apps = Object.values(by);
}

function latency(host) {
  if (host === 'off') return;
  const t = process.hrtime.bigint(), s = net.connect({ host, port: 443, timeout: 1500 });
  s.once('connect', () => { live.lat = Number(process.hrtime.bigint() - t) / 1e6; s.destroy(); });
  s.once('timeout', () => { live.lat = 1500; s.destroy(); });
  s.once('error', () => { live.lat = null; });                   // offline is a gap, not a zero
}

async function battery() {
  const o = await run('pmset', ['-g', 'batt']), m = o.match(/(\d+)%/);
  live.battery = m ? { pct: +m[1], plugged: /AC Power/.test(o) } : null;
}

async function specs() {
  const [hw, gpu, ver] = await Promise.all([run('system_profiler', ['SPHardwareDataType', '-json']), run('system_profiler', ['SPDisplaysDataType', '-json']), run('sw_vers', ['-productVersion'])]);
  live.specs = { model: 'Mac', chip: os.cpus()[0].model.trim(), cores: os.cpus().length, memory: os.totalmem(), os: 'macOS ' + ver.trim() };
  try { live.specs.model = JSON.parse(hw).SPHardwareDataType[0].machine_name; } catch {}
  try { live.specs.gpu = JSON.parse(gpu).SPDisplaysDataType.map(g => g.sppci_model + (g.sppci_cores ? `, ${g.sppci_cores} cores` : '')).join(' + '); } catch {}
}

let caff = null;
function keepAwake(on) {
  if (on && !caff) {
    const p = caff = spawn('caffeinate', ['-dims', '-w', String(process.pid)]); children.add(p);
    p.on('error', () => {}); p.on('close', () => { children.delete(p); if (caff === p) { caff = null; live.awake = false; } });
  } else if (!on && caff) { const p = caff; caff = null; p.kill(); }
  live.awake = !!on;
}

const every = (fn, ms) => (async function go() { try { await fn(); } catch {} setTimeout(go, ms); })();
function start(host) {
  disk(); specs(); every(network, 1000); every(memory, 1000); every(apps, 2500); every(battery, 15000); every(() => latency(host), 2000);
  process.on('exit', () => children.forEach(c => c.kill()));
}
module.exports = { live, cpu, start, keepAwake };
