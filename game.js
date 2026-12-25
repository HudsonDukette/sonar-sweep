/* Sonar Sweep - a dark deep-sea arcade game. All art and sound are generated in code. */
(() => {
'use strict';

// ---------------------------------------------------------------- helpers
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const $ = (id) => document.getElementById(id);
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
function fmt(t) {
  if (!(t > 0)) return '—';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ':' + s.toFixed(1).padStart(4, '0');
}

// ---------------------------------------------------------------- save
const SAVE_KEY = 'sonar-sweep-save-v1';
const LEVEL_COUNT = 27;
const W = 1000;            // corridor width in world units
const SUB_R = 14;          // sub collision radius
const LIT_TIME = 3.0;      // seconds an object stays outlined after a ping
const RING_SPEED = 760;
const RING_MAX = 440;
const LAT_SPEED = 300;
const EFFORT = 2.3;

function freshSave() {
  return { unlocked: 1, stars: new Array(LEVEL_COUNT).fill(0), bestTime: new Array(LEVEL_COUNT).fill(0), bestEndless: 0, muted: false };
}
let save = freshSave();
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return;
    const s = freshSave();
    s.unlocked = clamp(parseInt(d.unlocked, 10) || 1, 1, LEVEL_COUNT);
    if (Array.isArray(d.stars)) for (let i = 0; i < LEVEL_COUNT; i++) s.stars[i] = clamp(parseInt(d.stars[i], 10) || 0, 0, 3);
    if (Array.isArray(d.bestTime)) for (let i = 0; i < LEVEL_COUNT; i++) { const t = +d.bestTime[i]; s.bestTime[i] = t > 0 && isFinite(t) ? t : 0; }
    s.bestEndless = Math.max(0, parseInt(d.bestEndless, 10) || 0);
    s.muted = !!d.muted;
    save = s;
  } catch (e) { /* storage can be blocked on some file:// setups */ }
}
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
}
loadSave();
const endlessUnlocked = () => save.stars[LEVEL_COUNT - 1] > 0;

// ---------------------------------------------------------------- sound (WebAudio, all generated)
const Sfx = {
  ctx: null, master: null, muted: save.muted,
  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(this.ctx.destination);
    } catch (e) { this.ctx = null; }
  },
  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      try { this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.02); } catch (e) { /* ignore */ }
    }
  },
  tone(type, f0, f1, t0, dur, vol) {
    if (!this.ctx || this.muted) return;
    try {
      const c = this.ctx, t = c.currentTime + t0;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.04);
    } catch (e) { /* ignore */ }
  },
  ping() { if (!this.ctx) return; this.tone('sine', 1180, 560, 0, 0.55, 0.20); this.tone('sine', 1180, 600, 0.16, 0.45, 0.07); this.tone('triangle', 2360, 1200, 0, 0.18, 0.035); },
  pickup() { if (!this.ctx) return; this.tone('sine', 620, 660, 0, 0.12, 0.16); this.tone('sine', 930, 990, 0.07, 0.2, 0.14); this.tone('triangle', 1240, 1300, 0.14, 0.22, 0.08); },
  hit() { if (!this.ctx) return; this.tone('triangle', 140, 42, 0, 0.42, 0.38); this.tone('sawtooth', 90, 38, 0, 0.3, 0.16); this.tone('square', 220, 70, 0, 0.12, 0.08); },
  win() { if (!this.ctx) return; [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone('sine', f, f, 0.08 + i * 0.11, 0.42, 0.17)); this.tone('triangle', 1568, 1568, 0.5, 0.5, 0.06); },
  lose() { if (!this.ctx) return; this.tone('triangle', 330, 82, 0, 0.7, 0.24); this.tone('sine', 220, 55, 0.05, 0.8, 0.14); },
  click() { if (!this.ctx) return; this.tone('sine', 760, 880, 0, 0.07, 0.10); },
  unlock() { if (!this.ctx) return; [392, 523.25].forEach((f, i) => this.tone('sine', f, f, i * 0.09, 0.3, 0.12)); }
};

