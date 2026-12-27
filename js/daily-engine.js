// =============================================
// PITCORNER — Guess the driver: the rules
// Which driver belongs to which day, how close a guess is, and the visitor's own results.
// data/daily.json is made by scripts/build-daily.mjs: { start: first day, days: [driver, ...] }.
// =============================================

import { personKey, statsOf } from './career-stats.js';

export const GUESSES = 8;
export const HINT_AFTER = 5;
export const FIRST_DAY = '2026-12-27';
const STORE = 'pitcorner_daily';

/** Not a secret, just not readable at a glance */
export const hide = key => btoa(encodeURIComponent(key)).split('').reverse().join('');
export const unhide = text => decodeURIComponent(atob(text.split('').reverse().join('')));

/** Number of the puzzle on the visitor's own calendar, 1 on the first day */
export function dayNumber(now = new Date()) {
  const [y, m, d] = FIRST_DAY.split('-').map(Number);
  return Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86400000) + 1;
}

/** Milliseconds until the next driver */
export const untilTomorrow = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now;

/** Drivers a fan may know: a winner or regular on the podium, anyone with a longer career since 2000, and today's field */
export function poolOf(careers) {
  const latest = careers.through[0];
  return careers.drivers.filter(d => {
    const last = d.years.at(-1);
    return d.races >= 20 && (d.wins || d.podiums >= 5 || (last >= 2000 && (d.podiums || d.races >= 50)) || last >= latest - 1);
  });
}

/** The names nearly every fan knows come up more often */
export const isFamous = d => d.titles > 0 || d.wins >= 5 || d.years.at(-1) >= 2018;

/** Teams by number of races, most first */
function teamsOf(careers, driver) {
  const races = new Map();
  for (const r of statsOf(careers, driver, driver.years[0], driver.years.at(-1)).list) races.set(r.team, (races.get(r.team) || 0) + 1);
  return [...races].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const NUMBERS = [
  // [id, value, how far off still counts as close]
  ['first', d => d.years[0], 5], ['titles', d => d.titles, 1], ['wins', d => d.wins, 5], ['podiums', d => d.podiums, 10]
];

/**
 * How a guess compares with the answer: [{ id, hit: 'yes' | 'near' | 'no', value, way }].
 * way: 1 when the answer is higher, -1 when it is lower.
 */
export function compare(careers, guess, answer) {
  const own = teamsOf(careers, guess), other = teamsOf(careers, answer);
  const shared = own[0] === other[0] ? own[0] : own.find(t => other.includes(t));
  return [
    { id: 'country', hit: guess.flag === answer.flag ? 'yes' : 'no', value: guess.flag },
    { id: 'team', hit: own[0] === other[0] ? 'yes' : shared === undefined ? 'no' : 'near', value: careers.teams[shared ?? own[0]][0] },
    ...NUMBERS.map(([id, of, near]) => {
      const off = of(answer) - of(guess);
      return { id, hit: !off ? 'yes' : Math.abs(off) <= near ? 'near' : 'no', value: of(guess), way: Math.sign(off) };
    })
  ];
}

/** What the arrows have given away so far: { first: [low, high], ... }, null where nothing is known */
export function boundsOf(results) {
  return Object.fromEntries(NUMBERS.map(([id]) => {
    let low = null, high = null;
    for (const r of results) {
      const { value, way } = r.find(c => c.id === id);
      if (way >= 0) low = Math.max(low ?? -1, value + way);
      if (way <= 0) high = Math.min(high ?? Infinity, value + way);
    }
    return [id, [low, high]];
  }));
}

// ── The visitor's results: { day: { g: [guessed drivers], end: 'won' | 'lost', hint } } ──

export function loadResults(store = STORE) {
  try { return JSON.parse(localStorage.getItem(store)) || {}; } catch { return {}; }
}

export function saveResults(results, store = STORE) {
  try { localStorage.setItem(store, JSON.stringify(results)); } catch { /* private window or full: the game still works */ }
}

/** total: guesses allowed; keeps: whether a day counts towards the run of days */
export function summary(results, today, { total = GUESSES, keeps = r => r.end === 'won' } = {}) {
  const won = day => Boolean(results[day]?.end && keeps(results[day]));
  const ended = Object.keys(results).map(Number).filter(d => results[d].end).sort((a, b) => a - b);
  // An open puzzle today doesn't end the streak, a missed one does
  let streak = 0, best = 0, run = 0, before = null;
  for (let d = results[today]?.end ? today : today - 1; won(d); d--) streak++;
  for (const d of ended) {
    run = !won(d) ? 0 : before === d - 1 ? run + 1 : 1;
    best = Math.max(best, run);
    before = d;
  }
  const counts = Array.from({ length: total }, (_, i) => ended.filter(d => won(d) && results[d].g.length === i + 1).length);
  const solved = ended.filter(won).length;
  return { played: ended.length, solved, share: ended.length ? Math.round((solved / ended.length) * 100) : 0, streak, best, counts, missed: ended.length - solved };
}
