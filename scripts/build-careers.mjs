// Every driver's career since 1950 in one file, for Compare > All time (js/alltime.js).
// Worked out from data/old/ and data/season-*.json, so it needs no network. Runs after the scripts that make those.
//   data/careers.json, see js/alltime.js for how it is read:
//   { through: [year, race], missing: [years without a file], live: year still running or null,
//     latest: { year, ends: [when each race ended], teams: { team: [points after each race] } }, races: { year: [names] }, teams: [[name, colour]],
//     places: { year: { team: constructors' championship place } }, from 1958,
//     drivers: [{ n: [first, last], c: code, f: flag, s: { year: { t: [teams], p: championship place, pts, r: [race, place, qualifying, ...], poles: [races], rt: [team per race, only when there were several,
//       sum: [points after each race, only for the latest year] } } }] }
//   A place of 0 means not classified. Qualifying is the place on the grid where no qualifying result is known, 0 if neither is.
//
//   node scripts/build-careers.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { currentTeamName, FIRST_OLD_SEASON, LAST_OLD_SEASON } from '../js/old-seasons.js';
import { photoKey } from '../js/driver-photos.js';
import { teamPlaces } from '../js/career-stats.js';

const DATA = process.env.OUT_DIR || 'data';
const readJson = async file => { try { return JSON.parse(await readFile(`${DATA}/${file}`, 'utf8')); } catch { return null; } };
const round2 = v => Math.round(v * 100) / 100;
const NOT_STARTED = /did not start|withdrew|excluded|did not qualify|did not prequalify/i;
const NOT_ABLE = /injur|illness|unwell|safety concerns/i;

/** "ZHOU Guanyu" and "Guanyu Zhou" are the same person */
const personKey = name => photoKey(name).split(' ').sort().join(' ');
const shortName = name => name.replace(/ Grand Prix$/, ' GP');

