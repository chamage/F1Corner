// =============================================
// PITCORNER — Prepared files for the 1950–2022 seasons
// data/old/{year}.json holds the calendar, results, qualifying, sprints and final standings
// as Jolpica reports them, without the repeated driver and team details.
// scripts/build-old-seasons.mjs packs them, js/api.js unpacks them.
// =============================================

export const FIRST_OLD_SEASON = 1950;
export const LAST_OLD_SEASON = 2022;

// The same teams have other names in the source we use since 2023
const NEW_NAMES = { 'Red Bull': 'Red Bull Racing', 'Alpine F1 Team': 'Alpine' };
/** One name for a team in every season, to compare or group by. Pages show the name of that season. */
export const currentTeamName = name => NEW_NAMES[name] || name;

const RESULT_LISTS = { results: 'Results', qualifying: 'QualifyingResults', sprints: 'SprintResults' };
const FIELDS = ['number', 'position', 'points', 'grid', 'laps', 'status', 'Q1', 'Q2', 'Q3'];

/** @param raw { schedule, results, qualifying, sprints }: lists of races, a race may be split over several entries */
export function packSeason(year, raw, standings) {
  const drivers = {}, teams = {};
  const packed = {
    year,
    races: raw.schedule.map(r => ({
      round: r.round, name: r.raceName, url: r.url, date: r.date,
      locality: r.Circuit.Location.locality, country: r.Circuit.Location.country,
      quali: r.Qualifying?.date, sprint: r.Sprint ? r.Sprint.date || r.date : undefined
    })),
    drivers, teams, standings
  };
  for (const [key, list] of Object.entries(RESULT_LISTS)) {
    packed[key] = {};
    for (const race of raw[key]) {
      const rows = packed[key][race.round] ||= [];
      for (const r of race[list] || []) {
        const { driverId, code, givenName, familyName, nationality } = r.Driver;
        drivers[driverId] = { code, givenName, familyName, nationality };
        teams[r.Constructor.constructorId] = r.Constructor.name;
        const row = { d: driverId, t: r.Constructor.constructorId };
        for (const f of FIELDS) if (r[f] !== undefined) row[f] = r[f];
        if (r.FastestLap?.Time?.time) row.fastest = [r.FastestLap.Time.time, r.FastestLap.rank];
        rows.push(row);
      }
    }
  }
  return packed;
}

/** Back to the shape of the live answers */
export function unpackSeason(file) {
  const lists = {};
  for (const [key, list] of Object.entries(RESULT_LISTS)) {
    lists[key] = Object.entries(file[key]).map(([round, rows]) => ({
      round,
      [list]: rows.map(({ d, t, fastest, ...fields }) => ({
        ...fields,
        Driver: { driverId: d, ...file.drivers[d] },
        Constructor: { constructorId: t, name: file.teams[t] },
        ...(fastest && { FastestLap: { Time: { time: fastest[0] }, rank: fastest[1] } })
      }))
    }));
  }
  return {
    ...lists,
    schedule: file.races.map(r => ({
      round: r.round, raceName: r.name, url: r.url, date: r.date,
      Circuit: { Location: { locality: r.locality, country: r.country } },
      ...(r.quali && { Qualifying: { date: r.quali } }),
      ...(r.sprint && { Sprint: { date: r.sprint } })
    }))
  };
}
