// =============================================
// PITCORNER — 3D track
// The real shape and heights of a circuit, with any two laps of the weekend driven around it.
// Files in data/tracks are made by scripts/build-tracks.mjs. Drawn with WebGL, no library.
// =============================================

import { getCarData, getLaps, isApiLocked } from './api.js';
import { buildTrace, lineUp, pairColors, usableLaps } from './telemetry.js';
import { formatLapTime, getTeamColor } from './utils.js';
import { esc } from './profile-modal.js';

const ROAD = 11;         // half the width of the road in metres: wider than real, or it would vanish from afar
const KERB = 2;
const HILLS = 3;         // heights are drawn this much taller from above, unless chosen otherwise...
const ridingHills = hills => 1 + (hills - 1) * 0.2; // ...and this much when riding along
const EVEN = 0.02;       // seconds; the data can't show smaller differences
const EVEN_COLOR = '#7d848e';
const FLOOR = 8;         // metres between the lowest point and the ground
const PAGE = [0.137, 0.149, 0.169];
const RAMP = [[0.31, 0.36, 0.86], [0.16, 0.62, 0.74], [0.35, 0.80, 0.47], [1, 0.84, 0.29]];

const files = {};
const load = name => (files[name] ||= fetch(`./data/tracks/${name}.json`).then(r => (r.ok ? r.json() : null)).catch(() => { delete files[name]; return null; }));

/** Whether there is a 3D track of this circuit */
export const hasTrack = async circuit => Boolean(circuit && (await load('index'))?.[circuit]?.year);

let stop = null;
export function stopTrack() { stop?.(); stop = null; }

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, f) => a + (b - a) * f;
const ramp = f => {
  const p = clamp(f, 0, 1) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(p));
  return RAMP[i].map((v, c) => mix(v, RAMP[i + 1][c], p - i));
};
const css = rgb => `rgb(${rgb.map(v => Math.round(v * 255)).join(',')})`;
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

// ── Vectors and matrices (column by column, as WebGL wants them) ──
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const times = (a, b) => Array.from({ length: 16 }, (_, i) => a[i % 4] * b[i - i % 4] + a[i % 4 + 4] * b[i - i % 4 + 1] + a[i % 4 + 8] * b[i - i % 4 + 2] + a[i % 4 + 12] * b[i - i % 4 + 3]);
function cameraMatrix(eye, target, fov, aspect) {
  const back = unit(sub(eye, target)), right = unit(cross([0, 0, 1], back)), up = cross(back, right);
  const near = 2, far = 20000, f = 1 / Math.tan(fov / 2);
  return times(
    [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0],
    [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1]
  );
}

const VERTEX = `#version 300 es
in vec3 pos; in vec3 normal; in vec3 color; in vec3 near;
uniform mat4 camera, model; uniform float hills, riding;
out vec3 tint; out vec3 world;
void main() {
  vec4 p = model * vec4(pos.xy, pos.z * hills, 1.0);
  vec3 n = normalize(mat3(model) * vec3(normal.xy, normal.z / hills));
  float light = 0.62 + 0.38 * max(0.0, dot(n, normalize(vec3(-0.45, -0.6, 0.85))));
  tint = mix(color, near, riding) * light * 1.08;
  world = p.xyz;
  gl_Position = camera * p;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 tint; in vec3 world;
uniform vec3 eye, page; uniform float haze, ground;
out vec4 result;
void main() {
  vec3 c = tint;
  if (ground > 0.5) {
    vec2 g = abs(fract(world.xy / 100.0 - 0.5) - 0.5) / max(fwidth(world.xy / 100.0), 1e-5);
    c = mix(c, c * 1.45, 1.0 - clamp(min(g.x, g.y), 0.0, 1.0));
  }
  float far = distance(world, eye) / haze;
  result = vec4(mix(c, page, clamp(far * far, 0.0, 1.0)), 1.0);
}`;

/** Collects triangles: position, normal, colour from above, colour when riding along */
function meshOf(build) {
  const data = [];
  const quad = (a, b, c, d, normal, colors, near = colors) => {
    const n = normal || unit(cross(sub(b, a), sub(c, a)));
    for (const i of [0, 1, 2, 0, 2, 3]) data.push(...[a, b, c, d][i], ...n, ...(colors[i] || colors[0]), ...(near[i] || near[0]));
  };
  build(quad);
  return new Float32Array(data);
}

function boxInto(quad, [x0, y0, z0], [x1, y1, z1], color, taper = 0) {
  const p = (x, y, z) => [x, x === x1 ? y * (1 - taper) : y, x === x1 ? mix(z, z0, taper * 0.5) : z];
  const c = [color];
  quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), null, c);
  quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), null, c);
  quad(p(x1, y1, z0), p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), null, c);
  quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1), null, c);
  quad(p(x0, y1, z0), p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), null, c);
}

/** A small open-wheel car in metres, nose towards +x */
function carMesh(color) {
  const dark = [0.06, 0.065, 0.075], carbon = [0.13, 0.14, 0.16], trim = [0.93, 0.93, 0.92];
  return meshOf(quad => {
    boxInto(quad, [-2.3, -0.7, 0.1], [1.5, 0.7, 0.18], carbon);
    boxInto(quad, [-1.9, -0.62, 0.18], [0.5, 0.62, 0.58], color, 0.18);
    boxInto(quad, [-2.2, -0.25, 0.3], [0.1, 0.25, 0.95], color, 0.1);
    boxInto(quad, [0.1, -0.33, 0.18], [2.75, 0.33, 0.62], color, 0.55);
    boxInto(quad, [0.05, -0.17, 0.6], [0.4, 0.17, 0.92], trim);
    boxInto(quad, [2.3, -0.95, 0.12], [2.85, 0.95, 0.2], color);
    boxInto(quad, [2.25, -0.98, 0.12], [2.85, -0.92, 0.36], carbon);
    boxInto(quad, [2.25, 0.92, 0.12], [2.85, 0.98, 0.36], carbon);
    boxInto(quad, [-2.65, -0.55, 0.82], [-2.2, 0.55, 0.92], color);
    boxInto(quad, [-2.7, -0.6, 0.35], [-2.15, -0.54, 0.95], carbon);
    boxInto(quad, [-2.7, 0.54, 0.35], [-2.15, 0.6, 0.95], carbon);
    for (const [x, w] of [[-1.75, 0.4], [1.75, 0.32]]) for (const side of [-1, 1]) {
      const a = side * 0.62, b = side * (0.62 + w), r = 0.36;
      for (let i = 0; i < 12; i++) {
        const [s, e] = [i, i + 1].map(k => [x + Math.cos(k * Math.PI / 6) * r, r + Math.sin(k * Math.PI / 6) * r]);
        const m = [(i + 0.5) * Math.PI / 6].map(k => [Math.cos(k), 0, Math.sin(k)])[0];
        quad([s[0], a, s[1]], [e[0], a, e[1]], [e[0], b, e[1]], [s[0], b, s[1]], m, [dark]);
        quad([x, b, r], [s[0], b, s[1]], [e[0], b, e[1]], [x, b, r], [0, side, 0], [carbon]);
      }
    }
  });
}

