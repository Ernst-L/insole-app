// FS-INS-16Z insole app: the maths, with no page, storage or Bluetooth code.
// index.html loads this as a plain script (global InsoleCore); Node loads it for the tests
// in test/core.test.js (module.exports). Keep it free of DOM and browser APIs.
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.InsoleCore = core;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

// ---------------------------------------------------------------- constants
// BLE service of firmware/insole_ble/insole_ble.ino
const UUID = {
  svc:  '45dc0001-3539-4d04-9686-9aab93f1d710',
  data: '45dc0002-3539-4d04-9686-9aab93f1d710',
  ctrl: '45dc0003-3539-4d04-9686-9aab93f1d710',
  info: '45dc0004-3539-4d04-9686-9aab93f1d710',
};
const ZONES = [0, 1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 15, 16, 17, 18];   // P lines, zone index order
const ZI = Object.fromEntries(ZONES.map((p, i) => [p, i]));
// Insole map, toe to heel, left to right, seen from above with the toes up.
const GRID = [[10, 11], [0, 8, 12], [1, 4, 13], [2, 5, 18], [3, 7, 17], [16, 15]];
const ROW_Y = [0.10, 0.25, 0.40, 0.56, 0.72, 0.88];
// Mux channel -> P line, as wired on rev B (channels 8-15 reversed). The board also sends this in INFO.
const DEFAULT_CH2P = [0, 1, 2, 3, 4, 5, 7, 8, 18, 17, 16, 15, 13, 12, 11, 10];
// Regions by zone y (0 = toe, 1 = heel): toes = row 1, forefoot = rows 2-3, midfoot = row 4, heel = rows 5-6.
const REGIONS = [['Toes', 0.18], ['Forefoot', 0.48], ['Midfoot', 0.64], ['Heel', Infinity]];
const VS = 3300;              // mV at the top of the FSR divider (3V3_SENS)
const NOISE_MV = 25;          // margin above each zone's zero before it counts as load
const MIN_TOTAL = 0.03;       // summed raw load below this = "no load"
const ASPECT = 1.9;           // foot box height / width
const SIGMA = 0.12;           // heat blob radius, box-width units
const GW = 44, GH = 84;       // heat grid
const HDR = 14, FRAME = 24;   // packet header and frame sizes (bytes)
const ZERO_LOADED_MV = 300;   // a zone this high while zeroing is probably loaded (bring-up press threshold)
const ZERO_MOVING_MV = 80;    // a zone that changed this much while zeroing was moving

// Right foot seen from above, toes up (big toe on the left). x across, y from toe (0) to heel (1).
const RIGHT_FOOT = [
  [0.50, 1.00], [0.32, 0.98], [0.24, 0.92], [0.21, 0.84], [0.22, 0.74], [0.26, 0.64], [0.27, 0.55],
  [0.22, 0.45], [0.15, 0.36], [0.12, 0.27], [0.13, 0.16], [0.17, 0.07], [0.25, 0.02], [0.34, 0.03],
  [0.40, 0.08], [0.46, 0.07], [0.53, 0.08], [0.60, 0.11], [0.67, 0.14], [0.74, 0.19], [0.80, 0.25],
  [0.84, 0.33], [0.84, 0.42], [0.81, 0.54], [0.79, 0.66], [0.78, 0.76], [0.76, 0.86], [0.70, 0.94],
  [0.60, 0.99],
];

// ---------------------------------------------------------------- geometry
// Closed Catmull-Rom spline through pts, seg points per segment.
function catmull(pts, seg = 10) {
  const out = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  return out;
}

// Leftmost and rightmost x of the outline at height y.
function extentsAt(poly, y) {
  let lo = 1, hi = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    if ((y1 <= y) !== (y2 <= y)) {
      const x = x1 + (y - y1) / (y2 - y1) * (x2 - x1);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
  }
  return hi > lo ? [lo, hi] : [0.3, 0.7];
}

