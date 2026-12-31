// Learns what is normal for one signal and scores how unusual each new reading is.
// Two views are averaged: distance from the recent median (robust) and from a moving average (fast).
const LEARN = 30, WINDOW = 120;
const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

class Detector {
  constructor(floor) { this.floor = floor; this.reset(); }   // floor = smallest change worth noticing
  reset() { this.win = []; this.avg = null; this.varr = 0; this.open = false; this.hits = 0; this.calm = 0; }

  step(x, limit) {
    let mid = x, scale = this.floor, score = 0, sign = 1;
    if (this.win.length >= 10) {
      mid = median(this.win);
      scale = Math.max(1.4826 * median(this.win.map(v => Math.abs(v - mid))), this.floor);
      const a = (x - mid) / scale, b = (x - this.avg) / Math.sqrt(this.varr + this.floor ** 2);
      sign = Math.sign(a) || 1;
      if (this.win.length >= LEARN) score = (Math.abs(a) + Math.abs(b)) / 2;
    }
    const odd = score > limit;
    // odd readings teach the baseline slowly, so a spike never becomes "normal" but a lasting change does
    const rate = odd ? 0.015 : 0.1;
    if (this.avg === null) this.avg = x;
    const d = x - this.avg;
    this.avg += rate * d; this.varr = (1 - rate) * (this.varr + rate * d * d);
    this.win.push(odd ? mid + sign * limit * scale * 0.5 : x);
    if (this.win.length > WINDOW) this.win.shift();

    let event = null;                                         // 2 odd readings open, 4 calm ones close
    if (odd) { this.calm = 0; if (++this.hits >= 2 && !this.open) { this.open = true; event = 'start'; } }
    else { this.hits = 0; if (this.open && ++this.calm >= 4) { this.open = false; this.calm = 0; event = 'end'; } }
    return { score, dir: sign > 0 ? 'up' : 'down', mid, lo: mid - limit * scale, hi: mid + limit * scale, open: this.open, learning: this.win.length < LEARN, event };
  }
}
module.exports = { Detector, LEARN };