// ---------------------------------------------------------------- levels (27 short dives)
// rocks: [x,y,r]  gates: [y, cx, gap]  mines: [x,y]  sweep: [y, amp, period, phase]  lamps: [x,y,amp,period,radius]
// bats: [x,y]  cells: [x,y, seconds before it fades once found]
const LEVELS = [
  { name: 'First Ping', len: 2500, par: 20, drain: 2.0, hint: 'Ping to light the dark. Steer around the rock.',
    rocks: [[500, 1000, 95]], bats: [[500, 560], [280, 1320], [720, 1700]] },
  { name: 'Split Rock', len: 2800, par: 22, drain: 2.0, hint: 'Two rocks. Weave between them.',
    rocks: [[260, 1050, 130], [740, 1420, 130]], bats: [[660, 800], [400, 1250], [420, 1750]] },
  { name: 'Battery Run', len: 3000, par: 24, drain: 2.7, hint: 'Cells refill your light. Grab them all.',
    rocks: [[500, 1550, 100], [180, 2200, 90], [820, 2200, 90]], bats: [[300, 650], [700, 950], [300, 1250], [700, 1850], [500, 2450]] },
  { name: 'First Mines', len: 3000, par: 24, drain: 2.2, hint: 'Mines do not move here. Give them room.',
    rocks: [[230, 900, 100], [770, 1850, 100]], mines: [[620, 1250], [380, 1700]], bats: [[300, 700], [760, 1450], [500, 2200]] },
  { name: 'Drifters', len: 3200, par: 26, drain: 2.2, hint: 'Drifting mines sweep the lane. Time your move.',
    rocks: [[150, 1350, 95], [850, 2100, 95]], sweep: [[1000, 230, 5, 0], [1700, 260, 4.2, 1.5], [2400, 200, 3.6, 3]],
    bats: [[500, 640], [430, 1400], [500, 2050], [500, 2750]] },
  { name: 'Lantern Fish', len: 3200, par: 26, drain: 2.3, hint: 'Lanterns show what your ping cannot reach.',
    lamps: [[500, 1150, 300, 6, 150], [500, 2050, 320, 5, 140]], rocks: [[290, 1150, 95], [710, 1150, 95], [500, 2100, 110]],
    bats: [[500, 740], [500, 1620], [820, 2500]] },
  { name: 'Drift and Stone', len: 3400, par: 27, drain: 2.3, hint: 'Stone and drift together now.',
    rocks: [[250, 950, 110], [750, 1520, 110], [500, 2150, 120]], sweep: [[1250, 200, 4.4, 0.5], [1900, 240, 4.0, 2.2], [2700, 260, 3.4, 1.0]],
    bats: [[700, 780], [300, 1730], [500, 2500], [780, 3050]] },
  { name: 'Needle Gate', len: 3200, par: 26, drain: 2.4, hint: 'Narrow gaps. Line up early.',
    gates: [[1050, 500, 140], [1800, 450, 135], [2500, 560, 135]], bats: [[500, 780], [450, 1450], [560, 2200], [500, 2850]] },
  { name: 'Moving Gap', len: 3400, par: 27, drain: 2.4, hint: 'A narrow gap with a mine drifting across the lane.',
    gates: [[1150, 500, 150], [2100, 470, 140]], sweep: [[1550, 160, 3.6, 0], [2600, 170, 3.2, 2]], bats: [[500, 800], [500, 1750], [470, 2700]] },
  { name: 'Sweep the Dark', len: 3600, par: 29, drain: 2.5, hint: 'Follow the lanterns through the rocks.',
    lamps: [[500, 1150, 310, 5.5, 150], [500, 1950, 280, 4.5, 140], [500, 2700, 300, 5, 150]],
    rocks: [[290, 1150, 110], [710, 1150, 110], [240, 1950, 120], [760, 1950, 120], [500, 2700, 120]],
    sweep: [[1550, 180, 3.8, 1], [2350, 220, 3.4, 0.4]], bats: [[500, 780], [500, 1730], [500, 2500], [820, 3050]] },
  { name: 'Timed Cells', len: 3200, par: 27, drain: 2.7, hint: 'Timed cells fade a few seconds after you find them.',
    rocks: [[300, 1000, 110], [700, 1480, 110], [500, 2250, 120]],
    cells: [[650, 800, 4], [350, 1250, 4], [640, 1700, 4], [270, 2060, 4], [780, 2640, 4], [500, 2880, 4]] },
  { name: 'Rattled', len: 3600, par: 29, drain: 2.5, hint: 'A long field of drift. Keep pinging.',
    rocks: [[220, 900, 110], [760, 1350, 110], [300, 2000, 120], [720, 2700, 120]],
    sweep: [[1100, 210, 4.6, 0], [1700, 230, 3.8, 1.2], [2350, 240, 3.6, 2.4], [3000, 220, 3.2, 0.3]],
    bats: [[500, 640], [520, 1540], [250, 2540], [760, 3150]] },
  { name: 'Under the Wire', len: 3600, par: 29, drain: 2.5, hint: 'Gates and drift. Pick your line.',
    gates: [[1100, 490, 130], [1850, 450, 140]], sweep: [[1450, 180, 3.4, 0.6], [2250, 200, 3.0, 1.8], [2850, 220, 2.8, 0.2]],
    bats: [[490, 800], [450, 1600], [240, 2520], [450, 3120]] },
  { name: 'Lamp and Mine', len: 3800, par: 30, drain: 2.5, hint: 'Lanterns over the gates, mines between them.',
    lamps: [[500, 1000, 300, 5, 150], [500, 1800, 300, 4.2, 145], [500, 2600, 300, 4.8, 150]],
    gates: [[1000, 500, 160], [2600, 500, 160]], sweep: [[1400, 200, 3.8, 0.5], [2200, 220, 3.4, 1.5], [3050, 200, 3.0, 2.5]],
    bats: [[500, 700], [500, 1620], [500, 2420], [500, 3300]] },
  { name: 'Squeeze', len: 3600, par: 29, drain: 2.6, hint: 'Tight gates. Timed cells in the gaps.',
    gates: [[1050, 430, 120], [1750, 560, 120], [2450, 440, 120], [3100, 560, 125]],
    cells: [[430, 900, 4.5], [560, 1560, 4.5], [440, 2260, 4.5], [560, 2900, 4.5]] },
  { name: 'Double Gate', len: 3800, par: 31, drain: 2.6, hint: 'Four gates in a row. Keep moving.',
    gates: [[1000, 470, 150], [1700, 520, 140], [2400, 430, 140], [3100, 570, 140]],
    sweep: [[1350, 150, 3.6, 0], [2060, 170, 3.4, 1], [2760, 180, 3.2, 2]], bats: [[470, 800], [520, 1480], [430, 2180], [570, 2880]] },
  { name: 'Deep Current', len: 4000, par: 32, drain: 2.6, speed: 160, hint: 'Faster water. More drift.',
    rocks: [[300, 850, 110], [700, 1250, 120], [220, 1750, 100], [780, 2200, 110], [500, 2700, 130]],
    sweep: [[1500, 200, 4.0, 0.4], [2000, 220, 3.6, 1.6], [2500, 240, 3.2, 2.6], [3200, 220, 3.0, 0.8], [3600, 240, 2.8, 1.9]],
    bats: [[700, 700], [300, 1500], [780, 2400], [500, 2950], [300, 3500]] },
  { name: 'Flicker', len: 3800, par: 31, drain: 2.8, hint: 'Short lantern sweeps. Flickering cells.',
    lamps: [[500, 1100, 320, 4.0, 150], [500, 1900, 320, 3.6, 150], [500, 2700, 320, 3.2, 150]],
    rocks: [[300, 1100, 110], [700, 1100, 110], [500, 1900, 115], [260, 2700, 115], [740, 2700, 115]],
    cells: [[620, 900, 4], [500, 1540, 4], [300, 2350, 4], [700, 3050, 4]] },
  { name: 'Sonar Maze', len: 4000, par: 32, drain: 2.6, hint: 'Gates with mines in the lanes between.',
    gates: [[950, 470, 140], [1600, 560, 130], [2250, 440, 130], [2900, 540, 135], [3450, 470, 140]],
    mines: [[1250, 470], [1920, 440], [2580, 540], [3200, 470]], cells: [[470, 800, 5], [560, 1420, 5], [440, 2070, 5], [540, 2720, 5], [470, 3280, 5]] },
  { name: 'Black Water', len: 4000, par: 32, drain: 2.9, hint: 'Open water. Nothing but drifting mines.',
    lamps: [[500, 1500, 300, 4.5, 140], [500, 2500, 300, 4.0, 140]],
    sweep: [[1000, 250, 4.2, 0], [1500, 260, 3.8, 1.4], [2000, 270, 3.5, 2.8], [2500, 280, 3.2, 0.7], [3000, 280, 3.0, 2.0], [3500, 260, 2.8, 1.0]],
    bats: [[500, 700], [500, 1650], [500, 2350], [500, 3250]] },
  { name: 'Gauntlet', len: 4200, par: 34, drain: 2.7, hint: 'Six gates. Stay smooth.',
    gates: [[950, 470, 140], [1500, 540, 130], [2050, 450, 125], [2600, 560, 130], [3150, 450, 130], [3650, 540, 140]],
    bats: [[470, 780], [540, 1300], [450, 1850], [560, 2400], [450, 2950], [540, 3420]], exitX: 540 },
  { name: 'Thin Ice', len: 4000, par: 32, drain: 2.9, hint: 'Tighter gates, faster drift, timed cells.',
    gates: [[1000, 450, 120], [1700, 540, 120], [2400, 450, 120], [3100, 540, 120]],
    sweep: [[1350, 150, 3.2, 0.3], [2050, 160, 3.0, 1.2], [2750, 160, 2.8, 2.1], [3450, 150, 2.6, 0.9]],
    cells: [[450, 850, 4], [540, 1550, 4], [450, 2250, 4], [540, 2950, 4]] },
  { name: 'The Long Dark', len: 4400, par: 35, drain: 2.7, speed: 160, hint: 'A long dive. Watch your light.',
    rocks: [[250, 800, 110], [760, 1150, 110], [240, 1600, 100], [780, 1950, 110], [500, 2400, 125], [260, 2850, 110], [740, 3200, 110], [500, 3600, 120]],
    sweep: [[1350, 190, 3.8, 0.5], [2150, 220, 3.4, 1.7], [2600, 230, 3.0, 0.2], [3400, 210, 2.8, 2.4], [3900, 220, 2.8, 1.1]],
    bats: [[560, 640], [300, 1350], [780, 2300], [500, 2620], [700, 3450], [500, 3900]] },
  { name: 'Lantern Run', len: 4200, par: 34, drain: 2.8, hint: 'Lanterns sweep across the gates.',
    lamps: [[500, 950, 320, 4.0, 150], [500, 1650, 320, 3.6, 150], [500, 2350, 320, 3.2, 150], [500, 3050, 300, 3.0, 150], [500, 3650, 300, 3.4, 150]],
    gates: [[950, 480, 140], [1650, 530, 130], [2350, 470, 130], [3050, 540, 130]],
    sweep: [[1300, 170, 3.0, 0.4], [2000, 170, 2.8, 1.3], [2700, 170, 2.6, 2.2], [3400, 170, 2.6, 0.6]],
    cells: [[480, 780, 4], [530, 1480, 4], [470, 2180, 4], [540, 2880, 4], [500, 3500, 4]] },
  { name: 'Edge of the Map', len: 4400, par: 36, drain: 2.9, speed: 165, hint: 'The last charted water. Stay ahead of the sweep.',
    gates: [[900, 450, 130], [1500, 560, 125], [2100, 450, 125], [2700, 560, 120], [3300, 450, 125], [3850, 540, 130]],
    sweep: [[1200, 160, 3.0, 0], [1800, 170, 2.8, 1.0], [2400, 170, 2.6, 2.0], [3000, 170, 2.6, 0.5], [3600, 160, 2.4, 1.5]],
    cells: [[450, 760, 4], [560, 1320, 4], [450, 1900, 4], [560, 2500, 4], [450, 3080, 4], [540, 3640, 4]] },
  { name: 'The Trench', len: 4600, par: 38, drain: 3.0, speed: 170, hint: 'Everything at once. The trench has no floor.',
    lamps: [[500, 900, 300, 3.2, 150], [500, 1500, 300, 3.0, 145], [500, 2100, 300, 2.8, 150], [500, 2700, 300, 2.6, 145], [500, 3300, 300, 2.6, 150], [500, 3900, 300, 2.8, 150]],
    gates: [[900, 480, 140], [1500, 530, 125], [2100, 460, 125], [2700, 540, 125], [3300, 460, 125], [3900, 530, 130]],
    sweep: [[1200, 150, 2.8, 0.2], [1800, 150, 2.6, 1.1], [2400, 150, 2.5, 2.0], [3000, 150, 2.4, 0.7], [3600, 150, 2.3, 1.6], [4200, 150, 2.4, 2.4]],
    bats: [[480, 760], [530, 1320], [460, 1900], [540, 2500], [460, 3080], [530, 3700], [500, 4250]] },
  { name: 'Dead Reckoning', len: 4800, par: 40, drain: 3.0, speed: 175, hint: 'The last dive. Every light you have left.',
    lamps: [[500, 900, 300, 3.0, 150], [500, 1500, 300, 2.8, 145], [500, 2200, 300, 2.6, 150], [500, 2900, 300, 2.6, 145], [500, 3600, 300, 2.8, 150], [500, 4250, 300, 2.8, 150]],
    gates: [[900, 480, 140], [1550, 530, 125], [2200, 460, 125], [2850, 540, 125], [3500, 460, 125], [4150, 530, 130]],
    sweep: [[1250, 150, 2.7, 0.2], [1900, 150, 2.5, 1.1], [2550, 150, 2.4, 2.0], [3200, 150, 2.3, 0.7], [3850, 150, 2.2, 1.6], [4500, 150, 2.3, 2.4]],
    cells: [[450, 760, 4], [560, 1340, 4], [450, 1980, 4], [560, 2620, 4], [450, 3280, 4], [560, 3920, 4]],
    bats: [[530, 760], [460, 1340], [540, 1980], [460, 2620], [540, 3280], [460, 3920], [500, 4500]] }
];

function rockShape(seed) {
  const pts = [], n = 13;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * TAU;
    const k = 0.86 + 0.13 * Math.sin(seed * 1.7 + i * 2.3) + 0.06 * Math.sin(seed * 0.9 + i * 4.1);
    pts.push({ c: Math.cos(ang), s: Math.sin(ang), k });
  }
  return pts;
}
function makeRock(x, y, r, seed) {
  return { type: 'rock', x, y, r, shape: rockShape(seed + y * 0.013 + x * 0.007), lit: 0, hl: 0, lastPing: -1, seed };
}
function makeMine(x, y, amp, per, ph, seed) {
  return { type: 'mine', baseX: x, x, y, r: 17, amp: amp || 0, w: per ? TAU / per : 0, ph: ph || 0, rot: seed * 0.7, spin: 0.7 + (seed % 5) * 0.12, lit: 0, hl: 0, lastPing: -1, seed };
}
function makeLamp(x, y, amp, per, radius, ph) {
  return { type: 'lamp', baseX: x, x, y, r: 10, amp: amp || 0, w: TAU / (per || 5), ph: ph || 0, radius: radius || 140, rot: 0, lit: 0, hl: 0, lastPing: -1 };
}
function makeBat(x, y, timed, seed) {
  return { type: 'bat', x, y, r: 14, timed: timed || 0, life: timed || 0, discovered: false, dead: false, lit: 0, hl: 0, lastPing: -1, seed: seed || 0 };
}

function buildObjects(def, len) {
  const objs = [];
  let seed = 3;
  (def.rocks || []).forEach(([x, y, r]) => objs.push(makeRock(x, y, r, ++seed)));
  (def.gates || []).forEach(([y, cx, gap, R]) => {
    R = R || 240;
    objs.push(makeRock(cx - gap / 2 - R, y, R, ++seed));
    objs.push(makeRock(cx + gap / 2 + R, y, R, ++seed));
  });
  (def.mines || []).forEach(([x, y]) => objs.push(makeMine(x, y, 0, 0, 0, ++seed)));
  (def.sweep || []).forEach(([y, amp, per, ph]) => objs.push(makeMine(500, y, amp, per, ph, ++seed)));
  (def.lamps || []).forEach(([x, y, amp, per, rad], i) => objs.push(makeLamp(x, y, amp, per, rad, i * 1.3)));
  (def.bats || []).forEach(([x, y]) => objs.push(makeBat(x, y, 0, ++seed)));
  (def.cells || []).forEach(([x, y, t]) => objs.push(makeBat(x, y, t, ++seed)));
  objs.push({ type: 'exit', x: def.exitX || 500, y: len - 100, r: 42, lit: 0, hl: 0, lastPing: -1 });
  return objs;
}

