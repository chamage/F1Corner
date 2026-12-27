// =============================================
// PITCORNER — The numbers behind Compare > All time
// Reads data/careers.json, made by scripts/build-careers.mjs (its first lines describe the file).
// =============================================

import { photoKey } from './driver-photos.js';

/** Today's points for a Grand Prix, used for every era so the numbers can be compared */
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const sum = list => list.reduce((a, b) => a + b, 0);
export const personKey = name => photoKey(name).split(' ').sort().join(' ');

let loading = null;
/** The file, with the drivers ready to search and sorted by success. Asks again after a failure. */
export function loadCareers() {
  loading ||= fetch('./data/careers.json').then(r => (r.ok ? r.json() : Promise.reject(new Error(`careers.json: ${r.status}`)))).then(prepare).catch(err => {
    loading = null;
    throw err;
  });
  return loading;
}

export function prepare(file) {
  const drivers = file.drivers.map(d => {
    const years = Object.keys(d.s).map(Number).sort((a, b) => a - b), full_name = d.n.join(' ');
    const driver = { key: personKey(full_name), full_name, last: d.n[1], name_acronym: d.c, flag: d.f, years, seasons: d.s };
    const total = statsOf(file, driver, years[0], years.at(-1));
    return { ...driver, titles: total.titles, wins: total.wins, podiums: total.podiums, poles: total.poles, races: total.races };
  });
  drivers.sort((a, b) => b.titles - a.titles || b.wins - a.wins || b.podiums - a.podiums || b.races - a.races || a.last.localeCompare(b.last));
  return { ...file, drivers, find: name => drivers.find(d => d.key === personKey(name)) };
}

/** Everything about a driver between two seasons */
export function statsOf(file, driver, from, to) {
  const seasons = driver.years.filter(y => y >= from && y <= to).map(year => {
    const { t, p, pts, r, poles = [], rt } = driver.seasons[year], races = [];
    for (let i = 0; i < r.length; i += 3) {
      races.push({ year, race: r[i], place: r[i + 1], start: r[i + 2], pole: poles.includes(r[i]), team: rt ? rt[i / 3] : t[0], points: POINTS[r[i + 1] - 1] || 0 });
    }
    const places = races.map(x => x.place).filter(Boolean);
    return {
      year, races, place: p, teams: t, scored: pts, champion: p === 1 && year !== file.live, live: year === file.live,
      poles: races.filter(x => x.pole).length, points: sum(races.map(x => x.points)),
      wins: places.filter(p => p === 1).length, podiums: places.filter(p => p <= 3).length
    };
  });
  const list = seasons.flatMap(s => s.races), places = list.map(r => r.place).filter(Boolean);
  const share = n => (list.length ? (n / list.length) * 100 : 0);
  const wins = sum(seasons.map(s => s.wins)), podiums = sum(seasons.map(s => s.podiums)), poles = list.filter(r => r.pole).length, points = sum(list.map(r => r.points));
  const championship = seasons.map(s => s.place).filter(Boolean);
  return {
    seasons, list, races: list.length, titles: seasons.filter(s => s.champion).length, wins, podiums, poles, points,
    scored: Math.round(sum(seasons.map(s => s.scored)) * 100) / 100,
    winShare: share(wins), podiumShare: share(podiums), poleShare: share(poles), outShare: share(list.length - places.length),
    pointsPerRace: list.length ? points / list.length : 0, averageFinish: places.length ? sum(places) / places.length : null,
    bestSeason: championship.length ? Math.min(...championship) : null
  };
}

/** How often each was ahead of the other in the races both of them took part in */
export function duelOf(a, b) {
  const other = new Map(b.list.map(r => [`${r.year}-${r.race}`, r]));
  const duel = { met: 0, race: [0, 0], quali: [0, 0] };
  for (const x of a.list) {
    const y = other.get(`${x.year}-${x.race}`);
    if (!y) continue;
    duel.met++;
    if (x.place || y.place) duel.race[!y.place || (x.place && x.place < y.place) ? 0 : 1]++;
    if (x.start && y.start && x.start !== y.start) duel.quali[x.start < y.start ? 0 : 1]++;
  }
  return duel;
}

/** The season with the most points per race, counting only years with at least half as many races as their fullest one */
export function bestSeasonOf(file, driver) {
  const { seasons } = statsOf(file, driver, 0, 9999), most = Math.max(...seasons.map(s => s.races.length));
  const rate = s => sum(s.races.map(r => r.points)) / s.races.length;
  return seasons.filter(s => s.races.length >= most / 2).reduce((best, s) => (rate(s) > rate(best) ? s : best)).year;
}

// ── One driver on their own ──

/** The longest run of races in a row that pass the test: { length, from, to } */
export function longestRun(list, test) {
  let best = { length: 0 }, start = null;
  list.forEach((r, i) => {
    if (!test(r)) { start = null; return; }
    start ??= i;
    if (i - start + 1 > best.length) best = { length: i - start + 1, from: list[start], to: r };
  });
  return best;
}

/** Results grouped by team or by Grand Prix, most successful first */
export function tally(list, keyOf) {
  const groups = new Map();
  for (const r of list) {
    const key = keyOf(r), g = groups.get(key) || groups.set(key, { key, races: 0, wins: 0, podiums: 0, poles: 0, years: new Set(), best: null }).get(key);
    g.races++;
    g.years.add(r.year);
    g.poles += r.pole;
    if (!r.place) continue;
    g.wins += r.place === 1;
    g.podiums += r.place <= 3;
    g.best = Math.min(g.best ?? 99, r.place);
  }
  return [...groups.values()].sort((a, b) => b.wins - a.wins || b.podiums - a.podiums || (a.best ?? 99) - (b.best ?? 99) || b.races - a.races);
}

/** Everyone who raced for the same team on the same day, most races together first */
export function teammatesOf(file, driver, stats) {
  const own = new Map(stats.list.map(r => [`${r.year}-${r.race}`, r]));
  return file.drivers.filter(d => d !== driver && d.years.some(y => driver.seasons[y])).map(mate => {
    const list = statsOf(file, mate, driver.years[0], driver.years.at(-1)).list.filter(r => own.get(`${r.year}-${r.race}`)?.team === r.team);
    return { driver: mate, years: [...new Set(list.map(r => r.year))], ...duelOf(stats, { list }) };
  }).filter(m => m.met).sort((a, b) => b.met - a.met);
}

/** Where a driver stands among everyone since 1950 */
export const rankOf = (file, driver, key) => 1 + file.drivers.filter(d => d[key] > driver[key]).length;
