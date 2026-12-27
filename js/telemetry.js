// =============================================
// PITCORNER — Telemetry
// Compares two laps: time gap, speed, throttle, brake and gear along the lap,
// plus a track map coloured by who was faster where. 2023+ only (OpenF1).
// Only the two chosen laps are downloaded, never a whole session.
// =============================================

import { getCarData, getCarLocation, isApiLocked } from './api.js';
import { formatLapTime, getTeamColor } from './utils.js';

const POINTS = 400;   // readings per lap after lining both cars up by distance
const GRID = Array.from({ length: POINTS });
const SECTIONS = 24;  // pieces of track on the map
const FULL_THROTTLE = 98;
const FROZEN = 3;    // seconds at exactly the same speed
const EVEN = 0.01;    // seconds; smaller differences than this are below what the data can show
const EVEN_COLOR = '#7d848e';

let loadId = 0;
let playFrame = 0;

const ms = (date) => Date.parse(String(date).replace(/(\.\d{3})\d+/, '$1'));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Laps that can be compared: finished, timed, and with a known start. */
export function usableLaps(laps, driverNumber) {
  return (laps || [])
    .filter(l => l.driver_number === driverNumber && l.lap_duration > 0 && l.date_start)
    .sort((a, b) => a.lap_number - b.lap_number);
}

function fastestOf(laps) {
  return laps.reduce((best, l) => (!best || l.lap_duration < best.lap_duration ? l : best), null);
}

/** Straight-line interpolation of ys over ascending xs. */
function interpolate(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  const last = xs.length - 1;
  if (x >= xs[last]) return ys[last];
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid; else hi = mid;
  }
  const span = xs[hi] - xs[lo] || 1;
  return ys[lo] + (ys[hi] - ys[lo]) * ((x - xs[lo]) / span);
}

function nearest(xs, ys, x) {
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid; else hi = mid;
  }
  return x - xs[lo] <= xs[hi] - x ? ys[lo] : ys[hi];
}

/** Turn raw car readings into values against distance. Null when too much is missing. */
export function buildTrace(lap, carData) {
  const start = ms(lap.date_start);
  const dur = lap.lap_duration;
  const rows = (carData || [])
    .map(r => ({ t: (ms(r.date) - start) / 1000, v: Number(r.speed), th: clamp(Number(r.throttle) || 0, 0, 100), br: Number(r.brake) > 0 ? 1 : 0, g: Number(r.n_gear) || 0 }))
    .filter(r => Number.isFinite(r.t) && Number.isFinite(r.v))
    .sort((a, b) => a.t - b.t)
    .filter((r, i, all) => i === 0 || r.t > all[i - 1].t);
  if (rows.length < 30) return null;
  if (rows[0].t > 3 || rows[rows.length - 1].t < dur - 3) return null;
  if (rows.some((r, i) => i > 0 && r.t - rows[i - 1].t > 4 && r.t > 0 && rows[i - 1].t < dur)) return null;
  // Now and then the feed freezes and repeats one speed for seconds, which would shift everything after it.
  // (Slower than 100 km/h a steady speed is real: the pit lane.)
  let since = 0;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].v !== rows[i - 1].v) since = i;
    else if (rows[i].v > 100 && rows[i].t - rows[since].t > FROZEN) return null;
  }

  const ts = rows.map(r => r.t), vs = rows.map(r => r.v);
  // Exactly from the start to the end of the lap
  const inner = rows.filter(r => r.t > 0 && r.t < dur);
  const edge = (t) => ({ t, v: interpolate(ts, vs, t), th: nearest(ts, rows.map(r => r.th), t), br: nearest(ts, rows.map(r => r.br), t), g: nearest(ts, rows.map(r => r.g), t) });
  const s = [edge(0), ...inner, edge(dur)];

  const dist = [0];
  for (let i = 1; i < s.length; i++) {
    dist.push(dist[i - 1] + ((s[i].v + s[i - 1].v) / 2 / 3.6) * (s[i].t - s[i - 1].t));
  }
  const total = dist[dist.length - 1];
  if (!(total > 1000)) return null;
  const frac = dist.map(d => d / total);
  const col = (k) => s.map(r => r[k]);
  const grid = Array.from({ length: POINTS }, (_, i) => i / (POINTS - 1));

  let full = 0, braking = 0;
  for (let i = 1; i < s.length; i++) {
    const dt = s[i].t - s[i - 1].t;
    if (s[i].th >= FULL_THROTTLE) full += dt;
    if (s[i].br) braking += dt;
  }
  return {
    total,
    time: grid.map(f => interpolate(frac, col('t'), f)),
    speed: grid.map(f => interpolate(frac, col('v'), f)),
    throttle: grid.map(f => interpolate(frac, col('th'), f)),
    brake: grid.map(f => nearest(frac, col('br'), f)),
    gear: grid.map(f => nearest(frac, col('g'), f)),
    topSpeed: Math.max(...col('v')),
    minSpeed: Math.min(...inner.map(r => r.v)),
    fullPct: (full / dur) * 100,
    brakePct: (braking / dur) * 100
  };
}