function defaultPositions(poly, mirror) {
  const pos = {};
  GRID.forEach((row, r) => {
    const ids = mirror ? [...row].reverse() : row;
    const f = ids.length === 2 ? [0.3, 0.7] : [0.2, 0.5, 0.8];
    const [lo, hi] = extentsAt(poly, ROW_Y[r]);
    ids.forEach((p, i) => { pos[p] = [lo + (hi - lo) * f[i], ROW_Y[r]]; });
  });
  return pos;
}

// Outline and zone layout for one foot. custom: {P: [x, y]} from dragging, or null for the default grid.
// medial[z]: 1 = inside of the foot, 0 = outside, 0.5 = on the centre line. region[z]: index into REGIONS.
function layout(side, mirror, custom) {
  const base = side === 'R' ? RIGHT_FOOT : RIGHT_FOOT.map(([x, y]) => [1 - x, y]);
  const poly = catmull(base);
  const posMap = custom || defaultPositions(poly, mirror);
  const pos = ZONES.map(p => posMap[p] || [0.5, 0.5]);
  const medialDir = side === 'R' ? -1 : 1;           // medial side is toward smaller x on a right foot
  const medial = pos.map(([x, y]) => {
    const [lo, hi] = extentsAt(poly, y);
    const d = (x - (lo + hi) / 2) / ((hi - lo) / 2) * medialDir;
    return d > 0.15 ? 1 : d < -0.15 ? 0 : 0.5;
  });
  const region = pos.map(([, y]) => REGIONS.findIndex(([, max]) => y < max));
  return { poly, posMap, pos, medial, region };
}

// Gaussian weight of each zone at each heat-grid cell: kernel[(j * GW + i) * 16 + z].
function heatKernel(pos) {
  const k = new Float32Array(GW * GH * 16);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    const x = (i + 0.5) / GW, y = (j + 0.5) / GH;
    for (let z = 0; z < 16; z++) {
      const dx = x - pos[z][0], dy = (y - pos[z][1]) * ASPECT;
      k[(j * GW + i) * 16 + z] = Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
    }
  }
  return k;
}

// ---------------------------------------------------------------- load
// FSR divider: V = VS * R3 / (R3 + Rfsr), so g = V / (VS - V) = R3 / Rfsr, a relative conductance
// that rises roughly in proportion to force. Clamped 50 mV below VS.
const g = v => { v = Math.min(Math.max(v, 0), VS - 50); return v / (VS - v); };

// Raw load of one zone: conductance above its zero (plus the noise margin), never negative.
const zoneLoad = (mv, zeroMv) => Math.max(0, g(mv) - g(zeroMv + NOISE_MV));

// Zone gains from calibration points [{ p, kg, l }]: l = c_z * F^n, one c per zone and one n for all,
// fitted in log-log space (shared slope, per-zone intercept). With one weight n = 1. n is kept in 0.5..2.
// Returns null without usable points.
function fitCal(points) {
  const pts = points || [];
  const byZ = ZONES.map(() => []);
  pts.forEach(q => { const z = ZI[q.p]; if (z !== undefined && q.l > 0 && q.kg > 0) byZ[z].push([Math.log(q.kg), Math.log(q.l)]); });
  let sxy = 0, sxx = 0;
  byZ.forEach(a => {
    if (a.length < 2) return;
    const mx = a.reduce((s, v) => s + v[0], 0) / a.length, my = a.reduce((s, v) => s + v[1], 0) / a.length;
    a.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) * (x - mx); });
  });
  const multi = sxx > 1e-4;
  const n = multi ? Math.min(2, Math.max(0.5, sxy / sxx)) : 1;
  const c = byZ.map(a => a.length ? Math.exp(a.reduce((s, [x, y]) => s + y - n * x, 0) / a.length) : 0);
  const have = c.filter(v => v > 0);
  if (!have.length) return null;
  const cMean = Math.exp(have.reduce((s, v) => s + Math.log(v), 0) / have.length);
  return { n, c, cMean, nz: have.length, multi, weights: [...new Set(pts.map(q => q.kg))].sort((a, b) => a - b) };
}