// ---------------------------------------------------------------- state
const cv = $('game'), ctx = cv.getContext('2d');
const screenEl = $('screen'), hudEl = $('hud'), steerEl = $('steer'), hintEl = $('hHint');
const pauseBtn = $('pauseBtn'), muteBtn = $('muteBtn');
const view = { cw: 0, ch: 0, dpr: 1, scale: 1, vw: 1000, vh: 560, camX: 0, camY: 0 };
let screen = 'title';          // title | select | play | pause | win | lose
let run = null;
let attract = null;
let clock = 0;
let touchMode = false;
let hintTimer = 0;

const input = {
  left: false, right: false, btnL: false, btnR: false,
  pointers: new Map(), dragId: null, dragAxis: 0,
  holding: false, holdT: 0, pingCooldown: 0
};

function makeAttract() {
  const objs = [];
  objs.push(makeRock(292, 450, 100, 11), makeRock(752, 420, 88, 17));
  objs.push(makeMine(610, 360, 130, 4.2, 0.4, 5), makeMine(390, 300, 80, 3.4, 1.8, 9));
  objs.push(makeBat(430, 400, 0, 2), makeBat(640, 300, 0, 4), makeBat(350, 205, 0, 6));
  objs.push({ type: 'exit', x: 520, y: 525, r: 42, lit: 0, hl: 0, lastPing: -1 });
  return {
    attract: true, objects: objs, rings: [], pingId: 0, pingTimer: 0.4, time: 0, effects: [], shake: 0,
    sub: { x: 500, y: 230, vx: 0, inv: 0, hull: 3, light: 100 }
  };
}
attract = makeAttract();

function newRun(mode, def, levelNo) {
  const len = def ? def.len : Infinity;
  const r = {
    mode, level: levelNo || 0, name: def ? def.name : 'Endless Descent', hint: def ? def.hint : 'No floor to this trench. Cells refill light. Score climbs as you dive.',
    par: def ? def.par : 0, len, speed: def ? (def.speed || 150) : 150, drain: def ? def.drain : EFFORT,
    sub: { x: 500, y: 70, vx: 0, inv: 1.2, hull: 3, light: 100 },
    time: 0, pings: 0, hits: 0, batsGot: 0, batsTotal: 0,
    objects: def ? buildObjects(def, len) : [], rings: [], pingId: 0, effects: [], shake: 0,
    over: false, won: false, reason: '', stars: 0, score: 0,
    lastBandY: 560, lastGateX: 500, bandCount: 0, rng: (Date.now() % 100000) + 7
  };
  r.batsTotal = r.objects.filter(o => o.type === 'bat').length;
  if (mode === 'endless') { while (r.lastBandY < r.sub.y + 2100) spawnBand(r); }
  return r;
}

// endless spawner
function rnd(r) { r.rng = (r.rng * 1664525 + 1013904223) >>> 0; return r.rng / 4294967296; }
function spawnBand(r) {
  const d = clamp((r.lastBandY - 600) / 22000, 0, 1);
  const spacing = lerp(380, 280, d) + rnd(r) * 50;
  const ny = r.lastBandY + spacing;
  r.bandCount++;
  let batX, batY = ny - spacing * 0.36;
  if (rnd(r) < 0.62) {
    const gap = lerp(310, 140, d) * (0.94 + rnd(r) * 0.14);
    let cx = r.lastGateX + (rnd(r) * 2 - 1) * Math.min(250, spacing * 1.5);
    cx = clamp(cx, 150 + gap / 2, 850 - gap / 2);
    r.objects.push(makeRock(cx - gap / 2 - 240, ny, 240, r.bandCount * 3 + 1));
    r.objects.push(makeRock(cx + gap / 2 + 240, ny, 240, r.bandCount * 3 + 2));
    r.lastGateX = cx;
    batX = cx;
    if (d > 0.2 && rnd(r) < 0.5) r.objects.push(makeMine(cx + (rnd(r) < 0.5 ? -1 : 1) * (gap * 0.9 + 80), ny - spacing * 0.55, 130 + rnd(r) * 80, lerp(4, 2.8, d), rnd(r) * TAU, r.bandCount + 20));
  } else {
    const amp = 140 + rnd(r) * 140, per = lerp(4.6, 2.5, d);
    r.objects.push(makeMine(500, ny, amp, per, rnd(r) * TAU, r.bandCount + 40));
    if (rnd(r) < 0.5) r.objects.push(makeMine(500, ny - spacing * 0.5, amp * 0.9, per * 1.1, rnd(r) * TAU, r.bandCount + 60));
    batX = 500 + (rnd(r) * 2 - 1) * 70;
  }
  if (r.bandCount > 1 && rnd(r) < 0.9) r.objects.push(makeBat(clamp(batX, 90, 910), batY, 0, r.bandCount + 80));
  if (r.bandCount % 5 === 0) r.objects.push(makeLamp(500, ny - spacing * 0.8, 190, 4 + rnd(r) * 1.5, 135, rnd(r) * TAU));
  r.lastBandY = ny;
}

// ---------------------------------------------------------------- game logic
function ping() {
  if (input.pingCooldown > 0) return false;
  if (screen !== 'play' && screen !== 'title' && screen !== 'select') return false;
  input.pingCooldown = 0.26;
  Sfx.ping();
  let sc = null;
  if (screen === 'play') { sc = run; if (run) run.pings++; }
  else if (!run) sc = attract;
  if (sc) sc.rings.push({ id: ++sc.pingId, x: sc.sub.x, y: sc.sub.y, r: 0, max: RING_MAX });
  return true;
}

function burst(sc, x, y, n, spd, size) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, v = spd * (0.35 + Math.random() * 0.8);
    sc.effects.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.45 + Math.random() * 0.35, max: 0.8, size: size * (0.5 + Math.random() * 0.8) });
  }
}

function discover(o) {
  if (o.type !== 'bat' || o.discovered) return;
  o.discovered = true;
  if (o.timed > 0) o.life = o.timed;
}

function revealPing(sc, o, ring) {
  o.lit = 1;
  discover(o);
  if (o.type === 'exit') burst(sc, o.x, o.y, 6, 90, 2);
}

function updateScene(sc, dt, isPlay) {
  const sub = sc.sub;
  // move mines and lamps
  for (const o of sc.objects) {
    if (o.type === 'mine') { o.x = o.baseX + (o.amp ? o.amp * Math.sin(sc.time * o.w + o.ph) : 0); o.rot += dt * o.spin; }
    else if (o.type === 'lamp') { o.x = o.baseX + (o.amp ? o.amp * Math.sin(sc.time * o.w + o.ph) : 0); o.rot += dt * 0.6; }
    if (o.lit > 0) o.lit = Math.max(0, o.lit - dt / LIT_TIME);
  }
  // rings expand and reveal objects
  for (const ring of sc.rings) {
    ring.r += RING_SPEED * dt;
    for (const o of sc.objects) {
      if (o.dead || o.lastPing === ring.id) continue;
      const d = Math.hypot(o.x - ring.x, o.y - ring.y);
      if (d - o.r <= ring.r) { o.lastPing = ring.id; revealPing(sc, o, ring); }
    }
  }
  if (sc.rings.length) sc.rings = sc.rings.filter(rg => rg.r < rg.max);
  // light from sub headlamp, halo and lanterns (also starts timed cells)
  const lf = clamp(sub.light / 100, 0, 1);
  const hlLen = 140 + 90 * lf;
  for (const o of sc.objects) {
    if (o.dead) continue;
    let v = 0;
    const dx = o.x - sub.x, dy = o.y - sub.y, d = Math.hypot(dx, dy);
    if (dy > 0 && d < hlLen + o.r && Math.abs(dx) < (dy + o.r * 0.6) * 0.55) v = Math.max(v, 0.62);
    if (d < 52 + o.r) v = Math.max(v, 0.5);
    for (const l of sc.objects) {
      if (l.type !== 'lamp') continue;
      if (Math.hypot(o.x - l.x, o.y - l.y) < l.radius + o.r * 0.4) v = Math.max(v, 0.5);
    }
    o.hl = v;
    if (v > 0) discover(o);
  }
  // timed cells run down after they are found
  for (const o of sc.objects) {
    if (o.type === 'bat' && !o.dead && o.timed > 0 && o.discovered) {
      o.life -= dt;
      if (o.life <= 0) { o.dead = true; burst(sc, o.x, o.y, 8, 70, 2); if (isPlay) Sfx.click(); }
    }
  }
  // effects
  for (const e of sc.effects) { e.x += e.vx * dt; e.y += e.vy * dt; e.vx *= 0.94; e.vy *= 0.94; e.life -= dt; }
  if (sc.effects.length) sc.effects = sc.effects.filter(e => e.life > 0);
  if (sc.shake > 0) sc.shake = Math.max(0, sc.shake - dt * 2.2);
}

function updateAttract(dt) {
  const a = attract;
  a.time += dt;
  a.sub.x = 500 + Math.sin(a.time * 0.42) * 150;
  a.sub.y = 230 + Math.sin(a.time * 0.8) * 12;
  a.sub.vx = Math.cos(a.time * 0.42) * 63;
  a.pingTimer -= dt;
  if (a.pingTimer <= 0 && input.pingCooldown <= 0) {
    a.pingTimer = 1.55;
    input.pingCooldown = 0.26;
    if (Sfx.ctx) Sfx.ping();
    a.rings.push({ id: ++a.pingId, x: a.sub.x, y: a.sub.y, r: 0, max: RING_MAX });
  }
  updateScene(a, dt, false);
}

function scoreOf(r) { return Math.floor((r.sub.y - 70) / 6) + r.batsGot * 40; }