/**
 * Distance worked out from speed drifts by a few metres over a lap, which is a lot of time in a slow corner.
 * The official sector times are exact: both cars were at the same spot when they crossed those lines,
 * so stretch both laps a little to make that true.
 */
export function lineUp(traces, laps) {
  const [a, b] = traces;
  const places = GRID.map((_, i) => i / (POINTS - 1));
  const linesOf = (trace, lap) => {
    const s1 = lap.duration_sector_1, s2 = lap.duration_sector_2;
    return s1 > 0 && s2 > 0 && s1 + s2 < lap.lap_duration ? [s1, s1 + s2].map(t => interpolate(trace.time, places, t)) : null;
  };
  const la = linesOf(a, laps[0]), lb = linesOf(b, laps[1]);
  // More than about 2% of a lap apart is not drift but a wrong sector time
  if (!la || !lb || la.some((v, i) => Math.abs(v - lb[i]) > 0.02)) return traces;
  const shared = [0, ...la.map((v, i) => (v + lb[i]) / 2), 1];
  return [[a, la], [b, lb]].map(([trace, own]) => {
    const from = places.map(p => interpolate(shared, [0, ...own, 1], p));
    const smooth = key => from.map(p => interpolate(places, trace[key], p));
    const steps = key => from.map(p => trace[key][Math.round(p * (POINTS - 1))]);
    return { ...trace, time: smooth('time'), speed: smooth('speed'), throttle: smooth('throttle'), brake: steps('brake'), gear: steps('gear') };
  });
}

/** Track shape, one point per grid step, from the car's position readings. */
export function buildPath(lap, trace, location) {
  const start = ms(lap.date_start);
  const rows = (location || [])
    .map(r => ({ t: (ms(r.date) - start) / 1000, x: Number(r.x), y: Number(r.y) }))
    .filter(r => Number.isFinite(r.t) && Number.isFinite(r.x) && Number.isFinite(r.y) && (r.x !== 0 || r.y !== 0))
    .sort((a, b) => a.t - b.t);
  if (rows.length < 30 || rows[0].t > 4 || rows[rows.length - 1].t < lap.lap_duration - 4) return null;
  const ts = rows.map(r => r.t), xs = rows.map(r => r.x), ys = rows.map(r => r.y);
  const path = trace.time.map(t => ({ x: interpolate(ts, xs, t), y: interpolate(ts, ys, t) }));
  const w = Math.max(...path.map(p => p.x)) - Math.min(...path.map(p => p.x));
  const h = Math.max(...path.map(p => p.y)) - Math.min(...path.map(p => p.y));
  return w + h > 100 ? path : null;
}

