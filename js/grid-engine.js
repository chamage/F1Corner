// =============================================
// PITCORNER — F1 grid: the rules
// Three rows and three columns of conditions. Each square needs a driver who meets both of its own.
// data/grids.json is made by scripts/build-daily.mjs: { start: first day, days: [{ r: [conditions], c: [conditions] }, ...] }.
// Conditions: "t:Ferrari" team, "c:br" country, "d:1990" decade, "x:champion" something achieved.
// =============================================

import { statsOf } from './career-stats.js';
import { isFamous, poolOf } from './daily-engine.js';

export const GRID_GUESSES = 12;

const COUNTRY = { gb: 'Britain', us: 'USA' };
const ACHIEVED = {
  // [test, on the grid, in a sentence, when it isn't so]
  champion: [f => f.titles > 0, 'Champion', 'was world champion', 'was never world champion'],
  winner: [f => f.wins > 0, 'Race winner', 'won a Grand Prix', 'never won a Grand Prix'],
  winless: [f => !f.wins, 'Never won', 'never won a Grand Prix', 'has won a Grand Prix'],
  wins10: [f => f.wins >= 10, '10+ wins', 'won 10 or more races', 'has fewer than 10 wins'],
  podium: [f => f.podiums > 0, 'On the podium', 'finished on the podium', 'never finished on the podium'],
  races100: [f => f.races >= 100, '100+ races', 'started 100 or more races', 'started fewer than 100 races']
};
// The best known first: they come up more often
const TEAMS = ['Ferrari', 'McLaren', 'Williams', 'Red Bull', 'Mercedes', 'Renault', 'Benetton', 'Lotus', 'Sauber', 'Jordan', 'Force India', 'Toro Rosso', 'Brabham', 'Aston Martin',
  'Alpine', 'Haas', 'Tyrrell', 'Honda', 'Toyota', 'Alfa Romeo', 'BAR', 'Jaguar', 'Minardi', 'Ligier', 'Arrows', 'BRM', 'Cooper', 'AlphaTauri', 'March'];
const COUNTRIES = ['gb', 'de', 'br', 'fr', 'it', 'fi', 'au', 'es', 'us', 'ca', 'at', 'nl', 'jp', 'ar', 'mx', 'se', 'nz', 'be', 'ch'];
const DECADES = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];

const split = condition => [condition[0], condition.slice(2)];
export const countryName = code => {
  try { return COUNTRY[code] || new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()); } catch { return code; }
};

/** Team names in the results differ by engine and sponsor: "Lotus-Climax", "Haas F1 Team", "BMW Sauber" */
const isTeam = (name, team) => name === team || name.startsWith(`${team}-`) || name.startsWith(`${team} `) || name.endsWith(` ${team}`)
  || (team === 'Lotus' && name.startsWith('Team Lotus'));

const known = new WeakMap();
function factsOf(careers, driver) {
  if (!known.has(driver)) {
    const list = statsOf(careers, driver, driver.years[0], driver.years.at(-1)).list;
    known.set(driver, {
      flag: driver.flag, titles: driver.titles, wins: driver.wins, podiums: driver.podiums, races: driver.races,
      teams: [...new Set(list.map(r => careers.teams[r.team][0]))], decades: new Set(list.map(r => Math.floor(r.year / 10) * 10))
    });
  }
  return known.get(driver);
}

export function meets(careers, driver, condition) {
  const [kind, value] = split(condition), f = factsOf(careers, driver);
  return kind === 't' ? f.teams.some(t => isTeam(t, value)) : kind === 'c' ? f.flag === value : kind === 'd' ? f.decades.has(Number(value)) : ACHIEVED[value][0](f);
}

/** Short name for the edge of the grid */
export function labelOf(condition) {
  const [kind, value] = split(condition);
  return kind === 't' ? value : kind === 'c' ? countryName(value) : kind === 'd' ? `${value}s` : ACHIEVED[value][1];
}