/** Everything about the circuit in metres, with directions, colours and the car's place at any time */
function prepare(file) {
  const n = file.x.length, at = i => (i + n) % n;
  const x = file.x.map(v => v / 10), y = file.y.map(v => v / 10), z = file.z.map(v => v / 10 + FLOOR);
  const dir = x.map((_, i) => unit([x[at(i + 1)] - x[at(i - 1)], y[at(i + 1)] - y[at(i - 1)], 0]));
  const step = file.length / n;
  const bend = dir.map((_, i) => { const a = dir[at(i - 1)], b = dir[at(i + 1)]; return Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) / (2 * step); });
  const slope = z.map((_, i) => (z[at(i + 3)] - z[at(i - 3)]) / (6 * step));
  // Where the road passes over another part of the track there is a bridge, not a wall down to the ground
  const over = z.map((_, i) => {
    for (let j = 0; j < n; j++) {
      const apart = Math.min(at(i - j + n), at(j - i + n));
      if (apart * step > 90 && z[i] - z[j] > 3 && Math.hypot(x[i] - x[j], y[i] - y[j]) < ROAD * 2.2) return true;
    }
    return false;
  });
  const sideways = (i, off) => {
    const room = bend[i] * off > 0 ? 0.85 / Math.abs(bend[i]) : Infinity; // don't fold over inside a tight corner
    const o = Math.sign(off) * Math.min(Math.abs(off), room);
    return [x[i] - dir[i][1] * o, y[i] + dir[i][0] * o, z[i]];
  };
  /** Position and direction at a point between two others */
  const place = f => {
    const i = Math.floor(f) % n, j = at(i + 1), r = f - Math.floor(f);
    return { pos: [mix(x[i], x[j], r), mix(y[i], y[j], r), mix(z[i], z[j], r)], dir: unit([mix(dir[i][0], dir[j][0], r), mix(dir[i][1], dir[j][1], r), 0]), slope: mix(slope[i], slope[j], r) };
  };
  return { ...file, n, at, px: x, py: y, pz: z, dir, bend, slope, step, over, sideways, place };
}

/** @param colors one per point of the track */
function trackMesh(k, colors) {
  const white = [0.93, 0.93, 0.92], red = [0.8, 0.1, 0.08], asphalt = [0.235, 0.25, 0.28];
  const isCorner = i => Math.abs(k.bend[k.at(i)]) > 1 / 160;
  const edge = i => ROAD + (isCorner(i) ? KERB : 0.7); // the white line grows into a kerb
  return meshOf(quad => {
    for (let i = 0; i < k.n; i++) {
      const j = k.at(i + 1);
      const up = q => unit([-k.dir[q][0] * k.slope[q], -k.dir[q][1] * k.slope[q], 1]);
      const ci = colors[i], cj = colors[j];
      const shade = i % 6 < 3 ? asphalt : asphalt.map(v => v * 0.93); // faint bands give a feeling of speed
      const strip = (a, b, colors, near) => quad(k.sideways(i, a(i)), k.sideways(j, a(j)), k.sideways(j, b(j)), k.sideways(i, b(i)), up(i), colors, near);
      const left = () => ROAD, right = () => -ROAD;
      strip(left, right, [ci, cj, cj, ci], [shade]);
      const kerb = isCorner(i) && i % 2 ? red : white;
      strip(edge, left, [kerb]);
      strip(right, q => -edge(q), [kerb]);
      // Walls from the road down to the ground show how high it is
      for (const s of [1, -1]) {
        const a = k.sideways(i, s * edge(i)), b = k.sideways(j, s * edge(j));
        const deck = k.over[i] || k.over[j];
        const low = p => [p[0], p[1], deck ? p[2] - 1.6 : 0];
        const dim = (c, v) => c.map((q, m) => mix(PAGE[m] * 0.75, q, v));
        quad(a, b, low(b), low(a), [-k.dir[i][1] * s, k.dir[i][0] * s, 0], [dim(ci, 0.72), dim(cj, 0.72), dim(cj, 0.1), dim(ci, 0.1)]);
        if (deck && s === 1) quad(low(a), low(b), low(k.sideways(j, -edge(j))), low(k.sideways(i, -edge(i))), [0, 0, -1], [dim(ci, 0.2)]);
      }
    }
    // Start and finish: a chequered strip and a gantry over it
    const d = k.dir[0], c = k.sideways(0, 0);
    const p = (fwd, side, h) => [c[0] + d[0] * fwd - d[1] * side, c[1] + d[1] * fwd + d[0] * side, c[2] + h];
    for (let r = 0; r < 2; r++) for (let q = 0; q < 8; q++) {
      const s = -ROAD + q * ROAD / 4, tone = (q + r) % 2 ? white : [0.05, 0.05, 0.06];
      quad(p(r * 2.8, s, 0.15), p(r * 2.8 + 2.8, s, 0.15), p(r * 2.8 + 2.8, s + ROAD / 4, 0.15), p(r * 2.8, s + ROAD / 4, 0.15), [0, 0, 1], [tone]);
    }
    const beam = (s0, s1, h0, h1, tone) => {
      quad(p(-1, s0, h0), p(-1, s1, h0), p(-1, s1, h1), p(-1, s0, h1), [-d[0], -d[1], 0], [tone]);
      quad(p(1, s0, h0), p(1, s1, h0), p(1, s1, h1), p(1, s0, h1), [d[0], d[1], 0], [tone]);
      quad(p(-1, s0, h1), p(1, s0, h1), p(1, s1, h1), p(-1, s1, h1), [0, 0, 1], [tone]);
      for (const s of [s0, s1]) quad(p(-1, s, h0), p(1, s, h0), p(1, s, h1), p(-1, s, h1), [d[1], -d[0], 0], [tone]);
    };
    beam(ROAD + 2.4, ROAD + 3.8, 0, 14, white);
    beam(-ROAD - 3.8, -ROAD - 2.4, 0, 14, white);
    beam(-ROAD - 3.8, ROAD + 3.8, 11, 14, [0.88, 0.02, 0]);
  });
}