/** Gap along the lap (above zero: B is behind A) and who gained in each piece of track. */
export function compareTraces(a, b) {
  const gap = a.time.map((t, i) => b.time[i] - t);
  const sections = Array.from({ length: SECTIONS }, (_, i) => {
    const from = Math.round((i / SECTIONS) * (POINTS - 1));
    const to = Math.round(((i + 1) / SECTIONS) * (POINTS - 1));
    return { from, to, gain: gap[to] - gap[from] }; // above zero: A was faster here
  });
  return { gap, sections, total: (a.total + b.total) / 2 };
}

export function pairColors(a, b) {
  const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  const apart = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  if (apart > 95) return [a, b];
  return [a, Math.min(...x) > 170 ? '#4aa3ff' : '#ffffff'];
}

function sizeCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.offsetWidth, H = canvas.offsetHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, W, H };
}

const PAD_L = 40, PAD_R = 10;

function drawTraces(canvas, m) {
  const { ctx, W, H } = sizeCanvas(canvas);
  const plotW = W - PAD_L - PAD_R;
  const x = (i) => PAD_L + (i / (POINTS - 1)) * plotW;
  const { a, b, cmp, colors, names } = m;
  const gapMax = Math.max(0.05, ...cmp.gap.map(Math.abs)) * 1.15;
  const top = Math.ceil((Math.max(a.topSpeed, b.topSpeed) + 10) / 50) * 50;
  const low = Math.floor(Math.max(0, Math.min(a.minSpeed, b.minSpeed) - 10) / 50) * 50;
  const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`;
  const rows = [
    { title: `Time gap: ${names[1]} behind ${names[0]} (s)`, share: 0.19, min: -gapMax, max: gapMax, marks: [-gapMax / 1.15, 0, gapMax / 1.15], label: signed, single: cmp.gap },
    { title: 'Speed (km/h)', share: 0.35, min: low, max: top, marks: [low, (low + top) / 2, top], label: v => String(Math.round(v)), key: 'speed' },
    { title: 'Throttle (%)', share: 0.17, min: 0, max: 105, marks: [0, 100], label: String, key: 'throttle' },
    { title: 'Brake', share: 0.1, min: 0, max: 1.15, marks: [0, 1], label: v => (v ? 'on' : 'off'), key: 'brake', step: true },
    { title: 'Gear', share: 0.19, min: 0, max: 8.4, marks: [2, 5, 8], label: String, key: 'gear', step: true }
  ];
  const foot = 22, head = 20;
  const usable = H - foot - head * rows.length;
  let yTop = 0;
  ctx.textBaseline = 'middle';
  for (const r of rows) {
    const h = usable * r.share;
    const y0 = yTop + head;
    const y = (v) => {
      const p = (clamp(v, r.min, r.max) - r.min) / (r.max - r.min);
      return y0 + (1 - p) * h;
    };
    ctx.font = '600 12px Archivo, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#c3c7cd';
    ctx.fillText(r.title, PAD_L, yTop + 10);
    ctx.font = '11px Archivo, sans-serif';
    ctx.textAlign = 'right';
    for (const v of r.marks) {
      ctx.strokeStyle = r.single && v === 0 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(PAD_L, y(v)); ctx.lineTo(W - PAD_R, y(v)); ctx.stroke();
      ctx.fillStyle = '#9ba1aa';
      ctx.fillText(r.label(v), PAD_L - 6, y(v));
    }
    const line = (values, color) => {
      ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.lineJoin = 'round';
      ctx.beginPath();
      values.forEach((v, i) => {
        if (i === 0) ctx.moveTo(x(0), y(v));
        else {
          if (r.step) ctx.lineTo(x(i), y(values[i - 1]));
          ctx.lineTo(x(i), y(v));
        }
      });
      ctx.stroke();
    };
    if (r.single) line(r.single, colors[1]);
    else { line(b[r.key], colors[1]); line(a[r.key], colors[0]); }
    yTop += head + h;
  }
  // Distance along the bottom
  ctx.fillStyle = '#9ba1aa';
  ctx.font = '11px Archivo, sans-serif';
  ctx.textAlign = 'center';
  const km = cmp.total / 1000;
  const step = plotW < 420 ? 2 : 1;
  for (let k = 0; k <= km; k += step) {
    const px = PAD_L + (k / km) * plotW;
    ctx.fillText(k === 0 ? '0 km' : String(k), clamp(px, PAD_L + 10, W - 16), H - 9);
  }
}

function mapTransform(path, W, H) {
  // Turn tall circuits on their side when the space is wide
  const box = (pts) => {
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  let b = box(path);
  const turn = (b.y1 - b.y0) > (b.x1 - b.x0) && W > H * 1.25;
  const pts = turn ? path.map(p => ({ x: p.y, y: -p.x })) : path;
  b = box(pts);
  const pad = 18;
  const k = Math.min((W - pad * 2) / (b.x1 - b.x0 || 1), (H - pad * 2) / (b.y1 - b.y0 || 1));
  const ox = (W - (b.x1 - b.x0) * k) / 2, oy = (H - (b.y1 - b.y0) * k) / 2;
  return pts.map(p => ({ x: ox + (p.x - b.x0) * k, y: H - oy - (p.y - b.y0) * k }));
}

function drawMap(canvas, m) {
  const { ctx, W, H } = sizeCanvas(canvas);
  const pts = mapTransform(m.path, W, H);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const stroke = (from, to, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = from; i <= to; i++) i === from ? ctx.moveTo(pts[i].x, pts[i].y) : ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  };
  stroke(0, POINTS - 1, '#111316', 11);
  for (const s of m.cmp.sections) stroke(s.from, s.to, Math.abs(s.gain) < EVEN ? EVEN_COLOR : m.colors[s.gain > 0 ? 0 : 1], 6);
  // Start/finish line, across the track
  const dx = pts[3].x - pts[0].x, dy = pts[3].y - pts[0].y, len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 10, ny = (dx / len) * 10;
  ctx.strokeStyle = '#f6f6f4'; ctx.lineWidth = 3; ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(pts[0].x - nx, pts[0].y - ny); ctx.lineTo(pts[0].x + nx, pts[0].y + ny); ctx.stroke();
  return pts;
}

/** Keep a drawn canvas and paint moving markers on top without redrawing the lines. */
function layer(canvas, drawBase) {
  let base = null, info = null;
  const rebuild = () => {
    if (!canvas.offsetWidth) return false;
    info = drawBase(canvas);
    base = document.createElement('canvas');
    base.width = canvas.width; base.height = canvas.height;
    base.getContext('2d').drawImage(canvas, 0, 0);
    return true;
  };
  return {
    rebuild,
    paint(over) {
      if (!base && !rebuild()) return;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(base, 0, 0);
      const dpr = window.devicePixelRatio || 1;
      ctx.scale(dpr, dpr);
      over(ctx, info, canvas.offsetWidth, canvas.offsetHeight);
    }
  };
}

function message(text, retry) {
  return `<div class="no-data"><div class="no-data-text">${text}</div>${retry ? '<button type="button" class="tl-retry" id="tl-retry">Try again</button>' : ''}</div>`;
}

export function stopTelemetry() {
  loadId++;
  cancelAnimationFrame(playFrame);
}

/**
 * @param {HTMLElement} container
 * @param {{sessionKey, laps, order, driverMap, state}} view  state survives re-renders of the tab
 */
export function renderTelemetry(container, view) {
  stopTelemetry();
  const { laps, order, driverMap, state } = view;
  const withLaps = [...new Set((laps || []).map(l => l.driver_number))].filter(dn => usableLaps(laps, dn).length);
  const drivers = [
    ...(order || []).map(o => o.driver_number).filter(dn => withLaps.includes(dn)),
    ...withLaps.filter(dn => !(order || []).some(o => o.driver_number === dn))
  ];
  if (drivers.length === 0) {
    container.innerHTML = message('No timed laps to compare in this session yet.');
    return;
  }
  if (!state.a || !drivers.includes(state.a.dn)) state.a = { dn: drivers[0], lap: null };
  if (!state.b || !drivers.includes(state.b.dn)) state.b = { dn: drivers[1] ?? drivers[0], lap: null };

  const code = (dn) => driverMap.get(dn)?.name_acronym || `#${dn}`;
  const pickLap = (side) => {
    const list = usableLaps(laps, side.dn);
    const lap = list.find(l => l.lap_number === side.lap) || fastestOf(list);
    side.lap = lap.lap_number;
    return lap;
  };
  const lapA = pickLap(state.a), lapB = pickLap(state.b);
  const same = state.a.dn === state.b.dn;
  const names = same ? [`Lap ${lapA.lap_number}`, `Lap ${lapB.lap_number}`] : [code(state.a.dn), code(state.b.dn)];
  const colors = pairColors(getTeamColor(driverMap.get(state.a.dn)?.team_colour), getTeamColor(driverMap.get(state.b.dn)?.team_colour));

  const picker = (id, side, label, color) => {
    const list = usableLaps(laps, side.dn);
    const best = fastestOf(list);
    return `
      <div class="tl-pick" style="--team:${color}">
        <select id="tl-driver-${id}" aria-label="${label} driver">
          ${drivers.map(dn => `<option value="${dn}" ${dn === side.dn ? 'selected' : ''}>${driverMap.get(dn)?.full_name || code(dn)}</option>`).join('')}
        </select>
        <select id="tl-lap-${id}" aria-label="${label} lap">
          ${list.map(l => `<option value="${l.lap_number}" ${l.lap_number === side.lap ? 'selected' : ''}>L${l.lap_number}: ${formatLapTime(l.lap_duration)}${l === best ? ' (fastest)' : ''}</option>`).join('')}
        </select>
      </div>`;
  };

  container.innerHTML = `
    <div class="tl-picks">
      ${picker('a', state.a, 'First', colors[0])}
      <button type="button" class="tl-swap" id="tl-swap" aria-label="Swap the two laps"><i class="ic ic-compare" aria-hidden="true"></i></button>
      ${picker('b', state.b, 'Second', colors[1])}
    </div>
    <div id="tl-body" aria-live="polite">${Array(4).fill('<div class="skeleton skeleton-row"></div>').join('')}</div>`;

  const again = () => renderTelemetry(container, view);
  for (const id of ['a', 'b']) {
    container.querySelector(`#tl-driver-${id}`).addEventListener('change', (e) => { state[id] = { dn: Number(e.target.value), lap: null }; again(); });
    container.querySelector(`#tl-lap-${id}`).addEventListener('change', (e) => { state[id].lap = Number(e.target.value); again(); });
  }
  container.querySelector('#tl-swap').addEventListener('click', () => { [state.a, state.b] = [state.b, state.a]; again(); });

  loadAndShow(container, view, { lapA, lapB, names, colors, again });
}