function updateRun(dt) {
  const r = run, sub = r.sub;
  if (r.over) return;
  r.time += dt;
  if (r.mode === 'endless') {
    r.speed = Math.min(280, 150 + (sub.y - 70) * 0.0055);
    while (r.lastBandY < sub.y + 2100) spawnBand(r);
  }
  // steering
  let axis = (input.right || input.btnR ? 1 : 0) - (input.left || input.btnL ? 1 : 0);
  if (axis === 0 && input.dragId !== null) axis = input.dragAxis;
  sub.vx += (axis * LAT_SPEED - sub.vx) * Math.min(1, dt * 11);
  sub.x = clamp(sub.x + sub.vx * dt, 34, W - 34);
  sub.y += r.speed * dt;
  if (sub.inv > 0) sub.inv = Math.max(0, sub.inv - dt);
  // light
  sub.light -= r.drain * dt;
  if (sub.light <= 0) { sub.light = 0; fail('Your light ran out.'); return; }
  // hold to ping
  if (input.holding) {
    input.holdT -= dt;
    if (input.holdT <= 0) { if (ping()) input.holdT = 0.55; else input.holdT = 0.04; }
  }
  updateScene(r, dt, true);
  // collisions
  for (const o of r.objects) {
    if (o.dead) continue;
    const dx = o.x - sub.x, dy = o.y - sub.y, d = Math.hypot(dx, dy);
    if (o.type === 'rock' || o.type === 'mine') {
      if (d < o.r + SUB_R) {
        if (o.type === 'mine') o.lit = 1;
        if (sub.inv <= 0) { hitBump(o); if (r.over) return; }
      }
    } else if (o.type === 'bat') {
      if (d < o.r + SUB_R + 8) collect(o);
    } else if (o.type === 'exit') {
      if (d < o.r + 8) { winLevel(); return; }
    }
  }
  // endless: keep the object list short
  if (r.mode === 'endless') {
    const cut = view.camY - 400;
    if (r.objects.length > 60) r.objects = r.objects.filter(o => o.y > cut && !o.dead);
  }
}

function hitBump(o) {
  const r = run, sub = r.sub;
  r.hits++; sub.hull--; sub.inv = 1.5; r.shake = 0.6;
  const dir = sub.x <= o.x ? -1 : 1;
  sub.x = clamp(sub.x + dir * 46, 34, W - 34);
  sub.y = Math.max(70, sub.y - 24);
  sub.vx = dir * 90;
  burst(r, sub.x, sub.y, 16, 190, 3);
  Sfx.hit();
  if (sub.hull <= 0) fail('Your hull gave out.');
}

function collect(o) {
  const r = run, sub = r.sub;
  o.dead = true;
  r.batsGot++;
  sub.light = Math.min(100, sub.light + 26);
  burst(r, o.x, o.y, 12, 140, 2.5);
  Sfx.pickup();
}

function fail(reason) {
  const r = run;
  r.over = true; r.won = false; r.reason = reason;
  screen = 'lose';
  Sfx.lose();
  if (r.mode === 'endless') {
    r.score = scoreOf(r);
    r.newBest = r.score > save.bestEndless;
    if (r.newBest) save.bestEndless = r.score;
    persist();
  }
  updateSteerVisibility();
  showLose();
}

function winLevel() {
  const r = run, sub = r.sub;
  if (r.mode !== 'level') return;
  r.over = true; r.won = true;
  const i = r.level - 1;
  const under = r.time <= r.par;
  const allBat = r.batsGot === r.batsTotal;
  const noHit = r.hits === 0;
  const raw = (under ? 1 : 0) + (allBat ? 1 : 0) + (noHit ? 1 : 0);
  const earned = clamp(Math.max(1, raw), 1, 3);
  r.stars = earned;
  r.result = { under, allBat, noHit, raw: raw };
  const prevBest = save.bestTime[i] || 0;
  r.newBest = !prevBest || r.time < prevBest;
  if (r.newBest) save.bestTime[i] = Math.round(r.time * 100) / 100;
  if (earned > save.stars[i]) save.stars[i] = earned;
  if (save.unlocked < Math.min(LEVEL_COUNT, r.level + 1)) save.unlocked = Math.min(LEVEL_COUNT, r.level + 1);
  persist();
  screen = 'win';
  Sfx.win();
  updateSteerVisibility();
  showWin();
}

// ---------------------------------------------------------------- DOM screens
function showScreen(html, cls) {
  screenEl.className = 'screen' + (cls ? ' ' + cls : '');
  screenEl.innerHTML = html;
  screenEl.style.display = 'flex';
  screenEl.scrollTop = 0;
}
function hideScreen() { screenEl.style.display = 'none'; screenEl.innerHTML = ''; }

function starSpans(n, big) {
  let h = '';
  for (let i = 0; i < 3; i++) h += '<span class="star' + (i < n ? ' on' : '') + '">' + (i < n ? '★' : '☆') + '</span>';
  return h;
}

function titleMarkup() {
  const totalStars = save.stars.reduce((a, b) => a + b, 0);
  const end = endlessUnlocked();
  return '<div class="titleWrap">' +
    '<div><div class="kicker">A DEEP-SEA ARCADE DIVE</div>' +
    '<h1 class="logo">SONAR SWEEP</h1>' +
    '<p class="tagline">Black water. One ping. Find the hatch.</p></div>' +
    '<div class="titleBtns">' +
    '<button class="btn primary wide" type="button" data-action="select">PLAY</button>' +
    '<button class="btn wide" type="button" data-action="endless"' + (end ? '' : ' disabled') + '>' + (end ? 'ENDLESS' : 'ENDLESS · CLEAR DIVE ' + LEVEL_COUNT + ' TO UNLOCK') + '</button>' +
    '<div class="meta">★ ' + totalStars + ' / ' + (LEVEL_COUNT * 3) + (save.bestEndless ? ' · ENDLESS BEST ' + save.bestEndless : '') + '</div>' +
    '<p class="help">Tap or hold the water to ping. Drag to steer, or use ← → / A D. On touch screens use the steer pads. Grab cells to refill your light. Reach the hatch.</p>' +
    '</div></div>';
}

function showTitle() {
  screen = 'title'; run = null;
  hudEl.classList.add('hidden'); steerEl.classList.add('hidden'); pauseBtn.classList.add('hidden');
  hintEl.classList.add('hidden');
  showScreen(titleMarkup(), 'title');
}

function showSelect() {
  screen = 'select'; run = null;
  hudEl.classList.add('hidden'); steerEl.classList.add('hidden'); pauseBtn.classList.add('hidden');
  hintEl.classList.add('hidden');
  const totalStars = save.stars.reduce((a, b) => a + b, 0);
  let tiles = '';
  for (let i = 0; i < LEVEL_COUNT; i++) {
    const open = i + 1 <= save.unlocked;
    const L = LEVELS[i];
    const sub = open ? (save.bestTime[i] ? 'best ' + fmt(save.bestTime[i]) : 'not cleared') : 'clear dive ' + pad2(i) + ' to open';
    tiles += '<button class="tile' + (open ? '' : ' locked') + '" type="button" data-action="level" data-level="' + (i + 1) + '"' + (open ? '' : ' disabled') + '>' +
      '<span class="tileTop"><span class="tileNo">' + pad2(i + 1) + '</span><span class="tileStars">' + (open ? starSpans(save.stars[i], false) : '<span class="lockTag">LOCKED</span>') + '</span></span>' +
      '<span class="tileName">' + (open ? L.name : '— — —') + '</span>' +
      '<span class="tileSub">' + sub + '</span></button>';
  }
  const endOpen = endlessUnlocked();
  const endTile = '<button class="tile endless' + (endOpen ? '' : ' locked') + '" type="button" data-action="endless"' + (endOpen ? '' : ' disabled') + '>' +
    '<span><span class="tileNo">∞ ENDLESS DESCENT</span></span>' +
    '<span class="tileSub">' + (endOpen ? 'best ' + save.bestEndless + ' · score climbs as you dive' : 'clear dive ' + LEVEL_COUNT + ' to open') + '</span></button>';
  showScreen('<div class="selectWrap">' +
    '<div class="selectHead"><button class="btn" type="button" data-action="title">← BACK</button>' +
    '<h2>SELECT DIVE</h2><div class="meta">★ ' + totalStars + ' / ' + (LEVEL_COUNT * 3) + '</div></div>' +
    '<div class="grid">' + tiles + endTile + '</div></div>');
}

function updateSteerVisibility() {
  const isTouch = touchMode || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  steerEl.classList.toggle('hidden', !(screen === 'play' && isTouch));
}

function resetInput() {
  input.left = input.right = input.btnL = input.btnR = false;
  input.holding = false; input.holdT = 0; input.pingCooldown = 0;
  input.dragId = null; input.dragAxis = 0; input.pointers.clear();
}

let hudCache = {};
function setText(el, txt) {
  const k = el.id;
  if (hudCache[k] !== txt) { hudCache[k] = txt; el.textContent = txt; }
}

function startLevel(n) {
  n = clamp(n | 0, 1, LEVEL_COUNT);
  run = newRun('level', LEVELS[n - 1], n);
  beginPlay();
}
function startEndless(force) {
  if (!force && !endlessUnlocked()) return;
  run = newRun('endless', null, 0);
  beginPlay();
}
function beginPlay() {
  screen = 'play';
  resetInput();
  hideScreen();
  hudEl.classList.remove('hidden');
  pauseBtn.classList.remove('hidden');
  hudCache = {};
  hintEl.classList.remove('hidden', 'fade');
  hintEl.textContent = run.hint;
  hintTimer = 6.5;
  updateSteerVisibility();
  updateHud();
}

function showWin() {
  const r = run, res = r.result;
  const next = r.level < LEVEL_COUNT ? r.level + 1 : 0;
  const finalDive = r.level === LEVEL_COUNT;
  const criteria = '<ul class="criteria">' +
    '<li class="' + (res.under ? 'ok' : '') + '"><span class="st">★</span> Finish under par<em>' + fmt(r.time) + ' / ' + fmt(r.par) + '</em></li>' +
    '<li class="' + (res.allBat ? 'ok' : '') + '"><span class="st">★</span> Collect every cell<em>' + r.batsGot + ' / ' + r.batsTotal + '</em></li>' +
    '<li class="' + (res.noHit ? 'ok' : '') + '"><span class="st">★</span> Take no hits<em>' + r.hits + ' hit' + (r.hits === 1 ? '' : 's') + '</em></li>' +
    '</ul>';
  let buttons = '';
  if (next) buttons += '<button class="btn primary" type="button" data-action="next">NEXT DIVE</button>';
  if (finalDive) buttons += '<button class="btn primary" type="button" data-action="endless">ENDLESS MODE</button>';
  buttons += '<button class="btn" type="button" data-action="retry">RETRY</button>' +
    '<button class="btn" type="button" data-action="select">LEVELS</button>';
  let note = '';
  if (finalDive) note = '<p class="note">Endless Descent is unlocked. The trench has no floor.</p>';
  else if (res.raw === 0) note = '<p class="note">One star for reaching the hatch.</p>';
  showScreen('<div class="panel">' +
    '<div class="kicker">DIVE ' + pad2(r.level) + ' COMPLETE</div>' +
    '<h2 class="panelTitle">HATCH REACHED</h2>' +
    '<div class="bigStars" aria-label="' + r.stars + ' of 3 stars">' + starSpans(r.stars, true) + '</div>' +
    criteria +
    '<p class="meta">' + r.name.toUpperCase() + ' · BEST ' + fmt(save.bestTime[r.level - 1]) + (r.newBest ? ' · NEW BEST' : '') + '</p>' +
    note + '<div class="row">' + buttons + '</div></div>', 'modal');
}