/** Drawing on the graphics card, or null when the browser can't */
function painter(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  ['pos', 'normal', 'color', 'near'].forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn('[Track]', gl.getProgramInfoLog(program)); return null; }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const at = Object.fromEntries(['camera', 'model', 'hills', 'riding', 'eye', 'page', 'haze', 'ground'].map(u => [u, gl.getUniformLocation(program, u)]));
  return {
    gl,
    mesh(data, old) {
      const m = old || { array: gl.createVertexArray(), buffer: gl.createBuffer() };
      gl.bindVertexArray(m.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 48, i * 12); }
      m.count = data.length / 12;
      return m;
    },
    begin(camera, eye, haze) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...PAGE, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(at.camera, false, camera);
      gl.uniform3fv(at.eye, eye); gl.uniform3fv(at.page, PAGE); gl.uniform1f(at.haze, haze);
    },
    draw(m, model, { hills = 1, riding = 0, ground = 0 }) {
      gl.uniformMatrix4fv(at.model, false, model);
      gl.uniform1f(at.hills, hills); gl.uniform1f(at.riding, riding); gl.uniform1f(at.ground, ground);
      gl.bindVertexArray(m.array);
      gl.drawArrays(gl.TRIANGLES, 0, m.count);
    }
  };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Numbers worth telling: heights, the steepest stretches, the fastest and slowest places */
function factsOf(k, speed) {
  const max = Math.max(...k.pz), min = Math.min(...k.pz);
  // Gradient over about 50 m, as signs beside the road give it
  const steepest = sign => k.slope.reduce((b, v, i) => (v * sign > k.slope[b] * sign ? i : b), 0);
  const up = steepest(1), down = steepest(-1);
  const fast = speed.indexOf(Math.max(...speed)), slow = speed.indexOf(Math.min(...speed));
  const near = i => k.corners.length ? k.corners.reduce((b, c) => { const d = q => Math.min(k.at(q - i + k.n), k.at(i - q + k.n)); return d(c[1]) < d(b[1]) ? c : b; })[0] : null;
  const next = i => k.corners.length ? (k.corners.find(c => c[1] >= i) || k.corners[0])[0] : null;
  return { height: max - min, high: k.pz.indexOf(max), up, down, fast, slow, near, next };
}

/** A lap from the live data, with a reading for every point of the track */
function carOn(k, trace, about) {
  const last = trace.time.length - 1;
  const spread = (values, step) => Array.from({ length: k.n }, (_, i) => {
    const f = (i / k.n) * last, a = Math.floor(f);
    return step ? values[Math.round(f)] : mix(values[a], values[Math.min(last, a + 1)], f - a);
  });
  return { ...about, t: spread(trace.time), speed: spread(trace.speed), gear: spread(trace.gear, true), brake: spread(trace.brake, true), throttle: spread(trace.throttle) };
}

/** Seconds into the lap at a point of the track; k.n is the finish */
const timeAt = (car, f) => {
  const i = Math.floor(f);
  return i >= car.t.length ? car.time : mix(car.t[i], car.t[i + 1] ?? car.time, f - i);
};

/**
 * Who gained how much in which corner. The track is cut where the cars are fastest, between two corners:
 * a small error in place costs least time there, and each piece holds the braking, the corner and the way out.
 */
function placesOf(k, [a, b]) {
  const speed = a.speed.map((v, i) => (v + b.speed[i]) / 2);
  const cuts = [], RISE = 15; // km/h up and down again before it counts as another corner
  let high = 0, low = 0, rising = false;
  for (let i = 1; i < k.n; i++) {
    if (rising) {
      if (speed[i] > speed[high]) high = i;
      else if (speed[i] < speed[high] - RISE) { cuts.push(high); rising = false; low = i; }
    } else if (speed[i] < speed[low]) low = i;
    else if (speed[i] > speed[low] + RISE) { rising = true; high = i; }
  }
  const edges = [0, ...cuts, k.n], gap = f => timeAt(b, f) - timeAt(a, f), km = i => (i * k.step / 1000).toFixed(1);
  return edges.slice(1).map((to, q) => {
    const from = edges[q];
    const found = k.corners.filter(c => c[1] >= from && c[1] < to).map(c => c[0]);
    const next = found.length ? null : k.corners.find(c => c[1] >= to);
    const slowest = [a, b].map(car => Math.min(...car.speed.slice(from, to)));
    const fastest = [a, b].map(car => Math.max(...car.speed.slice(from, to)));
    return {
      from, to, gain: gap(to) - gap(from), // above zero: the first car was faster here
      name: next ? `the run to corner ${next[0]}` : !found.length ? `${km(from)} to ${km(to)} km` : found.length === 1 ? `corner ${found[0]}` : `corners ${found[0]} ${found.length === 2 ? 'and' : 'to'} ${found.at(-1)}`,
      slowest: slowest.map(Math.round), fastest: fastest.map(Math.round)
    };
  });
}

/** The lap someone's qualifying place was based on; otherwise their fastest */
function bestLap(list, result) {
  const official = result && (result.q3 || result.q2 || result.q1);
  return list.find(l => Math.abs(l.lap_duration - official) < 0.002) || list.reduce((x, l) => (l.lap_duration < x.lap_duration ? l : x));
}

/**
 * @param {HTMLElement} container
 * @param {{ circuit, name, state, sessions, driverMap }} view  state survives re-renders of the tab;
 *   sessions: [{ key, name, results }] of this weekend
 */