export async function buildCareers() {
  globalThis.document ||= new EventTarget();
  const { getConstructorColor, translateNationalityToCountry } = await import('../js/api.js');
  const drivers = new Map(), teams = new Map(), races = {}, places = {}, missing = [];
  const nationalities = await readJson('nationalities.json') || {};
  let through = null, live = null, latest = null;

  const teamId = (name, colour) => {
    const own = currentTeamName(name);
    if (!teams.has(own)) teams.set(own, { id: teams.size });
    teams.get(own).colour = colour;
    return teams.get(own).id;
  };
  const driverFor = (first, last, code, nationality) => {
    const key = personKey(`${first} ${last}`);
    if (!drivers.has(key)) drivers.set(key, { n: [first, last], s: {} });
    const d = drivers.get(key);
    if (code) d.c = code;
    d.f ||= translateNationalityToCountry(nationality)?.code;
    return d;
  };
  const seasonOf = (d, year) => d.s[year] ||= { t: [], p: null, pts: 0, rows: new Map(), poles: [] };
  /** Drivers could share cars until 1957, so one may have several results in a race: the best one counts */
  const add = (d, year, race, { place, start, pole, points, team }) => {
    const s = seasonOf(d, year), before = s.rows.get(race);
    if (!s.t.includes(team)) s.t.push(team);
    s.pts += points;
    const best = (a, b) => (a && b ? Math.min(a, b) : a || b);
    s.rows.set(race, before ? [best(before[0], place), best(before[1], start), before[2]] : [place, start, team]);
    if (pole && !s.poles.includes(race)) s.poles.push(race);
  };

  for (let year = FIRST_OLD_SEASON; year <= LAST_OLD_SEASON; year++) {
    const file = await readJson(`old/${year}.json`);
    if (!file) { missing.push(year); continue; }
    races[year] = file.races.map(r => shortName(r.name));
    file.races.forEach((race, i) => {
      const rows = file.results[race.round] || [], most = Math.max(...rows.map(r => Number(r.laps) || 0));
      const qualifying = new Map((file.qualifying[race.round] || []).map(q => [q.d, Number(q.position)]));
      // Since 2022 the fastest in qualifying has the pole, also when a sprint sets the grid
      const byTime = year >= 2022 && race.sprint;
      for (const r of rows) {
        const laps = Number(r.laps) || 0, grid = Number(r.grid) || 0;
        if (NOT_STARTED.test(r.status) || (NOT_ABLE.test(r.status) && !laps && !grid)) continue;
        // Whoever did 90% of the distance is classified, also without reaching the finish
        const classified = r.status !== 'Disqualified' && r.status !== 'Not classified'
          && (/^Finished|^\+\d|^Lapped/.test(r.status) || laps >= Math.floor(most * 0.9) || Number(r.points) > 0);
        const { givenName, familyName, code, nationality } = file.drivers[r.d];
        const start = qualifying.get(r.d) || grid;
        add(driverFor(givenName, familyName, code, nationality), year, i, {
          place: classified ? Number(r.position) : 0, start, points: Number(r.points) || 0,
          pole: byTime ? start === 1 : grid === 1, team: teamId(file.teams[r.t], getConstructorColor(r.t, file.teams[r.t]))
        });
      }
      for (const r of file.sprints[race.round] || []) {
        const { givenName, familyName, code, nationality } = file.drivers[r.d];
        seasonOf(driverFor(givenName, familyName, code, nationality), year).pts += Number(r.points) || 0;
      }
    });
    for (const row of file.standings.drivers) {
      const d = drivers.get(personKey(row.full_name));
      if (d?.s[year]) d.s[year].p = row.position;
    }
    // There was no championship for teams before 1958
    const placed = year < 1958 ? [] : file.standings.constructors.filter(t => t.position && teams.has(currentTeamName(t.team_name)));
    if (placed.length) places[year] = Object.fromEntries(placed.map(t => [teams.get(currentTeamName(t.team_name)).id, t.position]));
    through = [year, races[year].at(-1)];
  }

  for (let year = LAST_OLD_SEASON + 1; ; year++) {
    const file = await readJson(`season-${year}.json`);
    if (!file) break;
    const { season, meetings } = file;
    const mains = season.races.filter(r => r.session_name === 'Race' && r.results?.length).sort((a, b) => new Date(a.date_end) - new Date(b.date_end));
    if (!mains.length) continue;
    const nameOf = r => shortName(meetings.find(m => m.meeting_key === r.meeting_key)?.meeting_name || r.circuit_short_name);
    races[year] = mains.map(nameOf);
    const personOf = info => driverFor(info.first_name, info.last_name, info.name_acronym, nationalities[year]?.[info.name_acronym]);
    for (const [i, race] of mains.entries()) {
      const quali = season.qualifying.find(q => q.meeting_key === race.meeting_key && q.session_name === 'Qualifying');
      const places = new Map((quali?.results || []).map(q => [q.driver_number, q.position]));
      // The official grid of qualifying knows about penalties that moved the pole to someone else
      const { fields, rows } = (await readJson(`details/${quali?.session_key}.json`))?.starting_grid || {};
      const first = rows?.find(r => r[fields.indexOf('position')] === 1)?.[fields.indexOf('driver_number')];
      const pole = first ?? [...places].find(([, place]) => place === 1)?.[0];
      for (const r of race.results) {
        const info = race.drivers.find(d => d.driver_number === r.driver_number);
        if (!info || r.status === 'DNS') continue;
        const classified = r.status === 'FINISHED' || (r.status === 'DNF' && r.points > 0);
        add(personOf(info), year, i, {
          place: classified ? r.position : 0, start: places.get(r.driver_number) || 0, points: r.points || 0,
          pole: r.driver_number === pole, team: teamId(info.team_name, info.team_colour)
        });
      }
    }
    for (const sprint of season.races.filter(r => r.session_name === 'Sprint')) {
      for (const r of sprint.results || []) {
        const info = sprint.drivers.find(d => d.driver_number === r.driver_number);
        if (info && r.points) seasonOf(personOf(info), year).pts += r.points;
      }
    }
    // Championship order: points, then the most wins, second places and so on
    const table = [...drivers.values()].filter(d => d.s[year]).map(d => {
      const places = [...d.s[year].rows.values()].map(r => r[0]);
      return { s: d.s[year], counts: Array.from({ length: 22 }, (_, i) => places.filter(p => p === i + 1).length) };
    });
    table.sort((a, b) => b.s.pts - a.s.pts || b.counts.reduce((d, n, i) => d || n - a.counts[i], 0));
    table.forEach(({ s }, i) => { s.p = i + 1; });
    // How the championship stood after each race, for visitors who hide the newest results
    latest = { year, ends: mains.map(r => r.date_end) };
    for (const d of drivers.values()) {
      if (!d.s[year]) continue;
      d.s[year].sum = latest.ends.map(end => round2(season.races.filter(r => new Date(r.date_end) <= new Date(end)).flatMap(r =>
        (r.results || []).filter(x => { const i = r.drivers.find(y => y.driver_number === x.driver_number); return i && personKey(`${i.first_name} ${i.last_name}`) === personKey(d.n.join(' ')); }))
        .reduce((total, x) => total + (x.points || 0), 0)));
    }
    const inTeams = new Set([...drivers.values()].flatMap(d => d.s[year]?.t || []));
    latest.teams = Object.fromEntries([...inTeams].map(id => [id, latest.ends.map(end => round2(season.races.filter(r => new Date(r.date_end) <= new Date(end)).flatMap(r =>
      (r.results || []).filter(x => teams.get(r.drivers.find(y => y.driver_number === x.driver_number)?.team_name)?.id === id)).reduce((total, x) => total + (x.points || 0), 0)))]));
    places[year] = teamPlaces([...drivers.values()].filter(d => d.s[year]).map(d => [...d.s[year].rows.values()]), id => latest.teams[id].at(-1));
    if (!file.finished) live = year;
    through = [year, races[year].at(-1)];
  }

  // Whoever only drove in sprints or never started has no career to compare
  const list = [...drivers.values()].map(d => ({
    ...d,
    s: Object.fromEntries(Object.entries(d.s).filter(([, s]) => s.rows.size).map(([year, { rows, poles, sum, ...s }]) =>
      [year, { ...s, pts: round2(s.pts), r: [...rows].sort((a, b) => a[0] - b[0]).flatMap(([race, [place, start]]) => [race, place, start]), ...(poles.length && { poles }), ...(sum && Number(year) === latest?.year && { sum }),
        ...(s.t.length > 1 && { rt: [...rows].sort((a, b) => a[0] - b[0]).map(([, row]) => row[2]) }) }]))
  })).filter(d => Object.keys(d.s).length);
  return { source: 'Jolpica-F1 (CC BY-NC-SA 4.0) and OpenF1', through, missing, live, latest, places, races, teams: [...teams].map(([name, t]) => [name, t.colour]), drivers: list };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const careers = await buildCareers();
  await writeFile(`${DATA}/careers.json`, `${JSON.stringify(careers)}\n`);
  console.info(`${careers.drivers.length} careers up to ${careers.through.join(' ')}${careers.missing.length ? `, without ${careers.missing.join(', ')}` : ''}`);
  process.exit(0);
}
