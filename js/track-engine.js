// =============================================
// PITCORNER — Guess the track: the rules
// Which circuits can come up, how close a guess is, and how much of the lap is shown.
// data/track-days.json is made by scripts/build-daily.mjs:
//   { start: first day, lengths: { circuit: metres }, days: ["circuit|where the piece starts|degrees turned", ...] }, days scrambled.
// =============================================

import { unhide } from './daily-engine.js';

export const TRACK_GUESSES = 5;
/** Share of the lap on show after 0, 1, 2... wrong guesses */
export const SHOWN = [0.3, 0.45, 0.6, 0.8, 1];

// circuit_key: [name, country, latitude, longitude]. A new circuit joins the game once it has a line here.
export const PLACES = {
  2: ['Silverstone', 'gb', 52.07, -1.02], 4: ['Hungaroring', 'hu', 47.58, 19.25], 6: ['Imola', 'it', 44.34, 11.72], 7: ['Spa-Francorchamps', 'be', 50.44, 5.97],
  9: ['Austin', 'us', 30.13, -97.64], 10: ['Melbourne', 'au', -37.85, 144.97], 12: ['Kuala Lumpur', 'my', 2.76, 101.74], 14: ['Interlagos', 'br', -23.7, -46.7],
  15: ['Barcelona', 'es', 41.57, 2.26], 19: ['Red Bull Ring', 'at', 47.22, 14.76], 22: ['Monaco', 'mc', 43.73, 7.42], 23: ['Montreal', 'ca', 45.5, -73.52],
  39: ['Monza', 'it', 45.62, 9.29], 46: ['Suzuka', 'jp', 34.84, 136.54], 49: ['Shanghai', 'cn', 31.34, 121.22], 55: ['Zandvoort', 'nl', 52.39, 4.54],
  61: ['Singapore', 'sg', 1.29, 103.86], 63: ['Sakhir', 'bh', 26.03, 50.51], 65: ['Mexico City', 'mx', 19.4, -99.09], 70: ['Yas Marina', 'ae', 24.47, 54.6],
  144: ['Baku', 'az', 40.37, 49.85], 149: ['Jeddah', 'sa', 21.63, 39.1], 150: ['Lusail', 'qa', 25.49, 51.45], 151: ['Miami', 'us', 25.96, -80.24],
  152: ['Las Vegas', 'us', 36.11, -115.17], 153: ['Madrid', 'es', 40.47, -3.62]
};

export function readDay(text) {
  if (!text) return null;
  const [circuit, from, turn] = unhide(text).split('|').map(Number);
  return { circuit, from, turn };
}

const rad = deg => (deg * Math.PI) / 180;

/** How a guess compares: [{ id, hit: 'yes' | 'near' | 'no', value, way }]. For the distance, way is the direction in degrees. */
export function compareTracks(lengths, guess, answer) {
  const [, countryA, latA, lonA] = PLACES[guess], [, countryB, latB, lonB] = PLACES[answer];
  const [a, b, turn] = [rad(latA), rad(latB), rad(lonB - lonA)];
  const km = 6371 * 2 * Math.asin(Math.sqrt(Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(turn / 2) ** 2));
  const way = (Math.atan2(Math.sin(turn) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(turn)) * 180 / Math.PI + 360) % 360;
  const right = Number(guess) === Number(answer), longer = lengths[answer] - lengths[guess];
  return [
    { id: 'country', hit: countryA === countryB ? 'yes' : 'no', value: countryA },
    { id: 'distance', hit: right ? 'yes' : km <= 1500 ? 'near' : 'no', value: km < 100 ? Math.round(km) : Math.round(km / 10) * 10, way: right ? null : way },
    { id: 'length', hit: right ? 'yes' : Math.abs(longer) <= 300 ? 'near' : 'no', value: lengths[guess], way: right ? 0 : Math.sign(longer) }
  ];
}

export const directionOf = way => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(way / 45) % 8];

/**
 * Part of a circuit's line, turned so it can't be recognised by how it usually lies.
 * @param o from data/tracks/outlines.json; from, share: 0 to 1 of the lap
 * @returns { d: path, box: [x, y, width, height] around the whole circuit }
 */
export function pieceOf(o, { from = 0, share = 1, turn = 0 }) {
  const c = Math.cos(rad(turn)), s = Math.sin(rad(turn));
  const points = o.d.slice(1, -1).split('L').map(p => p.split(' ').map(Number)).map(([x, y]) => [x * c - y * s, x * s + y * c]);
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]), left = Math.min(...xs), top = Math.min(...ys);
  const box = [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
  const say = list => list.map(p => p.map(v => Math.round(v * 10) / 10).join(' ')).join('L');
  if (share >= 1) return { d: `M${say(points)}Z`, box };
  const loop = [...points, points[0]], ends = [0];
  for (let i = 1; i < loop.length; i++) ends.push(ends[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]));
  const total = ends.at(-1);
  const at = where => {
    const i = Math.max(1, ends.findIndex(e => e >= where)), part = (where - ends[i - 1]) / (ends[i] - ends[i - 1] || 1);
    return [0, 1].map(k => loop[i - 1][k] + (loop[i][k] - loop[i - 1][k]) * part);
  };
  const start = from * total, stop = start + share * total, line = [at(start)];
  for (const lap of [0, total]) loop.slice(0, -1).forEach((p, i) => { if (ends[i] + lap > start && ends[i] + lap < stop) line.push(p); });
  line.push(at(stop % total));
  return { d: `M${say(line)}`, box };
}