function showLose() {
  const r = run;
  if (r.mode === 'endless') {
    showScreen('<div class="panel">' +
      '<div class="kicker">ENDLESS DESCENT</div>' +
      '<h2 class="panelTitle">RUN OVER</h2>' +
      '<p class="reason">' + r.reason + '</p>' +
      '<div class="score">' + r.score + '</div>' +
      '<p class="meta">BEST ' + save.bestEndless + ' · CELLS ' + r.batsGot + ' · ' + fmt(r.time) + ' DOWN' + (r.newBest ? ' · NEW BEST' : '') + '</p>' +
      '<div class="row"><button class="btn primary" type="button" data-action="retry">AGAIN</button>' +
      '<button class="btn" type="button" data-action="select">LEVELS</button>' +
      '<button class="btn" type="button" data-action="title">TITLE</button></div></div>', 'modal');
  } else {
    showScreen('<div class="panel">' +
      '<div class="kicker">DIVE ' + pad2(r.level) + ' · ' + r.name.toUpperCase() + '</div>' +
      '<h2 class="panelTitle">SIGNAL LOST</h2>' +
      '<p class="reason">' + r.reason + '</p>' +
      '<p class="meta">' + fmt(r.time) + ' · CELLS ' + r.batsGot + ' / ' + r.batsTotal + ' · HITS ' + r.hits + '</p>' +
      '<div class="row"><button class="btn primary" type="button" data-action="retry">RETRY</button>' +
      '<button class="btn" type="button" data-action="select">LEVELS</button></div></div>', 'modal');
  }
}

function pauseGame() {
  if (screen !== 'play' || !run) return;
  screen = 'pause';
  updateSteerVisibility();
  showScreen('<div class="panel">' +
    '<div class="kicker">DIVE ' + (run.mode === 'level' ? pad2(run.level) : '∞') + '</div>' +
    '<h2 class="panelTitle">PAUSED</h2>' +
    '<p class="reason">' + (run.mode === 'level' ? run.name : 'Endless Descent') + '</p>' +
    '<div class="row"><button class="btn primary" type="button" data-action="resume">RESUME</button>' +
    '<button class="btn" type="button" data-action="retry">RETRY</button>' +
    '<button class="btn" type="button" data-action="select">LEVELS</button></div></div>', 'modal');
}
function resumeGame() {
  if (screen !== 'pause' || !run) return;
  screen = 'play';
  hideScreen();
  updateSteerVisibility();
}

function toggleMute() {
  save.muted = !save.muted;
  Sfx.ensure();
  Sfx.setMuted(save.muted);
  persist();
  updateMuteButton();
}
function updateMuteButton() {
  muteBtn.classList.toggle('muted', save.muted);
  muteBtn.setAttribute('aria-pressed', save.muted ? 'true' : 'false');
  muteBtn.setAttribute('aria-label', save.muted ? 'Unmute sound' : 'Mute sound');
  muteBtn.title = save.muted ? 'Unmute sound' : 'Mute sound';
  muteBtn.textContent = save.muted ? '♪̸' : '♪';
}

function updateHud() {
  if (!run) return;
  const r = run, sub = r.sub;
  if (r.mode === 'level') {
    setText($('hLevel'), pad2(r.level) + ' · ' + r.name.toUpperCase());
    setText($('hTime'), fmt(r.time) + ' / PAR ' + fmt(r.par));
    setText($('hBest'), 'BEST ' + (save.bestTime[r.level - 1] ? fmt(save.bestTime[r.level - 1]) : '—'));
    setText($('hBat'), 'CELLS ' + r.batsGot + '/' + r.batsTotal);
    const s1 = r.time <= r.par ? 1 : 0, s2 = r.batsGot === r.batsTotal ? 1 : 0, s3 = r.hits === 0 ? 1 : 0;
    const key = '' + s1 + s2 + s3 + r.level;
    if (hudCache.stars !== key) {
      hudCache.stars = key;
      $('hStars').innerHTML = '<span class="star' + (s1 ? ' on' : '') + '">' + (s1 ? '★' : '☆') + '</span>' +
        '<span class="star' + (s2 ? ' on' : '') + '">' + (s2 ? '★' : '☆') + '</span>' +
        '<span class="star' + (s3 ? ' on' : '') + '">' + (s3 ? '★' : '☆') + '</span>';
    }
  } else {
    setText($('hLevel'), 'ENDLESS DESCENT');
    setText($('hTime'), 'SCORE ' + scoreOf(r));
    setText($('hBest'), 'BEST ' + save.bestEndless);
    setText($('hBat'), 'CELLS ' + r.batsGot);
    const key = 'e' + sub.hull + 'x' + r.bandCount;
    if (hudCache.stars !== key) {
      hudCache.stars = key;
      $('hStars').innerHTML = '<span class="star on">DEPTH ' + Math.max(0, Math.round((sub.y - 70) / 10)) + ' m</span>';
    }
  }
  setText($('hHull'), '◆'.repeat(Math.max(0, sub.hull)) + '◇'.repeat(Math.max(0, 3 - sub.hull)));
  const fill = $('lightFill');
  const lw = clamp(sub.light, 0, 100).toFixed(1) + '%';
  if (hudCache.lw !== lw) { hudCache.lw = lw; fill.style.width = lw; }
  const low = sub.light < 25;
  if (hudCache.low !== low) { hudCache.low = low; fill.classList.toggle('low', low); }
}

// ---------------------------------------------------------------- events
screenEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b || b.disabled) return;
  Sfx.ensure(); Sfx.click();
  const a = b.dataset.action;
  if (a === 'select') showSelect();
  else if (a === 'title') showTitle();
  else if (a === 'level') startLevel(parseInt(b.dataset.level, 10));
  else if (a === 'endless') {
    if (screen === 'win' || screen === 'lose' || screen === 'title' || screen === 'select') {
      if (endlessUnlocked()) startEndless(); else showTitle();
    }
  }
  else if (a === 'retry') { if (run && run.mode === 'endless') startEndless(true); else if (run) startLevel(run.level); }
  else if (a === 'next') { if (run) startLevel(run.level + 1); }
  else if (a === 'resume') resumeGame();
});

muteBtn.addEventListener('click', () => { Sfx.ensure(); toggleMute(); Sfx.click(); });
pauseBtn.addEventListener('click', () => { if (screen === 'play') pauseGame(); else if (screen === 'pause') resumeGame(); });

function bindSteer(btn, on, off) {
  const down = (e) => {
    e.preventDefault(); e.stopPropagation();
    Sfx.ensure();
    if (e.pointerType === 'touch') touchMode = true;
    on();
    try { btn.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  };
  const up = (e) => { e.preventDefault(); off(); };
  btn.addEventListener('pointerdown', down);
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('lostpointercapture', up);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { touchMode = true; updateSteerVisibility(); } }, true);
bindSteer($('steerL'), () => { input.btnL = true; }, () => { input.btnL = false; });
bindSteer($('steerR'), () => { input.btnR = true; }, () => { input.btnR = false; });

cv.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  Sfx.ensure();
  if (e.pointerType === 'touch') { touchMode = true; updateSteerVisibility(); }
  if (screen !== 'play') return;
  input.pointers.set(e.pointerId, { ox: e.clientX, oy: e.clientY });
  if (input.dragId === null) { input.dragId = e.pointerId; input.dragAxis = 0; }
  input.holding = true;
  input.pingCooldown = Math.min(input.pingCooldown, 0.05);
  ping();
  input.holdT = 0.55;
  try { cv.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
});
cv.addEventListener('pointermove', (e) => {
  const p = input.pointers.get(e.pointerId);
  if (!p) return;
  if (e.pointerId === input.dragId) {
    const dx = e.clientX - p.ox;
    input.dragAxis = Math.abs(dx) > 12 ? clamp(dx / 70, -1, 1) : 0;
  }
});
function endPointer(e) {
  if (!input.pointers.has(e.pointerId)) return;
  input.pointers.delete(e.pointerId);
  if (input.dragId === e.pointerId) { input.dragId = null; input.dragAxis = 0; }
  if (input.pointers.size === 0) input.holding = false;
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  const c = e.code;
  if (c === 'ArrowLeft' || c === 'KeyA') { input.left = true; e.preventDefault(); Sfx.ensure(); }
  else if (c === 'ArrowRight' || c === 'KeyD') { input.right = true; e.preventDefault(); Sfx.ensure(); }
  else if (c === 'Space') { e.preventDefault(); Sfx.ensure(); if (screen === 'play') ping(); }
  else if (c === 'Escape' || c === 'KeyP') { if (screen === 'play') pauseGame(); else if (screen === 'pause') resumeGame(); }
  else if (c === 'KeyM') { toggleMute(); }
  else if (c === 'Enter' || c === 'NumpadEnter') {
    // Confirm the main action on the title, pause and result screens.
    if (screen === 'play' || screen === 'select') return;
    const ae = document.activeElement;
    if (ae && ae.closest && ae.closest('#screen')) return; // a focused button takes Enter itself
    e.preventDefault();
    Sfx.ensure(); Sfx.click();
    if (screen === 'title') showSelect();
    else if (screen === 'pause') resumeGame();
    else if (screen === 'win') {
      if (run && run.level < LEVEL_COUNT) startLevel(run.level + 1);
      else if (endlessUnlocked()) startEndless();
    } else if (screen === 'lose' && run) {
      if (run.mode === 'endless') startEndless(true); else startLevel(run.level);
    }
  }
});
window.addEventListener('keyup', (e) => {
  const c = e.code;
  if (c === 'ArrowLeft' || c === 'KeyA') input.left = false;
  else if (c === 'ArrowRight' || c === 'KeyD') input.right = false;
});
window.addEventListener('blur', () => { input.left = input.right = input.btnL = input.btnR = false; });

