// Decides the puzzles of the daily games some weeks ahead:
//   data/daily.json        Guess the driver (js/daily.js): { start, days: [driver, ...] }
//   data/grids.json        F1 grid (js/grid.js): { start, days: [{ r, c }, ...] }
//   data/links.json        Driver link (js/link.js): { start, days: [[from, to], ...] }
//   data/track-days.json   Guess the track (js/track-game.js): { start, lengths, days: [circuit and piece, ...] }
// Answers are lightly scrambled so they can't be read by accident. Days that are already in a file never change.
// Runs after build-tracks.mjs and build-careers.mjs, needs no network.
//
//   node scripts/build-daily.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { prepare } from '../js/career-stats.js';
import { FIRST_DAY, dayNumber, hide, isFamous, poolOf, unhide } from '../js/daily-engine.js';
import { makeGrid } from '../js/grid-engine.js';
import { makeLink } from '../js/link-engine.js';
import { PLACES, readDay } from '../js/track-engine.js';

const DATA = process.env.OUT_DIR || 'data';
const AHEAD = 60, FILL = 90; // days; adding a month at a time keeps the files from changing every day
const readJson = async file => { try { return JSON.parse(await readFile(`${DATA}/${file}`, 'utf8')); } catch { return null; } };
const today = dayNumber(), pickOf = list => list[Math.floor(Math.random() * list.length)];

/** Adds days to a file with add(days so far) until it reaches far enough, and saves it when something changed */
async function fill(file, add, extra = {}) {
  const saved = await readJson(file), days = [...(saved?.days || [])], before = days.length;
  if (days.length < today + AHEAD) while (days.length < today + FILL) days.push(add(days));
  const text = `${JSON.stringify({ start: FIRST_DAY, ...extra, days })}\n`;
  if (text !== `${JSON.stringify(saved)}\n`) await writeFile(`${DATA}/${file}`, text);
  console.info(`${file}: ${days.length - today} days ahead${days.length > before ? `, ${days.length - before} added` : ''}`);
}

const careers = prepare(await readJson('careers.json'));
const famous = new Set(careers.drivers.filter(isFamous).map(d => d.key)), pool = poolOf(careers).map(d => d.key);
await fill('daily.json', days => {
  // Everyone else has to be due first, except for the last fifth, so the end of a round can't be guessed
  const recent = new Set(days.slice(-Math.floor(pool.length * 0.8)).map(unhide));
  const due = pool.filter(key => !recent.has(key)), known = due.filter(key => famous.has(key)), others = due.filter(key => !famous.has(key));
  // The first week is for getting to know the game
  return hide(pickOf(known.length && (!others.length || days.length < 7 || Math.random() < 0.7) ? known : others));
});

await fill('grids.json', days => makeGrid(careers, new Set(days.slice(-2).flatMap(g => [...g.r, ...g.c]))));

await fill('links.json', days => makeLink(careers, days, days.length < 8));

const outlines = await readJson('tracks/outlines.json') || {}, lengths = {};
for (const key of Object.keys(PLACES).filter(k => outlines[k])) lengths[key] = (await readJson(`tracks/${key}.json`)).length;
await fill('track-days.json', days => {
  const recent = new Set(days.slice(-Math.floor(Object.keys(lengths).length * 0.7)).map(d => readDay(d).circuit));
  const circuit = pickOf(Object.keys(lengths).filter(k => !recent.has(Number(k))));
  return hide([circuit, Math.round(Math.random() * 100) / 100, 30 + Math.floor(Math.random() * 301)].join('|'));
}, { lengths });
