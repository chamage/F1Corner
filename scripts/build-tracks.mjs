// Saves the shape of every circuit raced since 2023, for the 3D track (js/track-view.js):
//   data/tracks/{circuit_key}.json   shape, heights and one fast lap; data/tracks/index.json lists them
// The shape comes from car positions in the newest qualifying (OpenF1), corner numbers from MultiViewer.
// A circuit is done again once there is a qualifying from a newer season, in case its layout changed.
//
//   node scripts/build-tracks.mjs            whatever is missing
//   node scripts/build-tracks.mjs 7 46       only these circuits
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildTrack, speedsOf } from './track-shape.mjs';
import { writeOutlines } from './track-outlines.mjs';

const DATA = process.env.OUT_DIR || 'data';
const OUT = `${DATA}/tracks`;
const TIME_LIMIT = (Number(process.env.MAX_MINUTES) || 15) * 60 * 1000;
const PAUSE = 2200; // OpenF1 allows 30 requests a minute
const LAPS = 5; // of different drivers
const only = process.argv.slice(2);

const started = Date.now();
const wait = ms => new Promise(r => setTimeout(r, ms));
const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } };

let nextAt = 0;
async function get(path) {
  for (let attempt = 0; ; attempt++) {
    await wait(Math.max(0, nextAt - Date.now()));
    nextAt = Date.now() + PAUSE;
    const r = await fetch(`https://api.openf1.org/v1/${path}`, { headers: { 'User-Agent': 'season-file-builder/1.0' } }).catch(err => ({ ok: false, status: err.message }));
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) return rows;
      throw new Error(rows?.detail || 'unexpected answer'); // locked during a live session
    }
    if (r.status === 404) return [];
    if (attempt >= 4) throw new Error(`${r.status} for ${path}`);
    nextAt = Date.now() + (r.status === 429 ? (Number(r.headers.get('retry-after')) || 20) * 1000 : 4000 * (attempt + 1));
  }
}

async function cornersOf(circuit, year) {
  for (let y = year; y >= 2023; y--) {
    const r = await fetch(`https://api.multiviewer.app/api/v1/circuits/${circuit}/${y}`, { headers: { 'User-Agent': 'season-file-builder/1.0' } }).catch(() => null);
    const corners = r?.ok ? (await r.json().catch(() => null))?.corners : null;
    if (corners?.length) return corners;
  }
  return [];
}

// circuit -> its qualifying sessions, newest first
const circuits = new Map();
for (let year = new Date().getUTCFullYear(); year >= 2023; year--) {
  const file = await readJson(`${DATA}/season-${year}.json`, null);
  const list = (file?.sessions || []).filter(s => s.session_name === 'Qualifying' && !s.is_cancelled && new Date(s.date_end) < Date.now() - 3600000);
  for (const s of list.sort((a, b) => new Date(b.date_end) - new Date(a.date_end))) {
    const drivers = file.season?.qualifying?.find(q => q.session_key === s.session_key)?.drivers || [];
    circuits.set(s.circuit_key, [...(circuits.get(s.circuit_key) || []), { ...s, year, drivers }]);
  }
}

await mkdir(OUT, { recursive: true });
const index = await readJson(`${OUT}/index.json`, {}); // circuit -> { year, tried }
for (const [circuit, sessions] of circuits) {
  if (only.length ? !only.includes(String(circuit)) : index[circuit]?.tried >= sessions[0].year) continue;
  if (Date.now() - started > TIME_LIMIT) { console.info('Out of time, the rest follows next run'); break; }
  try {
    for (const s of sessions) {
      if (!only.length && index[circuit]?.year >= s.year) break; // what we have is as good
      const laps = (await get(`laps?session_key=${s.session_key}`)).filter(l => l.lap_duration > 0 && l.date_start && !l.is_pit_out_lap).sort((a, b) => a.lap_duration - b.lap_duration);
      const seen = new Set();
      const best = laps.filter(l => !seen.has(l.driver_number) && seen.add(l.driver_number)).slice(0, LAPS);
      const rows = [];
      let car = null;
      for (const lap of best) {
        const from = new Date(lap.date_start).getTime();
        const at = t => new Date(t).toISOString().slice(0, -1);
        const range = `session_key=${s.session_key}&driver_number=${lap.driver_number}&date>=${at(from - 900)}&date<=${at(from + lap.lap_duration * 1000 + 900)}`;
        rows.push({ lap, location: await get(`location?${range}`) });
        // The lap we show is the fastest one with complete speed readings
        if (!car && (car = speedsOf(lap, await get(`car_data?${range}`)))) rows.unshift(rows.pop());
      }
      const track = buildTrack(rows, car, await cornersOf(circuit, s.year));
      if (!track) { console.info(`${s.circuit_short_name} ${s.year}: positions not good enough`); continue; }
      const shown = rows[0].lap, d = s.drivers.find(x => x.driver_number === shown.driver_number) || {};
      const lap = { driver: d.name_acronym || `#${shown.driver_number}`, name: d.full_name || '', color: d.team_colour || '', time: shown.lap_duration };
      await writeFile(`${OUT}/${circuit}.json`, `${JSON.stringify({ name: s.circuit_short_name, year: s.year, lap, ...track })}\n`);
      index[circuit] = { year: s.year };
      console.info(`${s.circuit_short_name} ${s.year}: ${track.length} m, ${Math.max(...track.z) / 10} m of height, ${track.corners.length} corners`);
      break;
    }
    index[circuit] = { ...index[circuit], tried: sessions[0].year };
  } catch (err) {
    console.warn(`${sessions[0].circuit_short_name}: ${err.message}`); // next run tries again
  }
  await writeFile(`${OUT}/index.json`, `${JSON.stringify(index)}\n`);
}
await writeOutlines(OUT);