// placeholder: drawing and the main loop live in the second half of this file
// ================================================================ drawing
const SNOW = [];
for (let i = 0; i < 70; i++) SNOW.push({ x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.7, ph: Math.random() * TAU });

function resize() {
  const cw = Math.max(1, window.innerWidth), ch = Math.max(1, window.innerHeight);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
  view.cw = cw; view.ch = ch; view.dpr = dpr;
  view.scale = Math.max(cw, ch) / 1000;
  view.vw = cw / view.scale; view.vh = ch / view.scale;
}
window.addEventListener('resize', resize);

function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}

function updateCameraFor(sc) {
  const sub = sc.sub;
  view.camX = view.vw >= W ? -(view.vw - W) / 2 : clamp(sub.x - view.vw / 2, 0, W - view.vw);
  if (sc === attract) view.camY = sub.y - view.vh * 0.4;
  else if (sc.mode === 'endless') view.camY = sub.y - view.vh * 0.36;
  else view.camY = view.vh >= sc.len ? 0 : clamp(sub.y - view.vh * 0.36, 0, sc.len - view.vh);
}

function drawBackdrop(t) {
  const c = ctx, cw = view.cw, ch = view.ch;
  const g = c.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, '#031a2f'); g.addColorStop(0.45, '#041c33'); g.addColorStop(1, '#010913');
  c.fillStyle = g; c.fillRect(0, 0, cw, ch);
  const rg = c.createRadialGradient(cw * 0.5, ch * 0.18, 0, cw * 0.5, ch * 0.18, Math.max(cw, ch) * 0.8);
  rg.addColorStop(0, 'rgba(20,92,132,0.34)'); rg.addColorStop(0.5, 'rgba(8,44,72,0.15)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = rg; c.fillRect(0, 0, cw, ch);
  // drifting marine snow
  const span = ch + 20;
  for (const p of SNOW) {
    const px = (((p.x * cw + Math.sin(t * 0.3 + p.ph) * 18 + t * p.z * 3) % cw) + cw) % cw;
    const py = (((p.y * ch + view.camY * view.scale * 0.3 * p.z + t * 9 * p.z) % span) + span) % span - 10;
    c.fillStyle = 'rgba(140,230,255,' + (0.07 + 0.22 * p.z).toFixed(3) + ')';
    c.beginPath(); c.arc(px, py, 0.8 + 1.9 * p.z, 0, TAU); c.fill();
  }
}

function drawWalls(SX, SY) {
  const c = ctx, s = view.scale, ch = view.ch;
  const x0 = SX(0), x1 = SX(W);
  if (x0 > 0) { c.fillStyle = 'rgba(1,6,14,.6)'; c.fillRect(0, 0, x0, ch); }
  if (x1 < view.cw) { c.fillStyle = 'rgba(1,6,14,.6)'; c.fillRect(x1, 0, view.cw - x1, ch); }
  c.save();
  c.strokeStyle = 'rgba(79,227,255,.32)'; c.lineWidth = Math.max(1.3, 1.8 * s);
  c.shadowColor = 'rgba(79,227,255,.75)'; c.shadowBlur = 12 * s;
  c.beginPath(); c.moveTo(x0, 0); c.lineTo(x0, ch); c.moveTo(x1, 0); c.lineTo(x1, ch); c.stroke();
  c.restore();
  // depth ticks
  c.save();
  c.fillStyle = 'rgba(120,220,250,.4)';
  c.font = '600 ' + Math.max(9, Math.round(10 * s)) + 'px "Trebuchet MS","Segoe UI",sans-serif';
  c.textAlign = 'right'; c.textBaseline = 'middle';
  const yMin = Math.max(0, Math.floor(view.camY / 200) * 200);
  for (let wy = yMin; wy < view.camY + view.vh + 200; wy += 200) {
    if (wy > (run && run.mode === 'level' ? run.len : 1e9)) break;
    const py = SY(wy);
    c.fillRect(x0, py, 12 * s, Math.max(1, 1.5 * s));
    c.fillRect(x1 - 12 * s, py, 12 * s, Math.max(1, 1.5 * s));
    c.fillText(Math.round(wy * 0.11) + ' m', x1 - 18 * s, py);
  }
  c.restore();
}

function drawRock(c, o, x, y, s, vis) {
  const r = o.r * s;
  const a = clamp(vis * 1.15, 0, 1);
  c.save(); c.globalAlpha = a;
  c.beginPath();
  for (let i = 0; i < o.shape.length; i++) {
    const p = o.shape[i], px = x + p.c * r * p.k, py = y + p.s * r * p.k;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath();
  const g = c.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.08, x, y, r * 1.08);
  g.addColorStop(0, '#10406a'); g.addColorStop(0.6, '#082a46'); g.addColorStop(1, '#03121f');
  c.fillStyle = g; c.fill();
  c.shadowColor = 'rgba(79,227,255,.85)'; c.shadowBlur = 14 * s;
  c.strokeStyle = 'rgba(126,233,255,' + (0.5 + 0.45 * Math.min(1, o.lit)).toFixed(2) + ')';
  c.lineWidth = Math.max(1.4, 2.2 * s);
  c.stroke();
  c.shadowBlur = 0; c.globalAlpha = a * 0.5;
  c.beginPath();
  for (let i = 0; i < o.shape.length; i++) {
    const p = o.shape[i], px = x + p.c * r * p.k * 0.72 - r * 0.05, py = y + p.s * r * p.k * 0.72 + r * 0.05;
    if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
  }
  c.closePath(); c.strokeStyle = 'rgba(160,240,255,.45)'; c.lineWidth = Math.max(1, 1.2 * s); c.stroke();
  c.restore();
}

function drawMine(c, o, x, y, s, vis, t) {
  const R = o.r * s;
  c.save();
  c.globalAlpha = clamp(vis * 1.1, 0, 1);
  c.translate(x, y); c.rotate(o.rot);
  c.shadowColor = 'rgba(79,227,255,.9)'; c.shadowBlur = 12 * s;
  c.strokeStyle = 'rgba(150,238,255,.95)'; c.lineWidth = Math.max(1.3, 2 * s); c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    c.moveTo(Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85);
    c.lineTo(Math.cos(a) * R * 1.62, Math.sin(a) * R * 1.62);
  }
  c.stroke();
  c.beginPath(); c.arc(0, 0, R, 0, TAU);
  const g = c.createRadialGradient(-R * 0.3, -R * 0.3, R * 0.05, 0, 0, R);
  g.addColorStop(0, '#12405f'); g.addColorStop(0.7, '#082338'); g.addColorStop(1, '#03111d');
  c.fillStyle = g; c.fill(); c.strokeStyle = '#8fefff'; c.lineWidth = Math.max(1.4, 2 * s); c.stroke();
  c.shadowBlur = 0; c.rotate(-o.rot);
  const blink = 0.55 + 0.45 * Math.sin(t * 7 + o.seed * 2.1);
  c.fillStyle = 'rgba(220,250,255,' + blink.toFixed(2) + ')';
  c.beginPath(); c.arc(0, 0, R * 0.3, 0, TAU); c.fill();
  c.restore();
}

function drawBat(c, o, x, y, s, vis, t) {
  const R = o.r * s;
  let alpha = clamp(vis * 1.15, 0, 1);
  if (o.timed > 0 && o.discovered) {
    const frac = clamp(o.life / o.timed, 0, 1);
    if (frac < 0.35 && Math.sin(t * 34) < 0) alpha *= 0.35;
  }
  c.save(); c.globalAlpha = alpha; c.translate(x, y);
  const halo = c.createRadialGradient(0, 0, R * 0.2, 0, 0, R * 3);
  halo.addColorStop(0, 'rgba(110,232,255,.35)'); halo.addColorStop(1, 'rgba(110,232,255,0)');
  c.fillStyle = halo; c.beginPath(); c.arc(0, 0, R * 3, 0, TAU); c.fill();
  // timed ring
  if (o.timed > 0) {
    c.save();
    c.strokeStyle = 'rgba(150,238,255,.85)'; c.lineWidth = Math.max(1.4, 2 * s);
    if (o.discovered) {
      const frac = clamp(o.life / o.timed, 0, 1);
      c.beginPath(); c.arc(0, 0, R * 2.15, -Math.PI / 2, -Math.PI / 2 + TAU * frac); c.stroke();
    } else {
      c.setLineDash([4 * s, 5 * s]);
      c.strokeStyle = 'rgba(150,238,255,.55)';
      c.beginPath(); c.arc(0, 0, R * 2.15, 0, TAU); c.stroke();
    }
    c.restore();
  }
  // cell body
  c.shadowColor = 'rgba(79,227,255,.9)'; c.shadowBlur = 14 * s;
  rr(c, -R * 0.62, -R * 1.05, R * 1.24, R * 2.1, R * 0.38);
  const g = c.createLinearGradient(-R, 0, R, 0);
  g.addColorStop(0, '#0c3d5e'); g.addColorStop(0.5, '#14719e'); g.addColorStop(1, '#0a3452');
  c.fillStyle = g; c.fill();
  c.strokeStyle = '#a8f4ff'; c.lineWidth = Math.max(1.3, 1.9 * s); c.stroke();
  c.shadowBlur = 0;
  c.fillStyle = 'rgba(160,240,255,.9)';
  rr(c, -R * 0.28, -R * 1.32, R * 0.56, R * 0.34, R * 0.1); c.fill();
  // bolt
  c.fillStyle = '#f0fdff';
  c.beginPath();
  c.moveTo(R * 0.12, -R * 0.75); c.lineTo(-R * 0.36, R * 0.08); c.lineTo(-R * 0.02, R * 0.08);
  c.lineTo(-R * 0.16, R * 0.72); c.lineTo(R * 0.36, -R * 0.14); c.lineTo(R * 0.02, -R * 0.14);
  c.closePath(); c.fill();
  c.restore();
}

