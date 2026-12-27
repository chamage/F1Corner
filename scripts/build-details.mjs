// Saves the details of every finished session since 2023 (see js/session-details.js), one file each,
// so race pages open without waiting for OpenF1, also while it is locked during a live session.
// Runs after build-data.mjs, whose season files say which sessions exist. Everything is fetched once.
// data/details/index.json: { sessions: [saved], without: [sessions OpenF1 has no laps for] }
//
//   node scripts/build-details.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { lastGaps, packRows } from '../js/session-details.js';

const DATA = process.env.OUT_DIR || 'data';
const OUT = `${DATA}/details`;
const TIME_LIMIT = (Number(process.env.MAX_MINUTES) || 10) * 60 * 1000;
const PAUSE = 2200; // OpenF1 allows 30 requests a minute
const FIRST_YEAR = 2023;
const DAY = 24 * 60 * 60 * 1000;
// Asked once per weekend. Places over time are only shown for races.
const ENDPOINTS = ['drivers', 'stints', 'pit', 'overtakes', 'race_control', 'weather', 'session_result', 'starting_grid', 'position', 'laps'];

const started = Date.now();
const timeLeft = () => TIME_LIMIT - (Date.now() - started);
const wait = ms => new Promise(r => setTimeout(r, ms));
const isRace = s => ['Race', 'Sprint'].includes(s.session_name);
class OutOfTime extends Error {}

let nextAt = 0;
async function get(endpoint, query) {
  for (let attempt = 0; ; attempt++) {
    await wait(Math.max(0, nextAt - Date.now()));
    if (timeLeft() < 0) throw new OutOfTime();
    nextAt = Date.now() + PAUSE;
    const r = await fetch(`https://api.openf1.org/v1/${endpoint}?${query}`, { headers: { 'User-Agent': 'season-file-builder/1.0' } }).catch(err => ({ ok: false, status: err.message }));
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows)) return rows;
      throw new Error(`${endpoint}: ${rows?.detail || 'unexpected answer'}`); // locked during a live session
    }
    if (r.status === 404) return []; // OpenF1's way of saying "no rows"
    if (attempt >= 4) throw new Error(`${r.status} for ${endpoint}?${query}`);
    nextAt = Date.now() + (r.status === 429 ? (Number(r.headers.get('retry-after')) || 20) * 1000 : 4000 * (attempt + 1));
  }
}

const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } };
await mkdir(OUT, { recursive: true });
const index = await readJson(`${OUT}/index.json`, { sessions: [], without: [] });
const known = new Set([...index.sessions, ...index.without]);

// Newest weekends first
const weekends = [];
for (let year = new Date().getUTCFullYear(); year >= FIRST_YEAR; year--) {
  const byMeeting = new Map();
  for (const s of (await readJson(`${DATA}/season-${year}.json`, null))?.sessions || []) {
    if (!s.is_cancelled) (byMeeting.get(s.meeting_key) || byMeeting.set(s.meeting_key, []).get(s.meeting_key)).push(s);
  }
  const list = [...byMeeting].map(([key, sessions]) => ({ key, sessions, end: Math.max(...sessions.map(s => new Date(s.date_end).getTime())) }));
  weekends.push(...list.sort((a, b) => b.end - a.end));
}

let saved = 0;
for (const { key, sessions, end } of weekends) {
  // A day later penalties and corrections are in
  if (Date.now() - end < DAY || sessions.every(s => known.has(s.session_key))) continue;
  try {
    const rows = {};
    for (const endpoint of ENDPOINTS) rows[endpoint] = await get(endpoint, `meeting_key=${key}`);
    for (const session of sessions.filter(s => !known.has(s.session_key))) {
      const own = endpoint => rows[endpoint].filter(r => r.session_key === session.session_key);
      if (!own('laps').length || !own('drivers').length) {
        if (Date.now() - end > 14 * DAY) { index.without.push(session.session_key); known.add(session.session_key); }
        continue;
      }
      const file = { session_key: session.session_key, meeting_key: key };
      for (const endpoint of ENDPOINTS) if (endpoint !== 'position' || isRace(session)) file[endpoint] = packRows(own(endpoint));
      if (isRace(session)) file.intervals = packRows(lastGaps(await get('intervals', `session_key=${session.session_key}`)));
      await writeFile(`${OUT}/${session.session_key}.json`, `${JSON.stringify(file)}\n`);
      index.sessions.push(session.session_key);
      known.add(session.session_key);
      saved++;
    }
    index.sessions.sort((a, b) => a - b);
    await writeFile(`${OUT}/index.json`, `${JSON.stringify(index)}\n`);
    console.info(`${sessions[0].circuit_short_name} ${new Date(end).getUTCFullYear()}: done`);
  } catch (err) {
    if (err instanceof OutOfTime) { console.info('out of time, continuing next run'); break; }
    console.warn(`${sessions[0].circuit_short_name} ${new Date(end).getUTCFullYear()} skipped: ${err.message}`);
    if (/lock|live session|restricted/i.test(err.message)) break;
  }
}
console.info(`${saved} sessions saved, ${index.sessions.length} in all, ${Math.round((Date.now() - started) / 1000)}s`);