// Raw load -> matched force ("kg on the puck"). Zones without a gain use the mean gain.
function toForce(z, r, cf) {
  if (!cf || r <= 0) return r;
  return Math.pow(r / (cf.c[z] || cf.cMean), 1 / cf.n);
}

// One frame (16 mV values in zone order) -> numbers.
// k: { tare: [16 mV] | null, cf: fitCal() result | null, pos, medial, region (from layout), bwScale | null }
// raw: load per zone without gains; loads: gain-matched (= raw without gains); reg: % per REGIONS entry;
// medial: % on the inside of the foot; cx, cy: centre of pressure in the foot box; kg: total if bwScale.
function metrics(mv, k) {
  const raw = new Float32Array(16), loads = new Float32Array(16);
  let rawTotal = 0, total = 0, cx = 0, cy = 0, med = 0;
  const reg = [0, 0, 0, 0];
  for (let z = 0; z < 16; z++) {
    const r = zoneLoad(mv[z], k.tare ? k.tare[z] : 0);
    const l = toForce(z, r, k.cf);
    raw[z] = r; rawTotal += r;
    loads[z] = l; total += l;
    cx += l * k.pos[z][0]; cy += l * k.pos[z][1];
    med += l * k.medial[z];
    reg[k.region[z]] += l;
  }
  if (rawTotal < MIN_TOTAL || total <= 0) return { raw, rawTotal, loads, total, loaded: false, kg: null };
  return { raw, rawTotal, loads, total, loaded: true, cx: cx / total, cy: cy / total,
    reg: reg.map(r => r / total * 100), medial: med / total * 100,
    kg: k.bwScale != null ? total * k.bwScale : null };
}

// Zeroing: per-zone sum/min/max over n frames -> the zero and the zones that look loaded or moving (P lines).
function zeroCheck(sum, min, max, n) {
  const mean = Array.from(sum, s => Math.round(s / n));
  return {
    mean,
    loaded: ZONES.filter((p, z) => mean[z] > ZERO_LOADED_MV),
    moving: ZONES.filter((p, z) => max[z] - min[z] > ZERO_MOVING_MV),
  };
}

// ---------------------------------------------------------------- packets
// Channel -> zone index table from the board's ch2p (P line per mux channel), or null if it isn't valid.
function chToZone(ch2p) {
  if (!Array.isArray(ch2p) || ch2p.length !== 16 || !ch2p.every(p => p in ZI)) return null;
  if (new Set(ch2p).size !== 16) return null;
  return ch2p.map(p => ZI[p]);
}

// DATA packet (see the firmware header) -> { n, first, t0, per, vb, truncated, frames: [Uint16Array(16) in zone order] }.
// null if it isn't a version 1 packet. A packet cut short by the MTU keeps the frames that fit.
function parsePacket(dv, chToZ) {
  if (dv.byteLength < HDR || dv.getUint8(0) !== 1) return null;
  const n = dv.getUint8(1), first = dv.getUint32(2, true), t0 = dv.getUint32(6, true);
  const per = dv.getUint16(10, true), vb = dv.getUint16(12, true);
  const fit = Math.floor((dv.byteLength - HDR) / FRAME);
  const frames = [];
  for (let k = 0; k < Math.min(n, fit); k++) {
    const mv = new Uint16Array(16);
    for (let c = 0, b = HDR + FRAME * k; c < 16; c += 2, b += 3) {
      const b0 = dv.getUint8(b), b1 = dv.getUint8(b + 1), b2 = dv.getUint8(b + 2);
      mv[chToZ[c]] = b0 | ((b1 & 0x0f) << 8);
      mv[chToZ[c + 1]] = (b1 >> 4) | (b2 << 4);
    }
    frames.push(mv);
  }
  return { n, first, t0, per, vb, truncated: fit < n, frames };
}