function drawLamp(c, o, x, y, s, t) {
  const R = o.radius * s;
  const pulse = 0.85 + 0.15 * Math.sin(t * 2.2 + o.ph);
  c.save();
  const g = c.createRadialGradient(x, y, 2, x, y, R);
  g.addColorStop(0, 'rgba(90,222,255,' + (0.2 * pulse).toFixed(3) + ')');
  g.addColorStop(0.55, 'rgba(60,190,240,' + (0.08 * pulse).toFixed(3) + ')');
  g.addColorStop(1, 'rgba(40,150,210,0)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y, R, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(120,230,255,' + (0.28 * pulse).toFixed(3) + ')';
  c.lineWidth = Math.max(1, 1.4 * s); c.setLineDash([6 * s, 8 * s]);
  c.beginPath(); c.arc(x, y, R * 0.98, 0, TAU); c.stroke();
  c.setLineDash([]);
  // orb
  const orb = 9 * s;
  const og = c.createRadialGradient(x, y, 0, x, y, orb * 1.6);
  og.addColorStop(0, 'rgba(225,252,255,.95)'); og.addColorStop(0.45, 'rgba(110,232,255,.75)'); og.addColorStop(1, 'rgba(60,180,230,0)');
  c.fillStyle = og; c.beginPath(); c.arc(x, y, orb * 1.7, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(190,246,255,.8)'; c.lineWidth = Math.max(1.2, 1.6 * s); c.lineCap = 'round';
  c.save(); c.translate(x, y); c.rotate(o.rot);
  c.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    c.moveTo(Math.cos(a) * orb * 1.25, Math.sin(a) * orb * 1.25);
    c.lineTo(Math.cos(a) * orb * 2.0, Math.sin(a) * orb * 2.0);
  }
  c.stroke(); c.restore();
  c.restore();
}

function drawExit(c, o, x, y, s, t, sub) {
  const d = Math.hypot(o.x - sub.x, o.y - sub.y);
  const beacon = d < 400 ? 0.22 + 0.12 * Math.sin(t * 3) : 0;
  const vis = Math.max(o.lit, o.hl || 0, beacon);
  if (vis <= 0.02) return;
  const R = o.r * s;
  const full = Math.max(o.lit, o.hl || 0);
  c.save();
  c.translate(x, y);
  c.globalAlpha = clamp(vis * 1.25, 0, 1);
  const halo = c.createRadialGradient(0, 0, R * 0.1, 0, 0, R * 2.4);
  halo.addColorStop(0, 'rgba(110,232,255,' + (0.25 + 0.25 * full).toFixed(3) + ')');
  halo.addColorStop(1, 'rgba(110,232,255,0)');
  c.fillStyle = halo; c.beginPath(); c.arc(0, 0, R * 2.4, 0, TAU); c.fill();
  c.shadowColor = 'rgba(79,227,255,.9)'; c.shadowBlur = 16 * s;
  c.strokeStyle = 'rgba(160,240,255,.95)'; c.lineWidth = Math.max(1.6, 2.6 * s);
  c.save(); c.rotate(t * 0.5);
  c.setLineDash([10 * s, 7 * s]);
  c.beginPath(); c.arc(0, 0, R, 0, TAU); c.stroke();
  c.restore(); c.setLineDash([]);
  c.beginPath(); c.arc(0, 0, R * 0.64, 0, TAU); c.stroke();
  // hatch bars
  c.lineWidth = Math.max(1.4, 2.2 * s);
  c.beginPath(); c.moveTo(-R * 0.4, 0); c.lineTo(-R * 0.1, 0); c.moveTo(R * 0.1, 0); c.lineTo(R * 0.4, 0); c.stroke();
  // chevrons pointing up
  c.beginPath();
  c.moveTo(-R * 0.34, -R * 0.38); c.lineTo(0, -R * 0.72); c.lineTo(R * 0.34, -R * 0.38);
  c.moveTo(-R * 0.34, -R * 0.12); c.lineTo(0, -R * 0.46); c.lineTo(R * 0.34, -R * 0.12);
  c.stroke();
  c.shadowBlur = 0;
  c.fillStyle = 'rgba(230,250,255,' + (0.75 * (0.6 + 0.4 * full)).toFixed(2) + ')';
  c.beginPath(); c.arc(-R * 0.5, -R * 0.5, Math.max(1.5, 2.2 * s) * (0.6 + 0.5 * Math.abs(Math.sin(t * 4))), 0, TAU); c.fill();
  c.restore();
}

function drawSub(c, x, y, vx, light, inv, t, s) {
  const tilt = clamp(vx / LAT_SPEED, -1, 1) * 0.26;
  const lf = clamp(light / 100, 0, 1);
  const flick = lf < 0.25 ? 0.68 + 0.32 * Math.sin(t * 37) : 1;
  // halo
  const halo = c.createRadialGradient(x, y, 2, x, y, 84 * s);
  halo.addColorStop(0, 'rgba(100,225,255,' + (0.16 + 0.12 * lf).toFixed(3) + ')');
  halo.addColorStop(1, 'rgba(100,225,255,0)');
  c.fillStyle = halo; c.beginPath(); c.arc(x, y, 84 * s, 0, TAU); c.fill();
  // headlight cone
  const hl = (140 + 90 * lf) * s;
  c.save(); c.translate(x, y); c.rotate(tilt);
  const lg = c.createLinearGradient(0, -18 * s, 0, -18 * s - hl);
  lg.addColorStop(0, 'rgba(120,235,255,' + (0.24 * flick).toFixed(3) + ')');
  lg.addColorStop(0.6, 'rgba(120,235,255,' + (0.08 * flick).toFixed(3) + ')');
  lg.addColorStop(1, 'rgba(120,235,255,0)');
  c.beginPath();
  c.moveTo(-7 * s, -18 * s); c.lineTo(-hl * 0.56, -18 * s - hl); c.lineTo(hl * 0.56, -18 * s - hl); c.lineTo(7 * s, -18 * s);
  c.closePath(); c.fillStyle = lg; c.fill();
  c.restore();
  // body
  const blink = inv > 0 && Math.sin(t * 30) < -0.2;
  c.save();
  c.globalAlpha = blink ? 0.35 : 1;
  c.translate(x, y); c.rotate(tilt);
  c.shadowColor = 'rgba(79,227,255,.95)'; c.shadowBlur = 16 * s;
  // fins
  c.fillStyle = '#0a3a5a'; c.strokeStyle = 'rgba(140,235,255,.85)'; c.lineWidth = Math.max(1.2, 1.7 * s);
  c.beginPath(); c.moveTo(-11 * s, 8 * s); c.lineTo(-24 * s, 22 * s); c.lineTo(-9 * s, 20 * s); c.closePath(); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(11 * s, 8 * s); c.lineTo(24 * s, 22 * s); c.lineTo(9 * s, 20 * s); c.closePath(); c.fill(); c.stroke();
  // hull
  const hg = c.createLinearGradient(-16 * s, 0, 16 * s, 0);
  hg.addColorStop(0, '#062338'); hg.addColorStop(0.45, '#0f4c74'); hg.addColorStop(0.6, '#1a7aa8'); hg.addColorStop(1, '#082c46');
  c.beginPath(); c.ellipse(0, 0, 15 * s, 25 * s, 0, 0, TAU);
  c.fillStyle = hg; c.fill(); c.strokeStyle = '#9af2ff'; c.lineWidth = Math.max(1.5, 2.2 * s); c.stroke();
  c.shadowBlur = 0;
  // cockpit
  c.beginPath(); c.arc(0, -7 * s, 8 * s, 0, TAU);
  c.fillStyle = '#04192b'; c.fill(); c.strokeStyle = 'rgba(160,240,255,.9)'; c.lineWidth = Math.max(1.2, 1.6 * s); c.stroke();
  c.beginPath(); c.arc(-2.4 * s, -9.4 * s, 2.4 * s, 0, TAU); c.fillStyle = 'rgba(200,246,255,.75)'; c.fill();
  // tail light
  c.fillStyle = 'rgba(120,232,255,' + (0.55 + 0.35 * Math.sin(t * 5)).toFixed(2) + ')';
  c.beginPath(); c.arc(0, 22 * s, 2.6 * s, 0, TAU); c.fill();
  // nose lamp
  const lampOn = flick > 0.8 ? 1 : 0.55;
  c.fillStyle = 'rgba(230,252,255,' + lampOn + ')';
  c.beginPath(); c.arc(0, -25 * s, 3.2 * s, 0, TAU); c.fill();
  c.restore();
}

function drawWorld(sc, t) {
  const c = ctx, s = view.scale, sub = sc.sub;
  const SX = (wx) => (wx - view.camX) * s;
  const SY = (wy) => (view.camY + view.vh - wy) * s;
  drawWalls(SX, SY);
  // lanterns first so their glow sits under objects
  for (const o of sc.objects) if (o.type === 'lamp') drawLamp(c, o, SX(o.x), SY(o.y), s, t);
  for (const o of sc.objects) {
    if (o.type === 'lamp') continue;
    if (o.type === 'exit') { drawExit(c, o, SX(o.x), SY(o.y), s, t, sub); continue; }
    if (o.dead) continue;
    const vis = clamp(Math.max(o.lit, o.hl || 0), 0, 1);
    if (vis <= 0.02) continue;
    const x = SX(o.x), y = SY(o.y);
    if (x < -300 * s || x > view.cw + 300 * s || y < -300 * s || y > view.ch + 300 * s) continue;
    if (o.type === 'rock') drawRock(c, o, x, y, s, vis);
    else if (o.type === 'mine') drawMine(c, o, x, y, s, vis, t);
    else if (o.type === 'bat') drawBat(c, o, x, y, s, vis, t);
  }
  // effects
  for (const e of sc.effects) {
    const a = clamp(e.life / e.max, 0, 1);
    c.fillStyle = 'rgba(170,242,255,' + (a * 0.85).toFixed(3) + ')';
    c.beginPath(); c.arc(SX(e.x), SY(e.y), e.size * s * (0.5 + a), 0, TAU); c.fill();
  }
  // sonar rings
  for (const ring of sc.rings) {
    const a = clamp(1 - ring.r / ring.max, 0, 1);
    if (a <= 0) continue;
    const rx = SX(ring.x), ry = SY(ring.y);
    c.save();
    c.shadowColor = 'rgba(79,227,255,.9)'; c.shadowBlur = 18 * s;
    c.strokeStyle = 'rgba(130,236,255,' + (a * 0.9).toFixed(3) + ')';
    c.lineWidth = Math.max(1.6, 2.6 * s);
    c.beginPath(); c.arc(rx, ry, ring.r * s, 0, TAU); c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(130,236,255,' + (a * 0.3).toFixed(3) + ')';
    c.lineWidth = Math.max(1, 1.4 * s);
    c.beginPath(); c.arc(rx, ry, ring.r * s * 0.8, 0, TAU); c.stroke();
    c.restore();
  }
  drawSub(c, SX(sub.x), SY(sub.y), sub.vx, sub.light, sub.inv, t, s);
}

function drawVignette() {
  const c = ctx, cw = view.cw, ch = view.ch;
  const g = c.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.32, cw / 2, ch / 2, Math.max(cw, ch) * 0.78);
  g.addColorStop(0, 'rgba(0,4,10,0)'); g.addColorStop(1, 'rgba(0,4,10,.62)');
  c.fillStyle = g; c.fillRect(0, 0, cw, ch);
}

