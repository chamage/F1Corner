// Prepares one small file per season from 1950 to 2022, so visitors don't hit Jolpica's request limit.
// These seasons don't change any more, so each one is downloaded once. The scheduled job
// (.github/workflows/season-data.yml) runs this too, but has nothing to do once all files exist.
//
//   node scripts/build-old-seasons.mjs             seasons without a file
//   node scripts/build-old-seasons.mjs 1988 1994   fetch these again
//
// Source: Jolpica-F1 (https://github.com/jolpica/jolpica-f1), CC BY-NC-SA 4.0
import { mkdir, access, writeFile } from 'node:fs/promises';
import { FIRST_OLD_SEASON, LAST_OLD_SEASON, packSeason } from '../js/old-seasons.js';

const OUT = `${process.env.OUT_DIR || 'data'}/old`;
const TIME_LIMIT = (Number(process.env.MAX_MINUTES) || 10) * 60 * 1000;
const PAUSE = Number(process.env.PAUSE_MS) || 400; // at most 4 requests a second and 500 an hour are allowed
const API = 'https://api.jolpi.ca/ergast/f1';
const started = Date.now();
const timeLeft = () => TIME_LIMIT - (Date.now() - started);
const wait = ms => new Promise(r => setTimeout(r, ms));

class OutOfTime extends Error {}
let requests = 0;

async function get(path) {
  for (let attempt = 0; ; attempt++) {
    await wait(PAUSE);
    if (timeLeft() < 0) throw new OutOfTime();
    requests++;
    const r = await fetch(`${API}/${path}`, { headers: { 'User-Agent': 'season-file-builder/1.0' } }).catch(err => ({ ok: false, status: err.message }));
    if (r.ok) return (await r.json()).MRData;
    if (r.status !== 429 && attempt >= 3) throw new Error(`${r.status} for ${path}`);
    const pause = r.status === 429 ? (Number(r.headers.get('retry-after')) || 60) * 1000 + 1000 : 3000 * (attempt + 1);
    if (pause > timeLeft()) throw new OutOfTime();
    await wait(pause);
  }
}

/** Every page of a result list. Throws when rows are missing, so a half season is never saved. */
async function getRaces(year, endpoint, list) {
  const races = [];
  let total = 1, rows = 0;
  for (let offset = 0; offset < total; offset += 100) {
    const data = await get(`${year}/${endpoint}.json?limit=100&offset=${offset}`);
    total = Number(data.total);
    races.push(...data.RaceTable.Races);
  }
  for (const race of races) rows += race[list]?.length || 0;
  if (rows !== total) throw new Error(`${year} ${endpoint}: ${rows} of ${total} rows`);
  return races;
}

async function getStandings(year, endpoint, list) {
  const rows = [];
  let total = 1;
  // 1952 and 1953 have more than 100 drivers
  for (let offset = 0; offset < total; offset += 100) {
    const data = await get(`${year}/${endpoint}.json?limit=100&offset=${offset}`);
    total = Number(data.total);
    rows.push(...(data.StandingsTable.StandingsLists[0]?.[list] || []));
  }
  if (rows.length !== total) throw new Error(`${year} ${endpoint}: ${rows.length} of ${total} rows`);
  return rows;
}

const place = r => ({ position: parseInt(r.position, 10) || null, points: parseFloat(r.points) || 0 });

async function download(year) {
  const schedule = (await get(`${year}.json?limit=100`)).RaceTable.Races;
  const results = await getRaces(year, 'results', 'Results');
  const qualifying = await getRaces(year, 'qualifying', 'QualifyingResults');
  const sprints = year >= 2021 ? await getRaces(year, 'sprint', 'SprintResults') : [];
  const drivers = await getStandings(year, 'driverStandings', 'DriverStandings');
  const teams = year >= 1958 ? await getStandings(year, 'constructorStandings', 'ConstructorStandings') : [];
  const withResults = new Set(results.map(r => r.round)).size;
  if (!schedule.length || withResults !== schedule.length || !drivers.length) throw new Error(`${year}: results for ${withResults} of ${schedule.length} races`);
  return packSeason(year, { schedule, results, qualifying, sprints }, {
    drivers: drivers.map(r => ({ full_name: `${r.Driver.givenName} ${r.Driver.familyName}`, ...place(r) })),
    constructors: teams.map(r => ({ team_name: r.Constructor.name, ...place(r) }))
  });
}

await mkdir(OUT, { recursive: true });
const asked = process.argv.slice(2).map(Number).filter(y => y >= FIRST_OLD_SEASON && y <= LAST_OLD_SEASON);
const years = asked;
if (!asked.length) {
  for (let y = LAST_OLD_SEASON; y >= FIRST_OLD_SEASON; y--) {
    if (!await access(`${OUT}/${y}.json`).then(() => true, () => false)) years.push(y);
  }
}
let saved = 0;
for (const year of years) {
  try {
    const season = await download(year);
    await writeFile(`${OUT}/${year}.json`, `${JSON.stringify(season)}\n`);
    saved++;
    console.info(`${year}: ${season.races.length} races`);
  } catch (err) {
    if (err instanceof OutOfTime) { console.info(`${year}: out of time, continuing next run`); break; }
    console.warn(`${year} skipped: ${err.message}`);
  }
}
console.info(`${saved} of ${years.length} missing seasons saved, ${requests} requests, ${Math.round((Date.now() - started) / 1000)}s`);
