// Decides which driver belongs to which day in "Guess the driver" (js/daily.js), some weeks ahead.
//   data/daily.json: { start, days: [driver, ...] }, names lightly scrambled so they can't be read by accident
// Days that are already in the file never change. Runs after build-careers.mjs, needs no network.
//
//   node scripts/build-daily.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { prepare } from '../js/career-stats.js';
import { FIRST_DAY, dayNumber, hide, isFamous, poolOf, unhide } from '../js/daily-engine.js';

const DATA = process.env.OUT_DIR || 'data';
const AHEAD = 60, FILL = 90; // days; adding a month at a time keeps the file from changing every day
const readJson = async file => { try { return JSON.parse(await readFile(`${DATA}/${file}`, 'utf8')); } catch { return null; } };

const careers = prepare(await readJson('careers.json'));
const famous = new Set(careers.drivers.filter(isFamous).map(d => d.key));
const pool = poolOf(careers).map(d => d.key), known = (await readJson('daily.json'))?.days || [];
const days = known.map(unhide), today = dayNumber();

if (days.length < today + AHEAD) {
  while (days.length < today + FILL) {
    // Everyone else has to be due first, except for the last fifth, so the end of a round can't be guessed
    const recent = new Set(days.slice(-Math.floor(pool.length * 0.8)));
    const due = pool.filter(key => !recent.has(key)), known = due.filter(key => famous.has(key)), others = due.filter(key => !famous.has(key));
    // The first week is for getting to know the game
    const free = known.length && (!others.length || days.length < 7 || Math.random() < 0.7) ? known : others;
    days.push(free[Math.floor(Math.random() * free.length)]);
  }
  await writeFile(`${DATA}/daily.json`, `${JSON.stringify({ start: FIRST_DAY, days: days.map(hide) })}\n`);
}
console.info(`${pool.length} drivers to guess, ${days.length - today} days ahead${days.length > known.length ? `, ${days.length - known.length} added` : ''}`);