function drawScene(t) {
  const c = ctx, v = view;
  c.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  const sc = run || attract;
  updateCameraFor(sc);
  drawBackdrop(t);
  c.save();
  if (sc.shake > 0) c.translate((Math.random() * 2 - 1) * sc.shake * 18, (Math.random() * 2 - 1) * sc.shake * 18);
  drawWorld(sc, t);
  c.restore();
  drawVignette();
}

// ---------------------------------------------------------------- cover art (630 x 500), drawn in code
function drawCover(canvas) {
  const cw = 630, ch = 500;
  canvas.width = cw; canvas.height = ch;
  const c = canvas.getContext('2d');
  const SX = (wx) => wx, SY = (wy) => wy;
  // backdrop
  const g = c.createLinearGradient(0, 0, 0, ch);
  g.addColorStop(0, '#031a2f'); g.addColorStop(0.5, '#041c33'); g.addColorStop(1, '#010913');
  c.fillStyle = g; c.fillRect(0, 0, cw, ch);
  const rg = c.createRadialGradient(315, 330, 10, 315, 330, 380);
  rg.addColorStop(0, 'rgba(26,110,156,.5)'); rg.addColorStop(0.55, 'rgba(8,44,72,.2)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = rg; c.fillRect(0, 0, cw, ch);
  for (let i = 0; i < 90; i++) {
    const x = (i * 197.3) % cw, y = (i * 131.7) % ch, r = 0.6 + (i % 5) * 0.42;
    c.fillStyle = 'rgba(140,230,255,' + (0.05 + (i % 4) * 0.045) + ')';
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  }
  // side walls
  c.save();
  c.strokeStyle = 'rgba(79,227,255,.25)'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(12, 0); c.lineTo(12, ch); c.moveTo(cw - 12, 0); c.lineTo(cw - 12, ch); c.stroke();
  c.restore();

  // sonar rings from the sub
  const px = 315, py = 392;
  [250, 178, 104].forEach((r, i) => {
    const a = 0.62 - i * 0.16;
    c.save();
    c.shadowColor = 'rgba(79,227,255,.9)'; c.shadowBlur = 14;
    c.strokeStyle = 'rgba(130,236,255,' + a + ')'; c.lineWidth = 2.4 - i * 0.4;
    c.beginPath(); c.arc(px, py, r, 0, TAU); c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = 'rgba(130,236,255,' + (a * 0.35) + ')'; c.lineWidth = 1.2;
    c.beginPath(); c.arc(px, py, r * 0.82, 0, TAU); c.stroke();
    c.restore();
  });

  // rocks
  const rock1 = makeRock(92, 318, 76, 11), rock2 = makeRock(566, 318, 72, 23), rock3 = makeRock(566, 462, 34, 31);
  rock1.lit = 1; rock2.lit = 1; rock3.lit = 0.9;
  drawRock(c, rock1, 92, 318, 1, 1);
  drawRock(c, rock2, 566, 318, 1, 1);
  drawRock(c, rock3, 566, 462, 1, 0.9);
  // mines
  const m1 = makeMine(468, 372, 0, 0, 0, 3), m2 = makeMine(182, 214, 0, 0, 0, 7);
  m1.rot = 0.35; m2.rot = 0.7; m1.lit = 1; m2.lit = 1;
  drawMine(c, m1, 468, 372, 1.0, 1, 0.4);
  drawMine(c, m2, 182, 214, 0.9, 1, 0.9);
  // cells
  const b1 = { type: 'bat', r: 15, timed: 0, discovered: false, dead: false }, b2 = { type: 'bat', r: 15, timed: 0, discovered: false, dead: false };
  const b3 = { type: 'bat', r: 15, timed: 4, discovered: true, life: 3.1, dead: false };
  drawBat(c, b1, 398, 316, 1.05, 1, 0.2);
  drawBat(c, b2, 244, 322, 0.95, 1, 0.5);
  drawBat(c, b3, 452, 190, 0.9, 1, 0.4);
  // hatch
  const exit = { type: 'exit', x: 528, y: 200, r: 40, lit: 1, hl: 1 };
  drawExit(c, exit, 528, 200, 0.82, 0.6, { x: 315, y: 392 });
  // sub
  drawSub(c, px, py, -70, 100, 0, 0.3, 1.3);

  // title block
  const tg = c.createLinearGradient(0, 0, 0, 210);
  tg.addColorStop(0, 'rgba(2,10,22,.92)'); tg.addColorStop(0.7, 'rgba(2,10,22,.6)'); tg.addColorStop(1, 'rgba(2,10,22,0)');
  c.fillStyle = tg; c.fillRect(0, 0, cw, 210);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.save();
  c.font = '700 12px "Trebuchet MS","Segoe UI",sans-serif';
  if ('letterSpacing' in c) c.letterSpacing = '5px';
  c.fillStyle = '#8fd6ea';
  c.fillText('A DEEP-SEA ARCADE DIVE', 318, 34);
  c.restore();
  c.save();
  c.font = '900 62px "Arial Black","Trebuchet MS",sans-serif';
  if ('letterSpacing' in c) c.letterSpacing = '3px';
  c.shadowColor = 'rgba(79,227,255,.75)'; c.shadowBlur = 26;
  c.fillStyle = '#eafcff';
  c.fillText('SONAR SWEEP', 318, 88);
  c.shadowBlur = 0;
  c.restore();
  c.save();
  c.font = '600 13px "Trebuchet MS","Segoe UI",sans-serif';
  if ('letterSpacing' in c) c.letterSpacing = '3px';
  c.fillStyle = '#a9dcec';
  c.fillText('BLACK WATER  ·  ONE PING  ·  FIND THE HATCH', 318, 136);
  c.restore();
  c.save();
  c.font = '700 11px "Trebuchet MS","Segoe UI",sans-serif';
  if ('letterSpacing' in c) c.letterSpacing = '4px';
  c.fillStyle = 'rgba(143,214,234,.85)';
  c.fillText(LEVEL_COUNT + ' DIVES  ·  ENDLESS MODE', 315, 478);
  c.restore();
  // frame
  c.strokeStyle = 'rgba(79,227,255,.35)'; c.lineWidth = 2;
  rr(c, 6, 6, cw - 12, ch - 12, 14); c.stroke();
  // vignette
  const vg = c.createRadialGradient(cw / 2, ch / 2, 170, cw / 2, ch / 2, 420);
  vg.addColorStop(0, 'rgba(0,4,10,0)'); vg.addColorStop(1, 'rgba(0,4,10,.55)');
  c.fillStyle = vg; c.fillRect(0, 0, cw, ch);
}

// ---------------------------------------------------------------- main loop
let lastTs = 0;

function tick(dt, t) {
  input.pingCooldown = Math.max(0, input.pingCooldown - dt);
  if (screen === 'play' && run && !run.over) {
    updateRun(dt);
    if (hintTimer > 0) {
      hintTimer -= dt;
      if (hintTimer <= 0) hintEl.classList.add('fade');
    }
    updateHud();
  } else if (!run) {
    updateAttract(dt);
  }
  drawScene(t);
}

function frame(ts) {
  const now = ts / 1000;
  const dt = lastTs ? Math.min(0.06, Math.max(0, now - lastTs)) : 0;
  lastTs = now;
  tick(dt, now);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- test / debug API
function plainObj(o) {
  return {
    type: o.type, x: o.x, y: o.y, r: o.r, lit: o.lit, hl: o.hl || 0, dead: !!o.dead,
    amp: o.amp || 0, per: o.w ? TAU / o.w : 0, ph: o.ph || 0, timed: o.timed || 0, life: o.life || 0
  };
}
window.SonarSweep = {
  version: '1.2.0',
  state() {
    const sc = run || attract;
    const isRun = !!run;
    return {
      screen, mode: isRun ? run.mode : 'attract', level: isRun ? run.level : 0,
      time: isRun ? run.time : sc.time, par: isRun ? run.par : 0,
      sub: { x: sc.sub.x, y: sc.sub.y, vx: sc.sub.vx, light: sc.sub.light, hull: sc.sub.hull, inv: sc.sub.inv },
      pings: isRun ? run.pings : 0,
      rings: sc.rings.map(r => ({ x: r.x, y: r.y, r: r.r, max: r.max })),
      objects: sc.objects.map(plainObj),
      bats: { got: isRun ? run.batsGot : 0, total: isRun ? run.batsTotal : 0 },
      hits: isRun ? run.hits : 0,
      reason: isRun ? run.reason : '',
      score: isRun && run.mode === 'endless' ? scoreOf(run) : 0,
      result: isRun && run.result ? { under: run.result.under, allBat: run.result.allBat, noHit: run.result.noHit, earned: run.stars } : null,
      save: JSON.parse(JSON.stringify(save)),
      view: { vw: view.vw, vh: view.vh, scale: view.scale, camX: view.camX, camY: view.camY, cw: view.cw, ch: view.ch },
      touch: touchMode
    };
  },
  startLevel(n) { startLevel(n); },
  startEndless() { startEndless(true); },
  levelCount: LEVEL_COUNT,
  levels() {
    const out = [];
    for (let i = 0; i < LEVEL_COUNT; i++) {
      const d = LEVELS[i];
      out.push({
        n: i + 1, name: d.name, len: d.len, par: d.par, speed: d.speed || 150, drain: d.drain,
        exitX: d.exitX || 500, exitY: d.len - 100, hint: d.hint,
        objects: buildObjects(d, d.len).map(plainObj),
        rocks: (d.rocks || []).concat((d.gates || []).map(([y, cx, gap, R]) => { R = R || 240; return [cx - gap / 2 - R, y, R]; }), (d.gates || []).map(([y, cx, gap, R]) => { R = R || 240; return [cx + gap / 2 + R, y, R]; }))
      });
    }
    return out;
  },
  drawCover(canvas) { drawCover(canvas); },
  storageKey: SAVE_KEY
};

// ---------------------------------------------------------------- boot
resize();
updateMuteButton();
showTitle();
requestAnimationFrame(frame);

})();
