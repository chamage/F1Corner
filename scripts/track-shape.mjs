// Turns car positions of a few qualifying laps into the shape of a circuit, for js/track-view.js.
// Positions are in tenths of a metre, about four a second, with the height as z (not from sea level: only differences mean something).

const STEP = 8; // metres between points
const lerp = (a, b, f) => a + (b - a) * f;

/** Smooth curve through one lap's readings: points about 2 m apart, each with its time. */
function curveOf(lap, readings) {
  const start = new Date(lap.date_start).getTime();
  let rows = readings
    .map(r => ({ t: (new Date(r.date).getTime() - start) / 1000, x: r.x / 10, y: r.y / 10, z: r.z / 10 }))
    .filter(r => Number.isFinite(r.t + r.x + r.y + r.z) && (r.x || r.y))
    .sort((a, b) => a.t - b.t);
  rows = rows.filter((r, i) => !i || (r.t - rows[i - 1].t > 0.02 && Math.hypot(r.x - rows[i - 1].x, r.y - rows[i - 1].y) > 0.5));
  if (rows.length < 100 || rows[0].t > 0.5 || rows.at(-1).t < lap.lap_duration - 0.5) return null;
  if (rows.some((r, i) => i && r.t - rows[i - 1].t > 2.5)) return null; // a hole in the data

  const out = [];
  for (let i = 0; i < rows.length - 1; i++) {
    const p = [rows[Math.max(0, i - 1)], rows[i], rows[i + 1], rows[Math.min(rows.length - 1, i + 2)]];
    const n = Math.max(1, Math.round(Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y) / 2));
    const h = p[2].t - p[1].t;
    for (let k = 0; k < n; k++) {
      const f = k / n, f2 = f * f, f3 = f2 * f, point = { t: lerp(p[1].t, p[2].t, f) };
      for (const c of ['x', 'y', 'z']) {
        const m1 = ((p[2][c] - p[0][c]) / (p[2].t - p[0].t)) * h, m2 = ((p[3][c] - p[1][c]) / (p[3].t - p[1].t)) * h;
        point[c] = (2 * f3 - 3 * f2 + 1) * p[1][c] + (f3 - 2 * f2 + f) * m1 + (3 * f2 - 2 * f3) * p[2][c] + (f3 - f2) * m2;
      }
      out.push(point);
    }
  }
  return out;
}

/** Speed readings of a lap, or null when the feed dropped out or got stuck on the way */
export function speedsOf(lap, carData) {
  const start = new Date(lap.date_start).getTime();
  const car = (carData || []).map(r => ({ t: (new Date(r.date).getTime() - start) / 1000, v: r.speed, g: r.n_gear })).filter(r => r.v > 0).sort((a, b) => a.t - b.t);
  if (car.length < 100 || car[0].t > 1 || car.at(-1).t < lap.lap_duration - 1) return null;
  let changed = car[0].t;
  for (let i = 1; i < car.length; i++) {
    if (car[i].t - car[i - 1].t > 1.5) return null;
    if (car[i].v !== car[i - 1].v) changed = car[i].t;
    else if (car[i].t - changed > 4) return null;
  }
  return car;
}

/** Points evenly spaced over exactly one lap, from line to line */
function evenly(curve, duration) {
  const lap = curve.filter(p => p.t >= 0 && p.t <= duration);
  const d = [0];
  for (let i = 1; i < lap.length; i++) d.push(d[i - 1] + Math.hypot(lap[i].x - lap[i - 1].x, lap[i].y - lap[i - 1].y));
  const length = d.at(-1) + Math.hypot(lap[0].x - lap.at(-1).x, lap[0].y - lap.at(-1).y);
  const n = Math.round(length / STEP), out = [];
  for (let i = 0, j = 0; i < n; i++) {
    const at = (i / n) * length;
    while (j < d.length - 2 && d[j + 1] < at) j++;
    const f = Math.min(1, (at - d[j]) / (d[j + 1] - d[j] || 1));
    out.push(Object.fromEntries(['t', 'x', 'y', 'z'].map(c => [c, lerp(lap[j][c], lap[j + 1][c], f)])));
  }
  return out;
}

/** Bell-shaped average along a closed lap */
function smooth(values, metres) {
  const s = metres / STEP, r = Math.ceil(s * 3), n = values.length;
  const w = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-(((i - r) / s) ** 2) / 2)), sum = w.reduce((a, b) => a + b);
  return values.map((_, i) => w.reduce((acc, k, q) => acc + k * values[(i + q - r + n) % n], 0) / sum);
}