/** "raced for Ferrari" */
export function sentenceOf(condition) {
  const [kind, value] = split(condition);
  return kind === 't' ? `raced for ${value}` : kind === 'c' ? `is from ${countryName(value).replace(/^(USA|Netherlands)$/, 'the $1')}` : kind === 'd' ? `raced in the ${value}s` : ACHIEVED[value][2];
}

/** "never raced for Ferrari" */
export function missOf(condition) {
  const [kind, value] = split(condition);
  return kind === 't' ? `never raced for ${value}` : kind === 'c' ? `is not from ${countryName(value).replace(/^(USA|Netherlands)$/, 'the $1')}` : kind === 'd' ? `did not race in the ${value}s` : ACHIEVED[value][3];
}

export const flagOfCondition = condition => (condition[0] === 'c' ? condition.slice(2) : null);
/** Squares are numbered 0 to 8, row by row */
export const conditionsOf = (grid, cell) => [grid.r[Math.floor(cell / 3)], grid.c[cell % 3]];
export const answersFor = (careers, grid, cell) => careers.drivers.filter(d => conditionsOf(grid, cell).every(c => meets(careers, d, c)));

/** Can nine different drivers from the lists fill the grid? */
function canFill(lists) {
  const cellOf = new Map();
  const place = (cell, seen) => lists[cell].some(d => {
    if (seen.has(d)) return false;
    seen.add(d);
    if (cellOf.has(d) && !place(cellOf.get(d), seen)) return false;
    cellOf.set(d, cell);
    return true;
  });
  return lists.every((_, cell) => place(cell, new Set()));
}

const pairs = new WeakMap();
/** Well-known drivers for every row condition with every team: "c:br t:Ferrari" -> [driver, ...] */
function pairsOf(careers) {
  if (!pairs.has(careers)) {
    const pool = poolOf(careers), rows = [...TEAMS.map(v => `t:${v}`), ...COUNTRIES.map(v => `c:${v}`), ...DECADES.map(v => `d:${v}`), ...Object.keys(ACHIEVED).map(v => `x:${v}`)];
    pairs.set(careers, new Map(rows.flatMap(r => TEAMS.map(v => `t:${v}`).filter(t => t !== r)
      .map(t => [`${r} ${t}`, pool.filter(d => meets(careers, d, r) && meets(careers, d, t))]))));
  }
  return pairs.get(careers);
}

/** A new grid that fans can fill. avoid: conditions used in the last days */
export function makeGrid(careers, avoid = new Set()) {
  const lists = pairsOf(careers), pick = (list, lean = 1) => list[Math.floor(Math.random() ** lean * list.length)];
  const draw = {
    t: () => `t:${pick(TEAMS, 1.4)}`, c: () => `c:${pick(COUNTRIES, 1.4)}`, d: () => `d:${pick([...DECADES].reverse(), 1.3)}`, x: () => `x:${pick(Object.keys(ACHIEVED))}`
  };
  for (let attempt = 0; attempt < 50000; attempt++) {
    const second = pick(['x', 'x', 'd']), third = pick(second === 'x' ? ['c', 't', 'd'] : ['c', 't', 'x']);
    const r = [draw.c(), draw[second](), draw[third]()].sort(() => Math.random() - 0.5);
    if (new Set(r).size < 3) continue;
    // At least two answers per square, one of them a famous name
    const c = TEAMS.map(v => `t:${v}`).filter(t => !r.includes(t) && r.every(x => { const l = lists.get(`${x} ${t}`); return l.length >= 2 && l.some(isFamous); }))
      .map(t => [Math.random() * (avoid.has(t) ? 0.4 : 1), t]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
    // Teams may return sooner than the rest, there are fewer that everyone knows
    if (c.length < 3 || r.some(x => avoid.has(x)) || c.filter(x => avoid.has(x)).length > 1) continue;
    if (canFill(Array.from({ length: 9 }, (_, cell) => lists.get(`${r[Math.floor(cell / 3)]} ${c[cell % 3]}`)))) return { r, c };
  }
  throw new Error('No grid found');
}