// The reverse, as the firmware builds it: frames are 16 values in MUX CHANNEL order. Used by the demo and tests.
function encodePacket(first, tUs, perUs, vbMv, frames) {
  const dv = new DataView(new ArrayBuffer(HDR + FRAME * frames.length));
  dv.setUint8(0, 1); dv.setUint8(1, frames.length);
  dv.setUint32(2, first >>> 0, true); dv.setUint32(6, tUs >>> 0, true);
  dv.setUint16(10, perUs, true); dv.setUint16(12, vbMv, true);
  frames.forEach((v, k) => {
    for (let c = 0, b = HDR + FRAME * k; c < 16; c += 2, b += 3) {
      const a = v[c] & 0xfff, bb = v[c + 1] & 0xfff;
      dv.setUint8(b, a & 0xff); dv.setUint8(b + 1, (a >> 8) | ((bb & 0xf) << 4)); dv.setUint8(b + 2, bb >> 4);
    }
  });
  return dv;
}

// Follows one connection's packets: unwraps the board's 32-bit micros() into seconds and counts lost frames.
// update() returns the time in seconds of the packet's first frame. A frame index that goes backwards
// means the board restarted its counter (a reconnect), so the lost count starts again.
function makeTracker() {
  return {
    wraps: 0, lastT0: null, nextFrame: null, lost: 0,
    update(first, n, t0) {
      if (this.lastT0 !== null && t0 + 2 ** 31 < this.lastT0) this.wraps++;
      this.lastT0 = t0;
      if (this.nextFrame !== null) {
        if (first > this.nextFrame) this.lost += first - this.nextFrame;
        else if (first < this.nextFrame) this.lost = 0;
      }
      this.nextFrame = first + n;
      return (this.wraps * 2 ** 32 + t0) / 1e6;
    },
  };
}

// ---------------------------------------------------------------- battery
// 1S LiPo resting-voltage curve, 3.40 V (the firmware cutoff) = 0 %.
function battPct(mv) {
  const tbl = [[3400, 0], [3600, 8], [3700, 25], [3750, 40], [3800, 52], [3850, 63], [3900, 72], [4000, 85], [4100, 94], [4200, 100]];
  if (mv <= tbl[0][0]) return 0;           // at or below the cutoff (the old code went negative here)
  let pct = 100;
  for (let i = 1; i < tbl.length; i++) if (mv < tbl[i][0]) {
    const [a, pa] = tbl[i - 1], [b, pb] = tbl[i]; pct = pa + (pb - pa) * (mv - a) / (b - a); break;
  }
  return pct;
}

// ---------------------------------------------------------------- CSV
// meta: a recording's details, with meta.snap = the settings copied when it started
// (the metrics() context plus side, profile, points, bw). full: all columns, else raw mV only.
function csvHeader(meta, full, lost, missingChunks, chunkSize) {
  const k = meta.snap, cf = k.cf;
  const P = ZONES.map(p => 'P' + p);
  const f3 = v => v.toFixed(3);
  const head = [
    '# FS-INS-16Z insole recording',
    `# date,${meta.date}`,
    `# device,${meta.device}`,
    `# side,${k.side}`,
    `# settings_profile,${k.profile}`,
    `# status,${meta.done ? 'complete' : 'interrupted (the page closed while recording; saved up to the last chunk)'}`,
    `# export,${full ? 'full' : 'raw: mV only; derived values can be recomputed from the lines below'}`,
    '# derived columns use the zero, calibration and layout in effect when the recording started',
    `# rate_hz,${meta.rate}`,
    `# frames,${meta.frames}`,
    `# frames_lost,${lost}`,
  ];
  if (missingChunks) head.push(`# missing_chunks,${missingChunks} (about ${missingChunks * chunkSize} frames could not be read back)`);
  head.push(
    `# zero_mV,${(k.tare || ZONES.map(() => 0)).join(',')}`,
    `# zone,${P.join(',')}`,
    `# zone_x,${k.pos.map(p => f3(p[0])).join(',')}`,
    `# zone_y,${k.pos.map(p => f3(p[1])).join(',')}`,
    `# load = g(mV) - g(zero_mV + ${NOISE_MV}) with g(v) = v / (${VS} - v), clamped at 0. Relative, not gain-matched.`);
  const cal = !!cf, kgOn = k.bwScale != null;
  if (cal) head.push(
    `# cal_exponent_n,${cf.n.toFixed(4)}`,
    `# cal_c,${cf.c.map(v => v ? v.toExponential(5) : '').join(',')}`,
    `# cal_weights_kg,${cf.weights.join(' ')}`,
    '# force = (load / c)^(1/n) in kg on the calibration puck; zones without c use the mean c.',
    `# cal_points_json,${JSON.stringify(k.points)}`);
  if (kgOn) head.push(`# bw_kg,${k.bw.kg}`, `# bw_scale,${k.bwScale.toExponential(5)}`,
    '# total_kg = sum(force) * bw_scale (sum(load) * bw_scale without zone gains). Approximate.');
  if (full) head.push(
    '# cop and percentages use force when zone gains exist, else load.',
    '# cop_x/cop_y: 0..1 in the foot box (y = 0 at the toe). Empty when unloaded.');
  head.push('# vbat_mV: cell voltage the board sent with that frame (updated once a second). Empty = USB / no cell.');
  head.push(csvColumns(meta, full).join(','));
  return head.join('\n') + '\n';
}

