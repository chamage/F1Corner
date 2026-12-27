// Turns Jolpica's database export into one small file per race: lap times and places since 1996,
// pit stops since 2011. Asking the live API takes a dozen or more requests per race.
// Old races don't change, so the scheduled job (.github/workflows/season-data.yml) does this once
// and skips it while data/old/laps has files. Delete that folder to build it again.
//
//   node scripts/build-old-laps.mjs            downloads the export (15 MB) to a temporary folder
//   node scripts/build-old-laps.mjs <folder>   uses an export that is already unzipped there
//
// Source: Jolpica-F1 (https://github.com/jolpica/jolpica-f1), CC BY-NC-SA 4.0
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const OUT = `${process.env.OUT_DIR || 'data'}/old/laps`;
const FIRST = 1996, LAST = 2022;

async function downloadExport() {
  const headers = { 'User-Agent': 'season-file-builder/1.0' };
  const info = await (await fetch('https://api.jolpi.ca/data/dumps/download/', { headers })).json();
  const dump = info.delayed_dumps.csv; // the one that is free for non-commercial use
  const zip = Buffer.from(await (await fetch(dump.download_url, { headers })).arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== dump.file_hash) throw new Error('the download is damaged');
  const folder = await mkdtemp(join(tmpdir(), 'jolpica-'));
  await writeFile(join(folder, 'export.zip'), zip);
  execFileSync('unzip', ['-q', 'export.zip'], { cwd: folder });
  return folder;
}

let FOLDER = process.argv[2];
if (!FOLDER) {
  if ((await readdir(OUT).catch(() => [])).length) {
    console.info('Laps of older races are already there');
    process.exit(0);
  }
  try {
    FOLDER = await downloadExport();
  } catch (err) {
    console.warn(`Laps of older races skipped, trying again next run: ${err.message}`);
    process.exit(0);
  }
}

/** Splits one csv line; quoted fields may hold commas */
const split = line => (line.includes('"')
  ? [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1]?.replace(/""/g, '"') ?? m[2] ?? '')
  : line.split(','));

async function* rows(table) {
  let names = null;
  for await (const line of createInterface({ input: createReadStream(`${FOLDER}/formula_one_${table}.csv`), crlfDelay: Infinity })) {
    if (!names) { names = split(line); continue; }
    const cells = split(line);
    yield Object.fromEntries(names.map((n, i) => [n, cells[i]]));
  }
}

const mapOf = async (table, pick) => {
  const map = new Map();
  for await (const row of rows(table)) {
    const value = pick(row);
    if (value !== undefined) map.set(row.id, value);
  }
  return map;
};
/** "00:01:16.29" -> 76290 */
const ms = time => {
  if (!time) return null;
  const [h, m, s] = time.split(':').map(Number);
  return Math.round((h * 3600 + m * 60 + s) * 1000);
};

const years = await mapOf('season', r => (Number(r.year) >= FIRST && Number(r.year) <= LAST ? Number(r.year) : undefined));
const rounds = await mapOf('round', r => (years.has(r.season_id) && r.is_cancelled !== 't' ? `${years.get(r.season_id)}_${r.number}` : undefined));
const sessions = await mapOf('session', r => (r.type === 'R' ? rounds.get(r.round_id) : undefined));
const cars = await mapOf('roundentry', r => (rounds.has(r.round_id) ? Number(r.car_number) : undefined));
const entries = await mapOf('sessionentry', r => (sessions.has(r.session_id) ? { race: sessions.get(r.session_id), car: cars.get(r.round_entry_id) } : undefined));

const races = new Map(); // "2019_5" -> { laps: { car: [[lap, ms, place]] }, pits: [[car, lap, ms]] }
const raceOf = key => races.get(key) || races.set(key, { laps: {}, pits: [] }).get(key);
const lapNumbers = new Map();
for await (const r of rows('lap')) {
  const entry = entries.get(r.session_entry_id);
  if (!entry || !r.number) continue;
  lapNumbers.set(r.id, Number(r.number));
  if (r.time && r.position) (raceOf(entry.race).laps[entry.car] ||= []).push([Number(r.number), ms(r.time), Number(r.position)]);
}
for await (const r of rows('pitstop')) {
  const entry = entries.get(r.session_entry_id);
  if (entry && lapNumbers.has(r.lap_id)) raceOf(entry.race).pits.push([entry.car, lapNumbers.get(r.lap_id), ms(r.duration)]);
}

await mkdir(OUT, { recursive: true });
let count = 0, bytes = 0;
for (const [key, race] of races) {
  // Laps 1, 2, 3… in order, so the lap number itself needn't be stored; null where one is missing
  const laps = {};
  for (const [car, list] of Object.entries(race.laps)) {
    const times = [], places = [];
    for (const [lap, time, place] of list) { times[lap - 1] = time; places[lap - 1] = place; }
    laps[car] = [Array.from(times, t => t ?? null), Array.from(places, p => p ?? null)];
  }
  if (!Object.keys(laps).length) continue;
  const text = `${JSON.stringify({ laps, pits: race.pits.sort((a, b) => a[1] - b[1] || a[0] - b[0]) })}\n`;
  await writeFile(`${OUT}/${key}.json`, text);
  count++; bytes += text.length;
}
console.info(`${count} races, ${(bytes / 1e6).toFixed(1)} MB`);