async function loadAndShow(container, view, { lapA, lapB, names, colors, again }) {
  const id = ++loadId;
  const body = container.querySelector('#tl-body');
  const range = (lap) => {
    const start = ms(lap.date_start);
    return [new Date(start - 700), new Date(start + lap.lap_duration * 1000 + 700)];
  };
  const get = (fn, lap) => fn(view.sessionKey, lap.driver_number, ...range(lap)).catch(() => []);
  const [carA, carB, locA] = await Promise.all([get(getCarData, lapA), get(getCarData, lapB), get(getCarLocation, lapA)]);
  if (id !== loadId || !body.isConnected) return;

  let a = buildTrace(lapA, carA), b = buildTrace(lapB, carB);
  if (!a || !b) {
    const side = !a ? 0 : 1;
    const missing = lapA.driver_number === lapB.driver_number ? names[side].toLowerCase() : `${names[side]}, lap ${[lapA, lapB][side].lap_number}`;
    body.innerHTML = isApiLocked()
      ? message('OpenF1 pauses its free data while an F1 session is running. Come back once the session is over.', true)
      : message(`There are no complete car readings for ${missing}. Pick another lap, or try again in a minute.`, true);
    body.querySelector('#tl-retry')?.addEventListener('click', again);
    return;
  }

  const own = { a, b }; // the map needs the readings as they were
  [a, b] = lineUp([a, b], [lapA, lapB]);

  // Both cars drove the same track, so either one's positions can draw the map
  let path = buildPath(lapA, own.a, locA);
  if (!path) {
    const locB = await get(getCarLocation, lapB);
    if (id !== loadId || !body.isConnected) return;
    path = buildPath(lapB, own.b, locB);
  }

  const cmp = compareTraces(a, b);
  const m = { a, b, cmp, path, colors, names };
  const diff = lapB.lap_duration - lapA.lap_duration;
  const faster = diff >= 0 ? 0 : 1;
  const best = cmp.sections.reduce((x, s) => (Math.abs(s.gain) > Math.abs(x.gain) ? s : x));
  const at = (i) => ((i / (POINTS - 1)) * cmp.total / 1000).toFixed(1);
  const headline = Math.abs(diff) < 0.0005 && lapA === lapB
    ? 'This is the same lap twice. Pick a different driver or lap to compare.'
    : `<strong>${names[faster]}</strong> was ${Math.abs(diff).toFixed(3)}s faster. The biggest difference was between ${at(best.from)} and ${at(best.to)} km, where <strong>${names[best.gain >= 0 ? 0 : 1]}</strong> gained ${Math.abs(best.gain).toFixed(2)}s.`;
  const stat = (label, va, vb, better) => `<tr><th scope="row">${label}</th><td${better === 0 ? ' class="best"' : ''}>${va}</td><td${better === 1 ? ' class="best"' : ''}>${vb}</td></tr>`;

  body.innerHTML = `
    <p class="tl-headline">${headline}</p>
    <div class="tl-layout ${path ? '' : 'no-map'}">
      <div class="tl-side">
        ${path ? `
        <div class="tl-map-box">
          <canvas id="tl-map" role="img" aria-label="Track map coloured by the faster of ${names[0]} and ${names[1]}"></canvas>
          <div class="tl-key"><span style="--team:${colors[0]}">${names[0]} faster</span><span style="--team:${colors[1]}">${names[1]} faster</span><span style="--team:${EVEN_COLOR}">Even</span></div>
        </div>` : ''}
        <table class="tl-stats">
          <thead><tr><td></td><th scope="col" style="--team:${colors[0]}">${names[0]}</th><th scope="col" style="--team:${colors[1]}">${names[1]}</th></tr></thead>
          <tbody>
            ${stat('Lap time', formatLapTime(lapA.lap_duration), formatLapTime(lapB.lap_duration), diff === 0 ? -1 : faster)}
            ${stat('Top speed', `${Math.round(a.topSpeed)} km/h`, `${Math.round(b.topSpeed)} km/h`)}
            ${stat('Slowest corner', `${Math.round(a.minSpeed)} km/h`, `${Math.round(b.minSpeed)} km/h`)}
            ${stat('Full throttle', `${Math.round(a.fullPct)}%`, `${Math.round(b.fullPct)}%`)}
            ${stat('Braking', `${Math.round(a.brakePct)}%`, `${Math.round(b.brakePct)}%`)}
          </tbody>
        </table>
      </div>
      <div class="tl-main">
        <div class="tl-scrub">
          <button type="button" id="tl-play" class="tl-play">Play lap</button>
          <input type="range" id="tl-pos" min="0" max="${POINTS - 1}" value="0" aria-label="Position on the lap">
          <span id="tl-km"></span>
        </div>
        <div class="tl-now" id="tl-now"></div>
        <canvas id="tl-chart" role="img" aria-label="Time gap, speed, throttle, brake and gear along the lap"></canvas>
      </div>
    </div>
    <p class="tl-note">OpenF1 records about four readings a second, so exact braking points and small gaps are approximate. Lap times are exact.</p>`;

  const chart = body.querySelector('#tl-chart');
  const map = body.querySelector('#tl-map');
  const pos = body.querySelector('#tl-pos');
  const play = body.querySelector('#tl-play');
  const now = body.querySelector('#tl-now');
  const kmLabel = body.querySelector('#tl-km');
  const chartLayer = layer(chart, (c) => drawTraces(c, m));
  const mapLayer = map ? layer(map, (c) => drawMap(c, m)) : null;
  const grid = Array.from({ length: POINTS }, (_, i) => i);
  let index = 0;

  const paint = (i, bIndex = i) => {
    index = i;
    const w = Math.round(i);
    chartLayer.paint((ctx, _, W, H) => {
      const x = PAD_L + (i / (POINTS - 1)) * (W - PAD_L - PAD_R);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, 18); ctx.lineTo(x, H - 20); ctx.stroke();
    });
    mapLayer?.paint((ctx, pts) => {
      const dot = (f, color) => {
        const lo = Math.floor(f), hi = Math.min(POINTS - 1, lo + 1), r = f - lo;
        ctx.beginPath();
        ctx.arc(pts[lo].x + (pts[hi].x - pts[lo].x) * r, pts[lo].y + (pts[hi].y - pts[lo].y) * r, 7, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#111316'; ctx.stroke();
      };
      dot(bIndex, colors[1]);
      dot(i, colors[0]);
    });
    pos.value = String(w);
    kmLabel.textContent = `${at(w)} km`;
    const car = (t, n) => `<div style="--team:${colors[n]}"><b>${names[n]}</b><span>${Math.round(t.speed[w])} km/h</span><span>Gear ${t.gear[w]}</span><span>${t.brake[w] ? 'Braking' : `${Math.round(t.throttle[w])}% throttle`}</span></div>`;
    now.innerHTML = car(a, 0) + car(b, 1);
  };

  const pause = () => { cancelAnimationFrame(playFrame); playFrame = 0; play.textContent = 'Play lap'; };
  // While playing, each car sits where it really was at that moment of its own lap
  play.addEventListener('click', () => {
    if (playFrame) { pause(); return; }
    const longest = Math.max(lapA.lap_duration, lapB.lap_duration);
    let t = index >= POINTS - 2 ? 0 : a.time[Math.round(index)];
    let last = performance.now();
    play.textContent = 'Pause';
    const tick = (stamp) => {
      if (id !== loadId || !chart.isConnected) return;
      t += Math.max(0, stamp - last) / 1000 * 4; // four times real speed
      last = stamp;
      const done = t >= longest;
      paint(interpolate(a.time, grid, t), interpolate(b.time, grid, t));
      if (done) { pause(); return; }
      playFrame = requestAnimationFrame(tick);
    };
    playFrame = requestAnimationFrame(tick);
  });

  pos.addEventListener('input', () => { pause(); paint(Number(pos.value)); });
  const follow = (e) => {
    if (e.type === 'pointermove' && e.pointerType !== 'mouse' && !e.buttons) return;
    if (playFrame && e.type === 'pointermove' && !e.buttons) return; // a resting mouse doesn't stop the replay
    pause();
    const r = chart.getBoundingClientRect();
    paint(clamp(Math.round(((e.clientX - r.left - PAD_L) / (r.width - PAD_L - PAD_R)) * (POINTS - 1)), 0, POINTS - 1));
  };
  chart.addEventListener('pointerdown', follow);
  chart.addEventListener('pointermove', follow);

  // Hook used by redrawVisibleCharts() after a resize or rotation
  chart._redraw = () => { if (chartLayer.rebuild()) { mapLayer?.rebuild(); paint(index); } };
  paint(0);
  document.fonts?.ready.then(() => { if (chart.isConnected && id === loadId && !playFrame) chart._redraw(); });
}
