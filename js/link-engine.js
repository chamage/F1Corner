// =============================================
// PITCORNER — Driver link: the rules
// Who was whose teammate, how far apart two drivers are, and which pairs make a good puzzle.
// data/links.json is made by scripts/build-daily.mjs: { start: first day, days: [[from, to], ...] }, drivers by their key.
// =============================================

import { statsOf } from './career-stats.js';
import { isFamous, poolOf } from './daily-engine.js';
import { teamNameOf } from './team-stats.js';

export const LINK_TRIES = 10;

const graphs = new WeakMap();
/** Everyone's teammates: driver -> Map(teammate -> [[team, year], ...]). Teammates started a race for the same team. */
function matesOf(careers) {
  if (!graphs.has(careers)) {
    const cars = new Map(), mates = new Map(careers.drivers.map(d => [d, new Map()]));
    for (const d of careers.drivers) {
      for (const r of statsOf(careers, d, d.years[0], d.years.at(-1)).list) {
        const key = `${r.year}-${r.race}-${r.team}`;
        if (!cars.has(key)) cars.set(key, { team: teamNameOf(careers.teams[r.team][0], r.year), year: r.year, drivers: new Set() });
        cars.get(key).drivers.add(d);
      }
    }
    for (const { team, year, drivers } of cars.values()) {
      for (const a of drivers) {
        for (const b of drivers) {
          if (a === b) continue;
          if (!mates.get(a).has(b)) mates.get(a).set(b, []);
          const shared = mates.get(a).get(b);
          if (!shared.some(([t, y]) => t === team && y === year)) shared.push([team, year]);
        }
      }
    }
    graphs.set(careers, mates);
  }
  return graphs.get(careers);
}

export const areMates = (careers, a, b) => matesOf(careers).get(a).has(b);

/** Where two teammates raced together: [{ team, years }], first to last */
export function sharedBy(careers, a, b) {
  const teams = new Map();
  for (const [team, year] of matesOf(careers).get(a).get(b) || []) teams.set(team, [...(teams.get(team) || []), year]);
  return [...teams].map(([team, years]) => ({ team, years }));
}

/** A driver's teams: [{ team, years }], first to last */
export function teamsOfDriver(careers, driver) {
  const teams = new Map();
  for (const r of statsOf(careers, driver, driver.years[0], driver.years.at(-1)).list) {
    const team = teamNameOf(careers.teams[r.team][0], r.year);
    if (!teams.has(team)) teams.set(team, new Set());
    teams.get(team).add(r.year);
  }
  return [...teams].map(([team, years]) => ({ team, years: [...years] }));
}

/** Steps from a driver to everyone who can be reached: Map(driver -> steps). through: who may stand in between */
export function stepsFrom(careers, driver, through = null) {
  const mates = matesOf(careers), steps = new Map([[driver, 0]]), queue = [driver];
  for (const d of queue) {
    if (d !== driver && through && !through.has(d)) continue;
    for (const mate of mates.get(d).keys()) {
      if (steps.has(mate)) continue;
      steps.set(mate, steps.get(d) + 1);
      queue.push(mate);
    }
  }
  return steps;
}

/** The shortest way between two drivers with the best-known names: [from, ..., to] */
export function shortestWay(careers, from, to) {
  const mates = matesOf(careers), left = stepsFrom(careers, to), known = new Set(poolOf(careers)), best = new Map();
  const wayFrom = d => {
    if (d === to) return { way: [to], fame: 0 };
    if (!best.has(d)) {
      const ways = [...mates.get(d).keys()].filter(m => left.get(m) === left.get(d) - 1).map(wayFrom);
      const { way, fame } = ways.reduce((a, b) => (b.fame > a.fame ? b : a));
      best.set(d, { way: [d, ...way], fame: fame + (known.has(d) ? 1000 : 0) + d.races });
    }
    return best.get(d);
  };
  return wayFrom(from).way;
}

/** How many shortest ways there are, all in all */
export function countWays(careers, from, to) {
  const mates = matesOf(careers), left = stepsFrom(careers, to), counted = new Map([[to, 1]]);
  const count = d => {
    if (!counted.has(d)) counted.set(d, [...mates.get(d).keys()].filter(m => left.get(m) === left.get(d) - 1).reduce((n, m) => n + count(m), 0));
    return counted.get(d);
  };
  return count(from);
}

/** A new pair for fans to link: [key, key]. days: the pairs so far; easy: recent drivers only */
export function makeLink(careers, days = [], easy = false) {
  const pool = new Set(poolOf(careers)), pick = list => list[Math.floor(Math.random() * list.length)], keyOf = pair => [...pair].sort().join('|');
  // There are only some hundred good pairs, so when no new one turns up, older ones may return
  for (const apart of [365, 240, 120, 40, 1]) {
    const avoid = new Set(days.slice(-Math.min(12, apart)).flat()), had = new Set(days.slice(-apart).map(keyOf));
    const names = since => [...pool].filter(d => isFamous(d) && d.years.at(-1) >= since && !avoid.has(d.key));
    const recent = names(easy ? 2010 : 2000), all = names(1980);
    for (let attempt = 0; attempt < 1500; attempt++) {
      const list = easy || Math.random() < 0.65 ? recent : all, from = pick(list), to = pick(list);
      const steps = easy || Math.random() < 0.65 ? 3 : 4;
      if (from === to || had.has(keyOf([from.key, to.key]))) continue;
      // Fans must be able to do it with names they know, and in the shortest way
      if (stepsFrom(careers, from).get(to) !== steps || stepsFrom(careers, from, pool).get(to) !== steps) continue;
      if (countWays(careers, from, to) >= 3) return [from.key, to.key];
    }
  }
  throw new Error('No pair found');
}