function csvColumns(meta, full) {
  const k = meta.snap, P = ZONES.map(p => 'P' + p);
  if (!full) return ['t_s', 'frame', ...P.map(p => p + '_mV'), 'vbat_mV'];
  return ['t_s', 'frame', ...P.map(p => p + '_mV'), ...P.map(p => p + '_load'), 'total_load',
    ...(k.cf ? [...P.map(p => p + '_force'), 'total_force'] : []), ...(k.bwScale != null ? ['total_kg'] : []),
    'cop_x', 'cop_y', ...REGIONS.map(([n]) => n.toLowerCase() + '_pct'), 'inside_pct', 'vbat_mV'];
}

// Rows for one stored chunk { n, t, idx, vb, mv } -> { text, lost, prev }. prev: frame index of the
// row before (null at the start or after a missing chunk), so lost frames are counted across chunks.
function csvChunk(c, meta, full, prev) {
  const k = meta.snap, cal = !!k.cf, kgOn = k.bwScale != null, f3 = v => v.toFixed(3);
  let text = '', lost = 0;
  for (let i = 0; i < c.n; i++) {
    const idx = c.idx[i], mv = c.mv.subarray(i * 16, i * 16 + 16);
    if (prev !== null && idx > prev + 1) lost += idx - prev - 1;
    prev = idx;
    const vb = c.vb[i] ? c.vb[i] : '';
    if (!full) { text += `${c.t[i].toFixed(4)},${idx},${mv.join(',')},${vb}\n`; continue; }
    const m = metrics(mv, k);
    const tail = m.loaded
      ? [f3(m.cx), f3(m.cy), ...m.reg.map(v => v.toFixed(1)), m.medial.toFixed(1)]
      : ['', '', '', '', '', '', ''];
    const calCols = cal ? [...Array.from(m.loads, f3), f3(m.total)] : [];
    const kgCols = kgOn ? [m.kg === null ? '' : m.kg.toFixed(2)] : [];
    text += [c.t[i].toFixed(4), idx, ...mv, ...Array.from(m.raw, f3), f3(m.rawTotal),
      ...calCols, ...kgCols, ...tail, vb].join(',') + '\n';
  }
  return { text, lost, prev };
}

function csvName(meta, full) {
  const d = new Date(meta.date), pad = n => String(n).padStart(2, '0');
  return `insole_${meta.snap.side}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${full ? '' : '_raw'}.csv`;
}

return {
  UUID, ZONES, ZI, GRID, ROW_Y, DEFAULT_CH2P, REGIONS, VS, NOISE_MV, MIN_TOTAL, ASPECT, SIGMA, GW, GH,
  HDR, FRAME, ZERO_LOADED_MV, ZERO_MOVING_MV, RIGHT_FOOT,
  catmull, extentsAt, layout, heatKernel,
  g, zoneLoad, fitCal, toForce, metrics, zeroCheck,
  chToZone, parsePacket, encodePacket, makeTracker,
  battPct,
  csvHeader, csvColumns, csvChunk, csvName,
};
});
