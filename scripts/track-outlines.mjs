// Small line drawings of the circuits for the race cards, worked out from data/tracks/{circuit_key}.json.
//   data/tracks/outlines.json   circuit_key -> { w, h, d }: an SVG path, 100 units along its longer side
// Runs after build-tracks.mjs, needs no network. By hand: node scripts/track-outlines.mjs
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Degrees clockwise to the way round each track is usually shown. A new circuit stays north up until it gets a line here.
const TURN = {
  2: 285, 4: 324, 7: 267, 9: 351, 10: 315, 12: 5, 14: 75, 15: 57, 19: 3, 22: 24, 23: 129, 39: 264, 46: 129, 49: 123,
  63: 267, 65: 330, 70: 99, 144: 3, 149: 249, 150: 300, 152: 270, 153: 105
};

/** Leave out points that lie within `near` of the line between their neighbours */
function simplify(points, near) {
  if (points.length < 3) return points;
  const [ax, ay] = points[0], [bx, by] = points.at(-1), length = Math.hypot(bx - ax, by - ay);
  let far = 0, at = 0;
  points.forEach(([x, y], i) => {
    const d = length ? Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length : Math.hypot(x - ax, y - ay);
    if (d > far) [far, at] = [d, i];
  });
  return far <= near ? [points[0], points.at(-1)] : [...simplify(points.slice(0, at + 1), near).slice(0, -1), ...simplify(points.slice(at), near)];
}

export function outline(track, turn = 0) {
  const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180);
  const all = track.x.map((x, i) => [x * c + track.y[i] * s, x * s - track.y[i] * c]);
  const left = Math.min(...all.map(p => p[0])), top = Math.min(...all.map(p => p[1]));
  const width = Math.max(...all.map(p => p[0])) - left, height = Math.max(...all.map(p => p[1])) - top, scale = 100 / Math.max(width, height);
  const points = all.map(([x, y]) => [(x - left) * scale, (y - top) * scale]);
  return {
    w: Math.round(width * scale), h: Math.round(height * scale),
    d: `M${simplify([...points, points[0]], 0.2).slice(0, -1).map(p => p.map(v => Math.round(v * 10) / 10).join(' ')).join('L')}Z`
  };
}

export async function writeOutlines(folder) {
  const list = {};
  for (const file of (await readdir(folder)).filter(f => /^\d+\.json$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b))) {
    const key = parseInt(file);
    list[key] = outline(JSON.parse(await readFile(`${folder}/${file}`, 'utf8')), TURN[key]);
  }
  await writeFile(`${folder}/outlines.json`, `${JSON.stringify(list)}\n`);
  return Object.keys(list).length;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) console.info(`${await writeOutlines(`${process.env.OUT_DIR || 'data'}/tracks`)} outlines`);
