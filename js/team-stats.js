// =============================================
// PITCORNER — The numbers of every team since 1950, for Compare
// Put together from the drivers' careers (career-stats.js), so both always agree.
// =============================================

import { photoKey } from './driver-photos.js';
import { currentTeamName } from './old-seasons.js';

const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const sum = list => list.reduce((a, b) => a + b, 0);

// In the 1960s and 70s our source adds the engine: "Lotus-Climax", "McLaren-Ford". These are names with a dash of their own.
const WHOLE = new Set(['Talbot-Lago', 'Tec-Mec', 'Behra-Porsche']);
/** The team behind a name in the results */
export function teamNameOf(name, year) {
  if (name === 'ATS') return year < 1970 ? 'ATS (Italy)' : 'ATS (Germany)'; // two teams that had nothing to do with each other
  const own = WHOLE.has(name) ? name : currentTeamName(name).split('-')[0];
  return own === 'Lotus' && year < 1995 ? 'Team Lotus' : own;
}

// The same factory or entry under other names: [name, from, to]
const CHAINS = [
  [['Tyrrell', 1970, 1998], ['BAR', 1999, 2005], ['Honda', 2006, 2008], ['Brawn', 2009, 2009], ['Mercedes', 2010]],
  [['Toleman', 1981, 1985], ['Benetton', 1986, 2001], ['Renault', 2002, 2011], ['Lotus F1', 2012, 2015], ['Renault', 2016, 2020], ['Alpine', 2021]],
  [['Stewart', 1997, 1999], ['Jaguar', 2000, 2004], ['Red Bull Racing', 2005]],
  [['Minardi', 1985, 2005], ['Toro Rosso', 2006, 2019], ['AlphaTauri', 2020, 2023], ['RB', 2024, 2024], ['Racing Bulls', 2025]],
  [['Jordan', 1991, 2005], ['MF1', 2006, 2006], ['Spyker', 2007, 2007], ['Force India', 2008, 2018], ['Racing Point', 2019, 2020], ['Aston Martin', 2021]],
  [['Sauber', 1993, 2005], ['BMW Sauber', 2006, 2009], ['Sauber', 2010, 2018], ['Alfa Romeo', 2019, 2023], ['Kick Sauber', 2024, 2025], ['Audi', 2026]],
  [['Ligier', 1976, 1996], ['Prost', 1997, 2001]],
  [['March', 1970, 1989], ['Leyton House', 1990, 1991], ['March', 1992, 1992]],
  [['Arrows', 1978, 1990], ['Footwork', 1991, 1996], ['Arrows', 1997, 2002]],
  [['Lotus', 2010, 2011], ['Caterham', 2012, 2014]],
  [['Virgin', 2010, 2011], ['Marussia', 2012, 2014], ['Manor Marussia', 2015, 2016]]
];
/** The other names a team has raced under: [[name, from, to]], or null */
export const chainOf = team => CHAINS.find(chain => chain.some(([name]) => name === team.full_name)) || null;

const made = new WeakMap();
/** All teams, most successful first: { teams, find(name) } */
export function teamsOf(careers) {
  if (!made.has(careers)) made.set(careers, collect(careers));
  return made.get(careers);
}

function collect(careers) {
  const byName = new Map(), idOf = new Map();
  for (const driver of careers.drivers) {
    for (const year of driver.years) {
      const { t, r, poles = [], rt } = driver.seasons[year];
      for (let i = 0; i < r.length; i += 3) {
        const id = rt ? rt[i / 3] : t[0], key = `${id}-${year}`;
        if (!idOf.has(key)) idOf.set(key, teamNameOf(careers.teams[id][0], year));
        const name = idOf.get(key);
        if (!byName.has(name)) byName.set(name, { key: photoKey(name), full_name: name, last: name, isTeam: true, seasons: {} });
        const season = byName.get(name).seasons[year] ||= { ids: new Set(), races: new Map() };
        season.ids.add(id);
        if (!season.races.has(r[i])) season.races.set(r[i], []);
        season.races.get(r[i]).push({ driver, place: r[i + 1], start: r[i + 2], pole: poles.includes(r[i]) });
      }
    }
  }
  const teams = [...byName.values()].map(team => {
    team.years = Object.keys(team.seasons).map(Number).sort((a, b) => a - b);
    for (const y of team.years) {
      const places = [...team.seasons[y].ids].map(id => careers.places?.[y]?.[id]).filter(Boolean);
      team.seasons[y].place = places.length ? Math.min(...places) : null;
    }
    team.color = careers.teams[[...team.seasons[team.years.at(-1)].ids][0]][1];
    return team;
  });
  // The champion's team is the one they raced for most that year
  for (const driver of careers.drivers) {
    for (const year of driver.years) {
      if (driver.seasons[year].p !== 1 || year === careers.live) continue;
      const most = teams.filter(t => t.seasons[year]).map(t => [t, sum([...t.seasons[year].races.values()].map(cars => cars.filter(c => c.driver === driver).length))]).sort((a, b) => b[1] - a[1])[0][0];
      most.seasons[year].champion = driver;
    }
  }
  for (const team of teams) {
    const { titles, wins, podiums, poles, races, driverTitles, oneTwos } = teamStatsOf(careers, team, team.years[0], team.years.at(-1));
    Object.assign(team, { titles, wins, podiums, poles, races, driverTitles, oneTwos });
  }
  teams.sort((a, b) => b.titles - a.titles || b.wins - a.wins || b.podiums - a.podiums || b.races - a.races || a.last.localeCompare(b.last));
  const find = (name, year = 2030) => teams.find(t => t.key === photoKey(teamNameOf(name, year))) || teams.find(t => t.key === photoKey(name));
  return { teams, find };
}