export async function renderTrack(container, { circuit, name, state, sessions = [], driverMap = new Map() }) {
  stopTrack();
  let gone = false;
  stop = () => { gone = true; };
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  const file = await load(circuit);
  if (gone) return;
  if (!file) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">The 3D track couldn’t be loaded. Check your connection, then open this tab again.</div></div>';
    return;
  }

  const k = prepare(file);
  // Until two laps are loaded, and when they can't be, the lap saved with the track drives
  const saved = { code: k.lap.driver, name: k.lap.name || k.lap.driver, color: getTeamColor(k.lap.color || 'e10600'), time: k.lap.time, t: k.t, speed: k.speed, gear: k.gear };
  let cars = [saved], places = null, facts = factsOf(k, saved.speed);
  let top = 0, lowest = 0;
  const lead = () => cars[Math.min(cars.length - 1, state.follow || 0)];
  const longest = () => Math.max(...cars.map(c => c.time));
  const corner = (word, value) => (value ? `${word} corner ${value}` : '');
  const flat = facts.height < 12;
  const steep = Math.abs(k.slope[facts.up] * 100);
  const headline = flat
    ? `${esc(name)} is nearly flat: only ${facts.height.toFixed(0)} m between its lowest and highest point.`
    : `${esc(name)} rises <strong>${facts.height.toFixed(0)} m</strong> from its lowest to its highest point${facts.near(facts.high) ? `, near corner ${facts.near(facts.high)}` : ''}. The steepest climb is ${steep.toFixed(0)}%${facts.next(facts.up) ? `, on the way to corner ${facts.next(facts.up)}` : ''}.`;
  state.color ||= 'speed';
  state.hills ||= HILLS;
  state.rate ||= 1;
  state.corners ??= true;
  state.follow ||= 0;

  container.innerHTML = `
    <p class="tl-headline">${headline}</p>
    <div class="tk-picks"></div>
    <div class="tk-stage">
      <canvas class="tk-view" tabindex="0" role="img" aria-label="3D model of ${esc(name)}. Drag, or use the arrow keys, to turn it. Plus and minus zoom."></canvas>
      <canvas class="tk-labels" aria-hidden="true"></canvas>
      <div class="tk-top">
        <div class="tk-switch tk-camera" role="group" aria-label="Camera"></div>
        <div class="tk-switch tk-colors" role="group" aria-label="Colours"></div>
      </div>
      <div class="tk-zoom">
        <button type="button" data-zoom="0.8" aria-label="Zoom in">+</button>
        <button type="button" data-zoom="1.25" aria-label="Zoom out">−</button>
        <button type="button" data-full aria-label="Full screen"><i class="ic ic-expand" aria-hidden="true"></i></button>
      </div>
      <div class="tk-key"></div>
      <div class="tk-hud"></div>
    </div>
    <div class="tk-play">
      <button type="button" class="tl-play">Play lap</button>
      <div class="tk-profile">
        <canvas aria-hidden="true"></canvas>
        <input type="range" min="0" max="${k.n - 1}" value="0" aria-label="Position on the lap">
      </div>
    </div>
    <div class="od-set tk-set">
      <label>Play at <select data-set="rate">${[[0.25, 'quarter speed'], [0.5, 'half speed'], [1, 'real speed'], [2, 'double speed'], [4, '4× speed']].map(([v, l]) => `<option value="${v}"${v === state.rate ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Hills <select data-set="hills">${[[1, 'real height'], [2, '2× taller'], [3, '3× taller'], [5, '5× taller']].map(([v, l]) => `<option value="${v}"${v === state.hills ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${k.corners.length ? `<label><input type="checkbox" data-set="corners"${state.corners ? ' checked' : ''}> Corner numbers</label>` : ''}
    </div>
    <div class="tk-places"></div>
    <div class="rd-telemetry-kpi-grid tk-facts">
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Height difference</div><div class="rd-kpi-val">${facts.height.toFixed(0)} <span>m</span></div><div class="rd-kpi-sub">${corner('Highest near', facts.near(facts.high))}</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Steepest climb</div><div class="rd-kpi-val">${steep.toFixed(0)}<span>%</span></div><div class="rd-kpi-sub">${corner('Before', facts.next(facts.up))}</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Steepest drop</div><div class="rd-kpi-val">${Math.abs(k.slope[facts.down] * 100).toFixed(0)}<span>%</span></div><div class="rd-kpi-sub">${corner('Before', facts.next(facts.down))}</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Top speed</div><div class="rd-kpi-val"><b class="tk-top-speed"></b> <span>km/h</span></div><div class="rd-kpi-sub tk-top-where"></div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Slowest corner</div><div class="rd-kpi-val"><b class="tk-low-speed"></b> <span>km/h</span></div><div class="rd-kpi-sub tk-low-where"></div></div>
    </div>
    <p class="tl-note tk-note"></p>`;

  const $ = s => container.querySelector(s);
  const stage = $('.tk-stage'), view = $('.tk-view'), labels = $('.tk-labels'), profile = $('.tk-profile canvas');
  const slider = $('.tk-profile input'), play = $('.tl-play');
  const paint = painter(view);
  if (!paint) stage.innerHTML = '<div class="no-data"><div class="no-data-text">This browser can’t draw in 3D. The height profile below still works.</div></div>';

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const colorsOf = () => {
    if (state.color === 'faster' && places) {
      const [a, b, even] = [cars[0].color, cars[1].color, EVEN_COLOR].map(hex);
      const most = Math.max(...places.map(p => Math.abs(p.gain)));
      // The more was gained in a place, the stronger its colour
      return places.flatMap(p => {
        const strength = Math.abs(p.gain) < EVEN ? 0 : 0.4 + 0.6 * Math.abs(p.gain) / most;
        return Array(p.to - p.from).fill(even.map((v, i) => mix(v, (p.gain > 0 ? a : b)[i], strength)));
      });
    }
    return state.color === 'height'
      ? k.pz.map(v => ramp((v - FLOOR) / Math.max(facts.height, 12)))
      : lead().speed.map(v => ramp((v - lowest) / (top - lowest || 1)));
  };
  let colors = [];

  // Start with the longer side of the circuit across the screen
  let sxx = 0, syy = 0, sxy = 0;
  k.px.forEach((v, i) => { sxx += v * v; syy += k.py[i] ** 2; sxy += v * k.py[i]; });
  const startYaw = Math.atan2(2 * sxy, sxx - syy) / 2 - Math.PI / 2;
  const cam = { yaw: startYaw, pitch: 0.72, zoom: 1, ride: state.ride ? 1 : 0, sway: 0, turned: false };
  let time = state.time || 0, playing = false, frame = 0, last = 0, visible = true, dirty = true, fit = 0, fitFor = '';
  let ground, track, models = [];

  if (paint) {
    const g = 9000, tone = PAGE.map(v => v * 0.86);
    ground = paint.mesh(meshOf(quad => quad([-g, -g, 0], [g, -g, 0], [g, g, 0], [-g, g, 0], [0, 0, 1], [tone])));
  }

  /** Point on the lap at a moment of it */
  const indexAt = (car, t) => {
    let a = 0, b = k.n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; car.t[m] <= t ? (a = m) : (b = m); }
    if (t >= car.t[k.n - 1]) return k.n - 1 + clamp((t - car.t[k.n - 1]) / (car.time - car.t[k.n - 1] || 1), 0, 0.999);
    return a + clamp((t - car.t[a]) / (car.t[b] - car.t[a] || 1), 0, 1);
  };

  const overviewEye = (dist, hills) => {
    const yaw = cam.yaw + (cam.turned ? 0 : Math.sin(cam.sway * 0.25) * 0.3);
    const target = [0, 0, (FLOOR + facts.height * 0.35) * hills];
    return { target, eye: [target[0] + Math.cos(yaw) * Math.cos(cam.pitch) * dist, target[1] + Math.sin(yaw) * Math.cos(cam.pitch) * dist, target[2] + Math.sin(cam.pitch) * dist] };
  };

  /** Distance at which the whole track fits */
  const fitDistance = (aspect) => {
    const key = `${aspect.toFixed(2)} ${state.hills}`;
    if (key === fitFor) return fit;
    const { yaw, pitch, turned } = cam;
    Object.assign(cam, { yaw: startYaw, pitch: 0.72, turned: true });
    let a = 100, b = 15000;
    for (let i = 0; i < 20; i++) {
      const d = (a + b) / 2, { eye, target } = overviewEye(d, state.hills), m = cameraMatrix(eye, target, 0.6, aspect);
      const fits = k.px.every((_, q) => { const p = project(m, [k.px[q], k.py[q], k.pz[q] * state.hills]); return p && Math.abs(p[0]) < 0.9 && p[1] < 0.74 && p[1] > -0.8; });
      if (fits) b = d; else a = d;
    }
    Object.assign(cam, { yaw, pitch, turned });
    fitFor = key;
    return (fit = b);
  };
  const project = (m, [x, y, z]) => {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return w > 1 ? [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, w] : null;
  };
  const sizeOf = c => {
    const r = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return [c.clientWidth, c.clientHeight, r];
  };

  function drawScene(spots) {
    const f = spots[cars.indexOf(lead())];
    const [W, H, r] = sizeOf(view);
    if (!W || !H) return;
    const ease = cam.ride * cam.ride * (3 - 2 * cam.ride), hills = mix(state.hills, ridingHills(state.hills), ease), aspect = W / H;
    const lift = p => [p[0], p[1], p[2] * hills];
    const over = overviewEye(fitDistance(aspect) * cam.zoom, hills);
    // The riding camera hangs behind the car and looks into the corner
    const behind = k.place((f - 34 / k.step + k.n) % k.n), ahead = k.place((f + 34 / k.step) % k.n);
    const back = lift(behind.pos), look = lift(ahead.pos);
    const eye = over.eye.map((v, i) => mix(v, back[i] + (i === 2 ? 11 : 0), ease));
    const target = over.target.map((v, i) => mix(v, look[i] + (i === 2 ? (W < 600 ? -5 : 3) : 0), ease));
    const camera = cameraMatrix(eye, target, mix(0.6, W < 600 ? 1.25 : 1.05, ease), aspect);
    paint.begin(camera, eye, mix(9000 + fit, 2600, ease));
    paint.draw(ground, IDENTITY, { ground: 1 });
    paint.draw(track, IDENTITY, { hills, riding: ease });
    const size = mix(clamp(fit / 330, 4, 11), 2.3, ease);
    // Two cars drive side by side, each in its own lane
    const seats = cars.map((car, c) => {
      const here = k.place(spots[c]), lane = cars.length > 1 ? (c ? -1 : 1) * mix(size * 1.15, 4, ease) : 0;
      const fwd = unit([here.dir[0], here.dir[1], here.slope * hills]), left = unit(cross([0, 0, 1], fwd)), up = cross(fwd, left);
      const p = lift(here.pos).map((v, i) => v + left[i] * lane);
      paint.draw(models[c], [...fwd.map(v => v * size), 0, ...left.map(v => v * size), 0, ...up.map(v => v * size), 0, p[0], p[1], p[2] + 0.2, 1], {});
      return p;
    });

    // Corner numbers and the driver's name lie on a second canvas on top
    sizeOf(labels);
    const ctx = labels.getContext('2d');
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const taken = []; // in the overview, numbers that would cover others are left out
    const tag = (point, text, { fill = 'rgba(17,19,22,0.88)', ink = '#f6f6f4', rise = 26, alpha = 1, size: px = 13, always = false }) => {
      const s = project(camera, point);
      if (!s || alpha <= 0) return;
      const sx = (s[0] + 1) / 2 * W, sy = (1 - s[1]) / 2 * H;
      if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 60) return;
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${px}px Archivo, sans-serif`;
      const w = Math.max(px * 1.75, ctx.measureText(text).width + px), h = px * 1.75;
      const box = [sx - w / 2, sy - rise - h / 2, sx + w / 2, sy - rise + h / 2];
      if (!always && ease < 0.5 && taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) { ctx.globalAlpha = 1; return; }
      taken.push(box);
      ctx.strokeStyle = ink; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy - rise + h / 2); ctx.stroke();
      ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(sx - w / 2, sy - rise - h / 2, w, h, 4); ctx.fill();
      ctx.fillStyle = ink; ctx.fillText(text, sx, sy - rise + 1);
      ctx.globalAlpha = 1;
    };
    cars.forEach((car, c) => {
      const [x, y, z] = seats[c], own = car === lead();
      tag([x, y, z + size], car.code, { fill: car.color, ink: contrast(hex(car.color)), rise: own ? 32 : 60, alpha: own ? 1 - ease * 2 : 1, size: 14, always: true });
    });
    if (state.corners) for (const [number, i] of k.corners) {
      const away = ((i - f + k.n) % k.n) * k.step;
      const riding = away > 25 && away < 420 ? Math.min(1, (420 - away) / 120, (away - 25) / 30) : 0;
      tag(lift([k.px[i], k.py[i], k.pz[i]]), number, { alpha: mix(1, riding, ease), size: W < 600 ? 11 : 13, rise: mix(24, 70, ease) });
    }
  }
  const contrast = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 0.55 ? '#111316' : '#ffffff');

  function drawProfile(spots) {
    const [W, H, r] = sizeOf(profile);
    if (!W) return;
    const ctx = profile.getContext('2d'), base = H - 18, room = base - 16;
    const X = i => (i / k.n) * W, Y = i => base - 6 - ((k.pz[k.at(i)] - FLOOR) / Math.max(facts.height, 12)) * (room - 6);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < k.n; i += 2) {
      ctx.fillStyle = css(colors[i]);
      ctx.beginPath(); ctx.moveTo(X(i), base); ctx.lineTo(X(i), Y(i)); ctx.lineTo(X(i + 2) + 0.6, Y(i + 2)); ctx.lineTo(X(i + 2) + 0.6, base); ctx.fill();
    }
    ctx.font = '600 11px Archivo, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#9ba1aa';
    let end = -99;
    for (const [number, i] of k.corners) if (X(i) - end > 17) { ctx.fillText(number, clamp(X(i), 8, W - 8), H - 4); end = X(i); }
    ctx.strokeStyle = '#f6f6f4'; ctx.lineWidth = 2;
    const mine = spots[cars.indexOf(lead())], x = clamp(X(mine), 1, W - 1);
    ctx.beginPath(); ctx.moveTo(x, 2); ctx.lineTo(x, base); ctx.stroke();
    [...cars].reverse().forEach(car => {
      const f = spots[cars.indexOf(car)], y = mix(Y(Math.floor(f)), Y(Math.floor(f) + 1), f % 1);
      ctx.fillStyle = car.color; ctx.beginPath(); ctx.arc(clamp(X(f), 7, W - 7), y, 6, 0, 7); ctx.fill(); ctx.stroke();
    });
  }

  function draw() {
    const spots = cars.map(c => indexAt(c, time)), f = spots[cars.indexOf(lead())], i = Math.floor(f);
    state.time = time;
    if (paint) {
      drawScene(spots);
      const cells = $('.tk-hud').children;
      cars.forEach((car, c) => {
        const q = Math.floor(spots[c]), row = cells[c].children;
        row[1].textContent = Math.round(mix(car.speed[q], car.speed[k.at(q + 1)], spots[c] % 1));
        row[3].textContent = car.gear[q] ? `Gear ${car.gear[q]}` : '';
        if (row[4]) row[4].textContent = time >= car.time ? 'Finished' : car.brake[q] ? 'Braking' : car.throttle[q] >= 98 ? 'Full throttle' : car.throttle[q] > 5 ? 'Part throttle' : 'Off throttle';
      });
      let foot = time < 0.01 ? '0.000' : formatLapTime(time);
      if (places) {
        // Measured where the car behind is now: the other one passed there this much earlier
        const at = time >= longest() ? k.n : Math.min(...spots), gap = timeAt(cars[1], at) - timeAt(cars[0], at);
        foot += Math.abs(gap) < 0.0005 ? ' · Level' : ` · ${cars[gap > 0 ? 0 : 1].code} ahead by ${Math.abs(gap).toFixed(time >= longest() ? 3 : 2)}s`;
      }
      $('.tk-time').textContent = foot;
    }
    drawProfile(spots);
    if (document.activeElement !== slider || playing) slider.value = String(i);
    slider.setAttribute('aria-valuetext', `${(f * k.step / 1000).toFixed(1)} km, ${Math.round(lead().speed[i])} km/h`);
  }

  function tick(now) {
    frame = 0;
    if (gone) return;
    if (!container.contains(view) && !container.contains(profile)) { stopTrack(); return; }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      time += dt * state.rate;
      // Riding along starts the next lap, after a moment to read the final gap
      if (state.ride ? time >= longest() + (places ? 1.5 * state.rate : 0) : time >= longest()) { time = state.ride ? 0 : longest(); if (!state.ride) setPlaying(false); }
      dirty = true;
    }
    const goal = state.ride ? 1 : 0;
    if (cam.ride !== goal) { cam.ride = calm ? goal : clamp(cam.ride + Math.sign(goal - cam.ride) * dt / 1.3, 0, 1); dirty = true; }
    const swaying = paint && !calm && !cam.turned && !state.ride;
    if (swaying) { cam.sway += dt; dirty = true; }
    if (dirty) { dirty = false; draw(); }
    if (visible && (playing || swaying || cam.ride !== goal)) wake();
  }
  const wake = () => { if (!frame && !gone) { if (performance.now() - last > 200) last = performance.now(); frame = requestAnimationFrame(tick); } };
  const redraw = () => { dirty = true; wake(); };
  const setPlaying = on => {
    playing = on;
    if (on && time >= longest() - 0.05) time = 0;
    play.textContent = on ? 'Pause' : 'Play lap';
    redraw();
  };

  const press = () => {
    if (!paint) return;
    const button = (what, value, label, on) => `<button type="button" data-${what}="${value}" aria-pressed="${on}">${label}</button>`;
    $('.tk-camera').innerHTML = button('ride', '', 'Whole track', !state.ride) + (cars.length > 1
      ? cars.map((c, i) => button('ride', i, `Ride with ${esc(c.code)}`, Boolean(state.ride) && lead() === c)).join('')
      : button('ride', 0, 'Ride along', Boolean(state.ride)));
    const color = state.color === 'faster' && !places ? 'speed' : state.color;
    $('.tk-colors').innerHTML = [...(places ? [['faster', 'Who’s faster']] : []), ['speed', 'Speed'], ['height', 'Height']].map(([v, l]) => button('color', v, l, color === v)).join('');
    stage.classList.toggle('is-riding', Boolean(state.ride));
    $('.tk-key').innerHTML = color === 'faster'
      ? cars.map(c => `<span class="tk-dot" style="--team:${c.color}">${esc(c.code)}</span>`).join('') + `<span class="tk-dot" style="--team:${EVEN_COLOR}">Even</span>`
      : `<span>${color === 'height' ? 'Lowest' : Math.round(lowest)}</span><i style="background:linear-gradient(to right, ${RAMP.map(css).join(',')})"></i><span>${color === 'height' ? 'Highest' : `${Math.round(top)} km/h`}</span>`;
  };

  /** After a change of laps, colours or the car being followed */
  const restyle = () => {
    facts = factsOf(k, lead().speed);
    top = lead().speed[facts.fast]; lowest = lead().speed[facts.slow];
    colors = colorsOf();
    if (paint) track = paint.mesh(trackMesh(k, colors), track);
    $('.tk-top-speed').textContent = Math.round(top);
    $('.tk-low-speed').textContent = Math.round(lowest);
    const where = (word, value) => {
      const text = [cars.length > 1 && lead().code, value && `${word} corner ${value}`].filter(Boolean).join(', ');
      return text && text[0].toUpperCase() + text.slice(1);
    };
    $('.tk-top-where').textContent = where('before', facts.next(facts.fast));
    $('.tk-low-where').textContent = where('in', facts.near(facts.slow));
    press();
    redraw();
  };

  const note = () => {
    const taller = state.hills === 1 ? 'Hills have their real height; the road and cars are drawn larger.' : `To make them easier to see, hills are drawn ${state.hills} times taller (${ridingHills(state.hills).toFixed(1)} times when riding along), and the road and cars larger.`;
    const laps = cars[0] === saved
      ? `The lap is ${esc(saved.name)}’s fastest in ${k.year} qualifying, ${formatLapTime(saved.time)}.`
      : places ? 'Both laps start at the same moment. The cars’ recorded positions aren’t exact enough to show who took which line, so they drive side by side: compare speed, braking and gap instead. With about four readings a second, gaps along the way are approximate, most of all in slow corners. Lap times are exact.' : '';
    $('.tk-note').innerHTML = `${laps} Shape and heights come from the cars’ own positions. ${taller}`;
  };

  /** Puts one or two laps on the track */
  const setCars = next => {
    cars = next;
    places = cars.length > 1 ? placesOf(k, cars) : null;
    time = Math.min(time, longest());
    if (places && !state.chosen) state.color = 'faster';
    if (paint) {
      models = cars.map((c, i) => paint.mesh(carMesh(hex(c.color)), models[i]));
      $('.tk-hud').innerHTML = cars.map(c => `<div class="tk-car" style="--team:${c.color}"><strong>${esc(c.code)}</strong><b></b><span>km/h</span><span></span>${c.brake ? '<span class="tk-foot"></span>' : ''}</div>`).join('') + '<div class="tk-time"></div>';
    }
    const box = $('.tk-places');
    box.innerHTML = '';
    if (places) {
      const diff = cars[1].time - cars[0].time, best = [...places].sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain)).filter(p => Math.abs(p.gain) >= EVEN).slice(0, 6);
      const start = best[0], fast = cars[diff >= 0 ? 0 : 1];
      const sentence = Math.abs(diff) < 0.0005 && !start ? 'This is the same lap twice. Pick another driver or lap.'
        : `${Math.abs(diff) < 0.0005 ? 'Both laps took exactly as long.' : `<strong>${esc(fast.code)}</strong> was ${Math.abs(diff).toFixed(3)}s faster.`}${start ? ` The biggest difference was ${start.name.startsWith('corner') ? 'in' : start.name.startsWith('the') ? 'on' : 'from'} ${start.name}, where <strong>${esc(cars[start.gain > 0 ? 0 : 1].code)}</strong> gained ${Math.abs(start.gain).toFixed(2)}s.` : ''}`;
      box.innerHTML = `
        <h4>Where the time was won</h4>
        <p>${sentence}${best.length ? ` Speeds are ${esc(cars[0].code)} first, then ${esc(cars[1].code)}. Pick a place to watch it.` : ''}</p>
        <div class="tk-place-list">${best.map(p => {
          const c = cars[p.gain > 0 ? 0 : 1];
          return `<button type="button" data-from="${p.from}" style="--team:${c.color}">
            <strong>${p.name[0].toUpperCase() + p.name.slice(1)}</strong>
            <span>${esc(c.code)} gained ${Math.abs(p.gain).toFixed(2)}s</span>
            <small>Slowest point: ${p.slowest.join(' and ')} km/h</small>
            <small>Top speed: ${p.fastest.join(' and ')} km/h</small></button>`;
        }).join('')}</div>`;
    }
    restyle();
    note();
  };

  // ── Choosing the laps ──
  const picks = $('.tk-picks');
  const lapsOf = {};
  let asked = 0;
  const say = (text, retry) => {
    const line = picks.querySelector('.tk-status');
    if (line) line.innerHTML = text ? `${text}${retry ? ' <button type="button" data-retry>Try again</button>' : ''}` : '';
  };
  const failed = what => (isApiLocked() ? 'OpenF1 pauses its free data while an F1 session is running, so only the saved lap is shown.' : what);

  async function choose() {
    const id = ++asked, old = () => gone || id !== asked;
    if (!sessions.length) return;
    const session = sessions.find(s => s.key === state.session) || sessions.find(s => s.name === 'Qualifying') || sessions.at(-1);
    state.session = session.key;
    if (!lapsOf[session.key]) {
      picks.innerHTML = sessionPick() + '<p class="tk-status" role="status">Loading the laps…</p>';
      const laps = await getLaps({ session_key: session.key }).catch(() => []);
      if (old()) return;
      if (laps?.length) lapsOf[session.key] = laps;
    }
    const laps = lapsOf[session.key] || [];
    const resultOf = dn => (session.results || []).find(e => e.driver_number === dn);
    const own = new Map([...new Set(laps.map(l => l.driver_number))].map(dn => [dn, usableLaps(laps, dn)]).filter(([, list]) => list.length));
    if (!own.size) { say(failed('The laps of this session couldn’t be loaded.'), !isApiLocked()); setCars([saved]); return; }
    const best = new Map([...own].map(([dn, list]) => [dn, bestLap(list, resultOf(dn))]));
    // In qualifying order where there is one, otherwise by fastest lap
    const place = dn => (/Quali|Shootout/.test(session.name) && resultOf(dn)?.position) || 99;
    const order = [...own.keys()].sort((a, b) => place(a) - place(b) || best.get(a).lap_duration - best.get(b).lap_duration);
    if (!own.has(state.a?.dn)) state.a = { dn: order[0], any: true };
    if (!state.b || (state.b.dn && !own.has(state.b.dn))) state.b = { dn: order.find(dn => dn !== state.a.dn) || 0, any: true };
    const codeOf = dn => driverMap.get(dn)?.name_acronym || `#${dn}`;
    const lapOf = p => own.get(p.dn).find(l => l.lap_number === p.lap) || best.get(p.dn);
    const sidesNow = () => {
      const sides = [state.a, state.b].filter(p => p.dn).map(p => ({ lap: lapOf(p), code: codeOf(p.dn), color: getTeamColor(driverMap.get(p.dn)?.team_colour) }));
      if (sides[1]) {
        [sides[0].color, sides[1].color] = pairColors(sides[0].color, sides[1].color);
        if (state.a.dn === state.b.dn) for (const p of sides) p.code = `Lap ${p.lap.lap_number}`;
      }
      return sides;
    };
    let sides = sidesNow();
    const picker = (key, label) => {
      const p = state[key], list = own.get(p.dn) || [], side = sides[key === 'a' ? 0 : 1];
      return `<div class="tl-pick" style="--team:${side?.color || 'var(--line)'}">
        <select data-driver="${key}" aria-label="${label} driver">${key === 'b' ? `<option value="0"${p.dn ? '' : ' selected'}>No second car</option>` : ''}${order.map(dn => `<option value="${dn}"${dn === p.dn ? ' selected' : ''}>${esc(driverMap.get(dn)?.full_name || `#${dn}`)}</option>`).join('')}</select>
        <select data-lap="${key}" aria-label="${label} lap"${list.length ? '' : ' disabled'}>${list.map(l => `<option value="${l.lap_number}"${l === lapOf(p) ? ' selected' : ''}>L${l.lap_number}: ${formatLapTime(l.lap_duration)}${l === best.get(p.dn) ? ' (best)' : ''}</option>`).join('')}</select>
      </div>`;
    };
    const drawPicks = text => { picks.innerHTML = `${sessionPick()}${picker('a', 'First')}${picker('b', 'Second')}<p class="tk-status" role="status">${text}</p>`; };
    drawPicks(`Loading ${sides.length > 1 ? 'both laps' : 'the lap'}…`);
    // null: the readings came but have a hole in them; undefined: they didn't come at all
    const traceOf = lap => {
      const from = Date.parse(lap.date_start);
      return getCarData(session.key, lap.driver_number, new Date(from - 700), new Date(from + lap.lap_duration * 1000 + 700)).then(rows => (rows?.length ? buildTrace(lap, rows) : undefined)).catch(() => undefined);
    };
    const traces = await Promise.all(sides.map(p => traceOf(p.lap)));
    if (old()) return;

    // Some laps have holes in their readings. Unless this very lap was asked for, take the next best one:
    // another lap of this driver that was about as fast, or else the next driver
    const swaps = [];
    for (const [i, p] of [state.a, state.b].filter(q => q.dn).entries()) {
      if (traces[i] !== null || p.lap) continue;
      const wrong = p.dn, first = best.get(wrong), other = i ? state.a.dn : state.b.dn;
      const quick = [...own.get(wrong)].sort((a, b) => a.lap_duration - b.lap_duration).filter(l => l !== first && l.lap_duration < first.lap_duration * 1.007).slice(0, 2);
      const others = p.any ? order.slice(order.indexOf(wrong) + 1).filter(dn => dn !== other).slice(0, 3).map(dn => best.get(dn)) : [];
      for (const lap of [...quick, ...others]) {
        traces[i] = await traceOf(lap);
        if (old()) return;
        if (traces[i] === undefined) break;
        if (!traces[i]) continue;
        p.dn = lap.driver_number; p.lap = lap.lap_number;
        swaps.push(`The readings of ${esc(codeOf(wrong))}’s best lap have a hole in them, so ${p.dn === wrong ? `lap ${lap.lap_number}, ${formatLapTime(lap.lap_duration)},` : esc(codeOf(p.dn))} is shown instead.`);
        break;
      }
    }
    sides = sidesNow();
    const missing = sides.filter((_, i) => !traces[i]);
    drawPicks('');
    if (missing.length) say(failed(`There are no complete readings for ${missing.map(p => esc(p.code)).join(' and ')} on this lap. Pick another lap, or try again in a minute.`), !isApiLocked());
    else say(swaps.join(' '));
    if (traces.length > 1 && !missing.length) traces.splice(0, 2, ...lineUp(traces, sides.map(p => p.lap)));
    const ready = sides.map((p, i) => traces[i] && carOn(k, traces[i], { code: p.code, color: p.color, time: p.lap.lap_duration })).filter(Boolean);
    setCars(ready.length ? ready : [saved]);
  }
  const sessionPick = () => (sessions.length > 1 ? `<select data-session aria-label="Session">${sessions.map(s => `<option value="${esc(s.key)}"${s.key === state.session ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : '');
  picks.addEventListener('change', e => {
    const { driver, lap, session } = e.target.dataset, value = Number(e.target.value);
    if (driver) state[driver] = { dn: value };
    else if (lap) state[lap].lap = value;
    else if (session !== undefined) {
      state.session = sessions.find(s => String(s.key) === e.target.value).key;
      state.a = state.b = null;
    }
    const kept = driver ? `[data-driver="${driver}"]` : lap ? `[data-lap="${lap}"]` : '[data-session]';
    const refocus = () => { if (!gone && (document.activeElement === document.body || !document.activeElement)) picks.querySelector(kept)?.focus({ preventScroll: true }); };
    choose().then(refocus);
    refocus();
  });
  picks.addEventListener('click', e => { if (e.target.closest('[data-retry]')) choose(); });

  $('.tk-places').addEventListener('click', e => {
    const b = e.target.closest('[data-from]');
    if (!b) return;
    time = Math.max(0, timeAt(lead(), Number(b.dataset.from)) - 1.5);
    setPlaying(true);
    stage.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  });
  $('.tk-set').addEventListener('change', e => {
    const what = e.target.dataset.set;
    state[what] = what === 'corners' ? e.target.checked : Number(e.target.value);
    note();
    redraw();
  });

  play.addEventListener('click', () => setPlaying(!playing));
  slider.addEventListener('input', () => { time = lead().t[Number(slider.value)]; redraw(); });
  const watcher = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) redraw(); });
  const sizes = new ResizeObserver(redraw);
  sizes.observe(profile);
  const onFull = () => { stage.classList.toggle('is-full', document.fullscreenElement === stage); redraw(); };

  if (paint) {
    watcher.observe(stage);
    sizes.observe(view);
    stage.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const { ride, color } = b.dataset;
      if (ride !== undefined) {
        const before = lead();
        state.ride = ride !== '';
        if (state.ride) { state.follow = Number(ride); if (!playing) setPlaying(true); }
        lead() === before ? press() : restyle();
        redraw();
      }
      if (color) { state.color = color; state.chosen = true; restyle(); }
      // The buttons were drawn anew: keep the keyboard where it was
      if (ride !== undefined || color) stage.querySelector(color ? `[data-color="${color}"]` : `[data-ride="${ride}"]`)?.focus({ preventScroll: true });
      if (b.dataset.zoom) zoomBy(Number(b.dataset.zoom));
      if ('full' in b.dataset) document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen().catch(() => {});
    });
    if (!stage.requestFullscreen) $('[data-full]').remove();
    document.addEventListener('fullscreenchange', onFull);

    const zoomBy = q => { cam.zoom = clamp(cam.zoom * q, 0.2, 1.6); redraw(); };
    const turn = (dx, dy) => {
      if (state.ride) return;
      if (!cam.turned) { cam.yaw += Math.sin(cam.sway * 0.25) * 0.3; cam.turned = true; } // go on from where the slow turning left it
      cam.yaw -= dx; cam.pitch = clamp(cam.pitch + dy, 0.12, 1.5);
      redraw();
    };
    const fingers = new Map();
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
    view.addEventListener('pointerdown', e => { fingers.set(e.pointerId, [e.clientX, e.clientY]); view.setPointerCapture(e.pointerId); });
    view.addEventListener('pointermove', e => {
      const from = fingers.get(e.pointerId);
      if (!from) return;
      const before = fingers.size === 2 ? spread() : 0;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (before) zoomBy(before / (spread() || 1));
      else turn((e.clientX - from[0]) * 0.006, (e.clientY - from[1]) * 0.005);
    });
    for (const type of ['pointerup', 'pointercancel']) view.addEventListener(type, e => fingers.delete(e.pointerId));
    // The page keeps scrolling normally: the wheel only zooms in full screen, or with Ctrl
    view.addEventListener('wheel', e => { if (e.ctrlKey || document.fullscreenElement === stage) { e.preventDefault(); zoomBy(Math.exp(e.deltaY * 0.0012)); } }, { passive: false });
    view.addEventListener('keydown', e => {
      const move = { ArrowLeft: [-0.08, 0], ArrowRight: [0.08, 0], ArrowUp: [0, 0.06], ArrowDown: [0, -0.06] }[e.key];
      if (move) turn(...move);
      else if (e.key === '+' || e.key === '=') zoomBy(0.85);
      else if (e.key === '-') zoomBy(1.18);
      else if (e.key === ' ') setPlaying(!playing);
      else return;
      e.preventDefault();
    });
    view.addEventListener('webglcontextlost', () => { if (!gone) stopTrack(); });
  }

  stop = () => {
    gone = true;
    cancelAnimationFrame(frame);
    watcher.disconnect(); sizes.disconnect();
    document.removeEventListener('fullscreenchange', onFull);
    paint?.gl.getExtension('WEBGL_lose_context')?.loseContext(); // browsers only keep a few of these
  };
  setCars([saved]);
  choose();
}