/**
 * Where the track crosses itself (Suzuka) the readings mix up the heights of the two roads.
 * Draw a straight line across the crossing on both of them instead.
 */
function levelCrossings(x, y, z) {
  const n = z.length, out = [...z], reach = Math.round(64 / STEP);
  for (let i = 0; i < n; i++) {
    let crossing = false;
    for (let j = 0; j < n && !crossing; j++) {
      const apart = Math.min((i - j + n) % n, (j - i + n) % n);
      if (apart * STEP < 200 || Math.hypot(x[i] - x[j], y[i] - y[j]) > STEP) continue;
      const d = q => [x[(q + 1) % n] - x[(q - 1 + n) % n], y[(q + 1) % n] - y[(q - 1 + n) % n]];
      const [a, b] = [d(i), d(j)];
      crossing = Math.abs(a[0] * b[1] - a[1] * b[0]) / (Math.hypot(...a) * Math.hypot(...b)) > 0.35; // not just side by side
    }
    if (!crossing) continue;
    const from = z[(i - reach + n) % n], to = z[(i + reach) % n];
    for (let q = -reach + 1; q < reach; q++) out[(i + q + n) % n] = lerp(from, to, (q + reach) / (2 * reach));
  }
  return out;
}

/**
 * @param laps     [{ lap, location }] fastest first, each from another driver
 * @param car      speedsOf() the first lap
 * @param corners  [{ number, letter, trackPosition: { x, y } }], may be empty
 * @returns null when the positions are not good enough
 */
export function buildTrack(laps, car, corners) {
  const first = laps[0]?.lap;
  const curves = laps.map(l => curveOf(l.lap, l.location));
  if (!curves[0] || !car) return null;
  const base = evenly(curves[0], first.lap_duration), n = base.length;

  // Everyone drives a slightly different line: the average is close to the middle of the road
  const sums = base.map(p => ({ x: p.x, y: p.y, z: p.z, n: 1 }));
  for (const curve of curves.slice(1).filter(Boolean)) {
    const found = [];
    let at = 0;
    for (let i = 0; i < n; i++) {
      let best = Infinity, where = at;
      for (let j = Math.max(0, at - 5); j < Math.min(curve.length, at + (i ? 40 : 200)); j++) {
        const d = (curve[j].x - base[i].x) ** 2 + (curve[j].y - base[i].y) ** 2;
        if (d < best) { best = d; where = j; }
      }
      at = where;
      found.push([curve[at], Math.sqrt(best)]);
    }
    if (Math.max(...found.map(f => f[1])) > 25) continue; // ran wide or lost the way
    found.forEach(([p], i) => { sums[i].x += p.x; sums[i].y += p.y; sums[i].z += p.z; sums[i].n++; });
  }
  const mean = c => sums.map(s => s[c] / s.n);
  const x = smooth(mean('x'), 7), y = smooth(mean('y'), 7), z = smooth(levelCrossings(x, y, mean('z')), 16);
  const gap = i => Math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]);
  const length = x.reduce((sum, _, i) => sum + gap(i), 0);
  if (Math.max(...x.map((_, i) => gap(i))) > STEP * 2.5) return null; // the ends don't meet

  let q = 0;
  const speed = [], gear = [];
  for (const { t } of base) {
    while (q < car.length - 2 && car[q + 1].t < t) q++;
    const f = Math.max(0, Math.min(1, (t - car[q].t) / (car[q + 1].t - car[q].t || 1)));
    speed.push(Math.round(lerp(car[q].v, car[q + 1].v, f)));
    gear.push(car[f < 0.5 ? q : q + 1].g);
  }

  const mid = list => (Math.min(...list) + Math.max(...list)) / 2;
  const cx = mid(x), cy = mid(y), low = Math.min(...z);
  const nearest = p => x.reduce((best, _, i) => (Math.hypot(x[i] - p.x / 10, y[i] - p.y / 10) < Math.hypot(x[best] - p.x / 10, y[best] - p.y / 10) ? i : best), 0);
  return {
    length: Math.round(length),
    // tenths of a metre from the middle of the circuit and from its lowest point
    x: x.map(v => Math.round((v - cx) * 10)),
    y: y.map(v => Math.round((v - cy) * 10)),
    z: z.map(v => Math.round((v - low) * 10)),
    t: base.map(p => Math.round(p.t * 100) / 100),
    speed, gear,
    corners: (corners || []).filter(c => c.trackPosition).map(c => [`${c.number}${c.letter || ''}`, nearest(c.trackPosition)])
  };
}