/** Everything about a team between two seasons, in the shape of a driver's numbers. A race counts once, with the best car. */
export function teamStatsOf(file, team, from, to) {
  const seasons = team.years.filter(y => y >= from && y <= to).map(year => {
    const { races: raced, ids, place, champion } = team.seasons[year];
    const races = [...raced].sort((a, b) => a[0] - b[0]).map(([race, cars]) => {
      // Drivers could share a car until 1957: that is one place, not two
      const places = [...new Set(cars.map(c => c.place).filter(Boolean))].sort((a, b) => a - b), starts = cars.map(c => c.start).filter(Boolean);
      return {
        year, race, cars, places, team: [...ids][0], place: places[0] || 0, start: starts.length ? Math.min(...starts) : 0, pole: cars.some(c => c.pole),
        // Some teams had six cars in the 1950s, so only the best two score
        points: sum(places.slice(0, 2).map(p => POINTS[p - 1] || 0)), podiums: places.filter(p => p <= 3).length, oneTwo: places[0] === 1 && places[1] === 2
      };
    });
    return {
      year, races, place, teams: [...ids], champion: place === 1 && year !== file.live, live: year === file.live, driverTitle: champion || null,
      drivers: [...new Set(races.flatMap(r => r.cars.map(c => c.driver)))],
      poles: races.filter(r => r.pole).length, points: sum(races.map(r => r.points)), wins: races.filter(r => r.place === 1).length, podiums: sum(races.map(r => r.podiums))
    };
  });
  const list = seasons.flatMap(s => s.races), best = list.map(r => r.place).filter(Boolean), cars = list.flatMap(r => r.cars);
  const share = (n, of = list.length) => (of ? (n / of) * 100 : 0);
  const wins = sum(seasons.map(s => s.wins)), poles = sum(seasons.map(s => s.poles)), points = sum(seasons.map(s => s.points)), championship = seasons.map(s => s.place).filter(Boolean);
  return {
    seasons, list, races: list.length, titles: seasons.filter(s => s.champion).length, driverTitles: seasons.filter(s => s.driverTitle).length,
    wins, podiums: sum(seasons.map(s => s.podiums)), poles, points, oneTwos: list.filter(r => r.oneTwo).length,
    winShare: share(wins), podiumShare: share(list.filter(r => r.podiums).length), poleShare: share(poles), outShare: share(cars.filter(c => !c.place).length, cars.length),
    pointsPerRace: list.length ? points / list.length : 0, averageFinish: best.length ? sum(best) / best.length : null,
    bestSeason: championship.length ? Math.min(...championship) : null, drivers: new Set(cars.map(c => c.driver)).size
  };
}

/** Everyone who raced for a team, most successful there first */
export function driversOf(stats) {
  const rows = new Map();
  for (const r of stats.list) {
    for (const c of r.cars) {
      const row = rows.get(c.driver) || rows.set(c.driver, { driver: c.driver, races: 0, wins: 0, podiums: 0, poles: 0, titles: 0, years: new Set() }).get(c.driver);
      row.races++;
      row.years.add(r.year);
      row.wins += c.place === 1;
      row.podiums += c.place > 0 && c.place <= 3;
      row.poles += c.pole;
    }
  }
  for (const s of stats.seasons) if (s.driverTitle) rows.get(s.driverTitle).titles++;
  return [...rows.values()].sort((a, b) => b.titles - a.titles || b.wins - a.wins || b.podiums - a.podiums || b.races - a.races);
}
