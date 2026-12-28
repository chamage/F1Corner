// The pages about one driver, team, season, race or Grand Prix, and the lists of them.
// Everything is worked out from data/, so it needs no network. Used by build-pages.mjs, which writes the files.
import { readFile } from 'node:fs/promises';
import { driverHtml, driverStory, list } from '../js/career.js';
import { prepare, statsOf } from '../js/career-stats.js';
import { COUNTRY_CODES } from '../js/countries.js';
import { stretches } from '../js/driver-finder.js';
import { PHOTO_FILES, carOf, isCutout, logoOf, photoAt, photoCredit, photoOf, usePhotos } from '../js/driver-photos.js';
import { decadesOf, driverList, faceOf, finderHtml, flagUrl, teamList, teamStyle, yearsOf } from '../js/history.js';
import { driverPath, fullRace, grandPrixPath, linkTo, racePath, rootPath, seasonPath, setRoot, slug, teamPath } from '../js/links.js';
import { FIRST_OLD_SEASON, LAST_OLD_SEASON } from '../js/old-seasons.js';
import { count, esc, fold, resultsTable, round2 } from '../js/profile-modal.js';
import { teamHtml, teamStory } from '../js/team-career.js';
import { teamNameOf, teamsOf } from '../js/team-stats.js';
import { formatLapTime, getTeamColor } from '../js/utils.js';
import { NOT_ABLE, NOT_STARTED, isClassified } from './results.mjs';
import { trackName } from './track-names.mjs';

const DATA = process.env.OUT_DIR || 'data';
const readJson = async file => { try { return JSON.parse(await readFile(`${DATA}/${file}`, 'utf8')); } catch { return null; } };
const unpack = table => (table?.rows || []).map(row => Object.fromEntries(table.fields.map((f, i) => [f, row[i]])));
const longDate = d => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

let careers = null;
let teams = null;
let outlines = {};

/** The seasons before 2023: { races: [{ name, date, place, key, rows, quali, sprint, fastest }], drivers, teams } */
async function oldSeason(year) {
  const file = await readJson(`old/${year}.json`);
  if (!file) return null;
  const nameOf = r => `${file.drivers[r.d].givenName} ${file.drivers[r.d].familyName}`;
  const rowsOf = list => {
    const most = Math.max(...list.map(r => Number(r.laps) || 0));
    return list.map(r => {
      const laps = Number(r.laps) || 0, grid = Number(r.grid) || 0, started = !NOT_STARTED.test(r.status) && !(NOT_ABLE.test(r.status) && !laps && !grid);
      const status = r.status === 'Fatal accident' ? 'Accident' : r.status.replace(/^\+(\d+) L/, '+$1 l');
      return { name: nameOf(r), team: file.teams[r.t], place: started && isClassified(r, most) ? Number(r.position) : 0, started, grid, laps, points: Number(r.points) || 0, how: status };
    });
  };
  const races = file.races.map(r => {
    const rows = file.results[r.round] || [], best = rows.find(x => x.fastest?.[1] === '1' || x.fastest?.[1] === 1);
    return {
      name: r.name, date: r.date, place: [...new Set([r.locality, r.country])].filter(Boolean).join(', '), town: r.locality, country: r.country, key: `${year}_${r.round}`, rows: rowsOf(rows),
      quali: (file.qualifying[r.round] || []).map(q => ({ name: nameOf(q), team: file.teams[q.t], place: Number(q.position), times: [q.Q1, q.Q2, q.Q3] })),
      sprint: rowsOf(file.sprints[r.round] || []), fastest: best && { name: nameOf(best), time: best.fastest[0] }
    };
  });
  return {
    year, races, teams: file.standings.constructors.filter(t => t.position).map(t => ({ name: t.team_name, place: t.position, points: t.points })),
    drivers: file.standings.drivers.map(d => ({ name: d.full_name, place: d.position, points: d.points }))
  };
}

/** The same for the seasons since 2023 */
async function newSeason(year) {
  const file = await readJson(`season-${year}.json`);
  if (!file) return null;
  const { season, meetings } = file;
  const mains = season.races.filter(r => r.session_name === 'Race' && r.results?.length).sort((a, b) => new Date(a.date_end) - new Date(b.date_end));
  if (!mains.length) return null;
  const infoIn = (s, number) => s.drivers?.find(d => d.driver_number === number);
  const nameOf = info => careers.find(`${info.first_name} ${info.last_name}`)?.full_name || `${info.first_name} ${info.last_name}`;
  const rowsOf = async (s, grid) => {
    const official = new Map(unpack((await readJson(`details/${s.session_key}.json`))?.session_result).map(r => [r.driver_number, r]));
    return s.results.map(r => {
      const info = infoIn(s, r.driver_number), more = official.get(r.driver_number), gap = more?.gap_to_leader;
      if (!info) return null;
      const place = r.status === 'FINISHED' || (r.status === 'DNF' && r.points > 0) ? r.position : 0;
      const how = r.status === 'DNS' ? 'Did not start' : r.status === 'DSQ' ? 'Disqualified' : r.status === 'DNF' ? 'Retired' : place === 1 ? 'Finished'
        : typeof gap === 'number' && gap > 0 ? `+${gap.toFixed(3)} s` : typeof gap === 'string' ? gap.toLowerCase() : 'Finished';
      return { name: nameOf(info), team: info.team_name, place, started: r.status !== 'DNS', grid: grid.get(r.driver_number) || 0, laps: more?.number_of_laps ?? null, points: r.points || 0, how };
    }).filter(Boolean);
  };
  const races = [];
  for (const r of mains) {
    const m = meetings.find(x => x.meeting_key === r.meeting_key), q = season.qualifying.find(x => x.meeting_key === r.meeting_key && x.session_name === 'Qualifying');
    const sprint = season.races.find(x => x.meeting_key === r.meeting_key && x.session_name === 'Sprint' && x.results?.length);
    const official = unpack((await readJson(`details/${q?.session_key}.json`))?.starting_grid);
    const grid = new Map((official.length ? official : q?.results || []).map(x => [x.driver_number, x.position]));
    const best = infoIn(r, r.fastest_lap_driver);
    races.push({
      name: m?.meeting_name || r.circuit_short_name, date: r.date_end, end: r.date_end, place: [...new Set([m?.location, m?.location === 'Kuala Lumpur' ? 'Malaysia' : m?.country_name])].filter(Boolean).join(', '), town: m?.location || r.circuit_short_name, country: m?.country_name, circuit: m?.circuit_key, key: String(r.meeting_key),
      rows: await rowsOf(r, grid), sprint: sprint ? await rowsOf(sprint, new Map()) : [],
      quali: (q?.results || []).map(x => { const info = infoIn(r, x.driver_number) || infoIn(q, x.driver_number); return info && { name: nameOf(info), team: info.team_name, place: x.position, times: [x.q1, x.q2, x.q3].map(t => (t > 0 ? formatLapTime(t) : null)) }; }).filter(Boolean),
      fastest: best && r.fastest_lap_time ? { name: nameOf(best), time: typeof r.fastest_lap_time === 'number' ? formatLapTime(r.fastest_lap_time) : r.fastest_lap_time } : null
    });
  }
  const points = new Map();
  for (const x of races.flatMap(r => [...r.rows, ...r.sprint])) points.set(x.team, (points.get(x.team) || 0) + x.points);
  const id = name => careers.teams.findIndex(([n]) => n === name);
  return {
    year, races, live: careers.live === year, latest: careers.through[0] === year,
    drivers: careers.drivers.filter(d => d.seasons[year]).map(d => ({ name: d.full_name, place: d.seasons[year].p, points: d.seasons[year].pts })).sort((a, b) => a.place - b.place),
    teams: [...points].map(([name, sum]) => ({ name, points: round2(sum), place: careers.places[year][id(name)] })).filter(t => t.place).sort((a, b) => a.place - b.place)
  };
}

// ── Parts ──

/** Not everyone who was entered has a page: some never started a Grand Prix */
const person = name => { const d = careers.find(name); return d ? linkTo(driverPath(d.full_name), esc(d.full_name)) : esc(name); };
const teamLink = (name, year) => { const t = teams.find(teamNameOf(name, year)); return t ? linkTo(teamPath(t.full_name), esc(name)) : esc(name); };
const raceLink = (year, r, words = r.name) => linkTo(racePath(year, r.name), esc(words));
const winnersOf = r => r.rows.filter(x => x.place === 1); // two, when they shared the car
const both = (rows, of) => list([...new Set(rows.map(of))]);
const poleOf = (year, i) => careers.drivers.find(d => d.seasons[year]?.poles?.includes(i));

const steps = (before, after) => (before || after ? `<nav class="pg-steps" aria-label="Before and after">${before ? `<span>${before}</span>` : ''}${after ? `<span>${after}</span>` : ''}</nav>` : '');
const actions = items => `<div class="cp-actions">${items.map(([path, icon, words]) => `<a href="${rootPath()}${path}"><i class="ic ic-${icon}" aria-hidden="true"></i> ${words}</a>`).join('')}</div>`;
const title = words => `<h2 class="rp-title">${words}</h2>`;
const plain = html => html.replace(/<[^>]*>/g, '').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const neu = end => (end ? ` data-new="${end}"` : ''); // out of sight for visitors who hide results newer than that
const hold = (end, html) => (end ? `<div data-new="${end}">${html}</div>` : html);

/** The colour of a team in the results of that year */
const colors = new Map();
const colorOf = name => {
  if (!colors.size) for (const [n, c] of careers.teams) colors.set(n, getTeamColor(c));
  return colors.get(name) || teams.find(name)?.color && getTeamColor(teams.find(name).color) || '#666666';
};
// Races named after another country than the one they were held in, or after none
const OWN_FLAG = { 'European GP': 'eu', 'San Marino GP': 'sm', 'Luxembourg GP': 'lu', 'Swiss GP': 'ch', 'Pescara GP': 'it' };
const flagFor = (name, race) => OWN_FLAG[name.replace(/ Grand Prix$/, ' GP')] || COUNTRY_CODES[String(race.country || '').toLowerCase()];
/** The circuit as a line drawing: only for races since 2023, as many tracks have been rebuilt since the older ones */
const trackOf = race => { const o = outlines[race.circuit]; return o ? `<svg class="track-outline" viewBox="-5 -5 ${o.w + 10} ${o.h + 10}" aria-hidden="true"><path d="${o.d}"/><path d="${o.d}"/></svg>` : ''; };
const flagImg = (code, width, look) => (code ? `<img class="${look}" src="${flagUrl(code, width)}" alt="" loading="lazy" data-img-error="hide">` : '');
const shortDate = d => longDate(d).replace(/, \d+$/, '');
const shortRace = name => name.replace(/ Grand Prix$/, ' GP');
const nameList = rows => [...new Set(rows.map(x => careers.find(x.name)?.full_name || x.name))];

/** The top of a page: a flag, the name, and what stands in front of the flag. @param numbers [value, label, only seen with new results] */
function hero({ name, sub, flag, flagNew, art, numbers, style = '' }) {
  return `<header class="hx-hero${art ? ' has-art' : ''}"${style && ` style="${style}"`}>
      ${flag ? `<img class="hx-hero-flag" src="${flagUrl(flag, 1280)}" alt=""${neu(flagNew)} data-img-error="hide">` : ''}
      <div class="hx-hero-id"><h1>${name}</h1><p>${sub}</p></div>${art || ''}
      <dl>${numbers.filter(Boolean).map(([value, label, end]) => `<div${neu(end)}><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    </header>`;
}

/** Someone in a list, on the colour of their team. The whole row leads to the first link in it. */
const row = ({ mark, team, year, who, face = '', note = '', extra = '', value = '', small = '' }) => `<li class="hx-row" style="${teamStyle(team ? colorOf(team) : '#59606a')}"><span class="hx-mark">${mark}</span>${face}<span class="hx-who"><b>${who}</b>${note ? `<small>${note}</small>` : ''}</span>${extra}${value !== '' ? `<span class="hx-value">${value}${small ? `<small>${small}</small>` : ''}</span>` : ''}</li>`;
const rows = (items, most, name) => `<ol class="hx-rows">${items.slice(0, most).join('')}</ol>${items.length > most ? fold(`${name} (${items.length - most})`, `<ol class="hx-rows">${items.slice(most).join('')}</ol>`) : ''}`;
/** Who has the most of something, as bars. @param items [name as a link, how many, team for the colour] */
const bars = (items, most, name) => {
  const top = Math.max(...items.map(i => i[1])), one = ([who, n, team]) => `<li style="--team:${team ? colorOf(team) : '#59606a'}"><span>${who}</span><i style="width:${Math.round(n / top * 100)}%"></i><b>${n}</b></li>`;
  return `<ol class="hx-bars">${items.slice(0, most).map(one).join('')}</ol>${items.length > most ? fold(`${name} (${items.length - most})`, `<ol class="hx-bars">${items.slice(most).map(one).join('')}</ol>`) : ''}`;
};

/** A race as a card, like in the calendar: flag, track, winner */
function raceCard(season, i, { label = `Round ${i + 1}`, head = '' } = {}) {
  const { year, races, latest } = season, r = races[i], end = latest && r.end, w = winnersOf(r), pole = poleOf(year, i);
  return `<li class="race-card"><div class="race-card-top">${flagImg(flagFor(r.name, r), 320, 'race-card-flag-bg')}${trackOf(r)}${head}</div>
    <div class="race-card-body"><div class="race-card-line"><span>${label}</span><span>${shortDate(r.date)}</span></div>
      <div class="race-card-name">${raceLink(year, r, shortRace(r.name))}</div>
      <div class="race-card-line"><span class="race-card-place">${esc(trackName(r, year))}</span>${pole ? `<span class="race-card-place"${neu(end)}>Pole: ${esc(pole.last)}</span>` : ''}</div></div>
    ${foot(w.length ? nameList(w).join(', ') : 'No winner', w.length ? esc([...new Set(w.map(x => x.team))].join(', ')) : '', w[0]?.team, end)}</li>`;
}
const foot = (who, note, team, end, icon = 'trophy') => `<div class="race-card-foot"${neu(end)} style="${teamStyle(team ? colorOf(team) : '#59606a')}"><span class="race-card-mark"><i class="ic ic-${icon}" aria-hidden="true"></i></span><span class="race-card-who"><b>${esc(who)}</b><small>${note}</small></span></div>${
  end ? '<div class="race-card-foot is-open hx-instead"><span class="race-card-mark"><i class="ic ic-eyeoff" aria-hidden="true"></i></span><span class="race-card-who"><b>Result hidden</b><small>You hide new results</small></span></div>' : ''}`;

function raceTable(list, year, gridWord) {
  const grid = list.some(r => r.grid), laps = list.some(r => r.laps !== null);
  return `<div class="pg-results">${resultsTable([['Place'], ['Driver'], ['Team'], ...(grid ? [[gridWord, 1]] : []), ...(laps ? [['Laps', 1]] : []), ['Result', 1], ['Points', 1]], list.map(r => [
    mark(r), inTeam(r), teamLink(r.team, year), ...(grid ? [r.grid || '–'] : []), ...(laps ? [r.laps ?? '–'] : []), r.place === 1 ? 'Winner' : esc(r.how), r.points || '–']))}</div>`;
}
const mark = r => `<span class="hx-mark" style="${teamStyle(colorOf(r.team))}">${r.place || '–'}</span>`;
const inTeam = r => `${person(r.name)}<small>${esc(r.team)}</small>`;

// ── Pages ──

function racePage(season, i) {
  const { year, races } = season, r = races[i], end = season.latest ? r.end : null, winners = winnersOf(r), pole = poleOf(year, i);
  const next = [2, 3].map(p => r.rows.filter(x => x.place === p)).filter(x => x.length), name = esc(r.name);
  const story = `${winners.length ? `${both(winners, x => person(x.name))} won the ${year} ${name} for ${both(winners, x => teamLink(x.team, year))}${next.length ? `, ahead of ${list(next.map(rows => both(rows, x => person(x.name))))}` : ''}.` : `Nobody was declared the winner of the ${year} ${name}.`}${
    pole ? ` ${winners.some(w => careers.find(w.name) === pole) && winners.length === 1 ? 'It was a win from pole position.' : `${person(pole.full_name)} had the pole position.`}` : ''}${r.fastest ? ` ${person(r.fastest.name)} drove the fastest lap, ${esc(r.fastest.time)}.` : ''}`;
  const started = r.rows.filter(x => x.started).length, finished = r.rows.filter(x => x.place).length, before = races[i - 1], after = races[i + 1];
  const knockout = r.quali.some(q => q.times[1] || q.times[2]), timed = r.quali.some(q => q.times[0]);
  const podium = r.rows.filter(x => x.place && x.place <= 3);
  const quali = r.quali.length ? `<div class="pg-results">${resultsTable([['Place'], ['Driver'], ['Team'], ...(!timed ? [] : knockout ? [['Q1', 1], ['Q2', 1], ['Q3', 1]] : [['Time', 1]])], r.quali.map(q => [
    mark(q), inTeam(q), teamLink(q.team, year), ...(!timed ? [] : (knockout ? q.times : q.times.slice(0, 1)).map(t => esc(t || '–')))]))}</div>` : '';
  const body = `${hero({ name: `${year} ${name}`, sub: `${longDate(r.date)}<br>${esc(placeOf(r, year))}`, flag: flagFor(r.name, r), art: trackOf(r),
    numbers: [[`${i + 1}${season.live ? '' : `<small> of ${races.length}</small>`}`, 'Race of the season'], [started, 'Started', end], [finished, 'Classified', end], r.fastest && [esc(r.fastest.time), `Fastest lap, ${esc(careers.find(r.fastest.name)?.last || r.fastest.name)}`, end]] })}
    ${hold(end, `<p class="tl-headline">${story}</p>
    ${podium.length ? `<ol class="hx-podium">${podium.map(x => `<li style="${teamStyle(colorOf(x.team))}">${faceOf(careers.find(x.name), x.team, year, 120)}<span class="hx-mark">${x.place}</span><span class="hx-who"><b>${person(x.name)}</b><small>${teamLink(x.team, year)}</small></span></li>`).join('')}</ol>` : ''}`)}
    ${actions([[`races?year=${year}&amp;race=${encodeURIComponent(r.key)}`, 'analysis', 'Lap times and more'], [grandPrixPath(careers.races[year][i]), 'trophy', 'All winners'], [seasonPath(year), 'calendar', `${year} season`]])}
    ${hold(end, `${title('Race result')}
    ${raceTable(r.rows, year, 'Grid')}
    ${r.sprint.length ? title('Sprint result') + raceTable(r.sprint, year, 'Grid') : ''}
    ${quali ? title('Qualifying') + quali : ''}`)}
    ${title('Before and after')}
    <ul class="hx-races">${[before && [i - 1, 'Race before'], after && [i + 1, 'Next race']].filter(Boolean).map(([n, label]) => raceCard(season, n, { label })).join('')}</ul>`;
  return {
    path: racePath(year, r.name), crumbs: [['Seasons', 'seasons'], [String(year), seasonPath(year)], [r.name, racePath(year, r.name)]],
    title: `${year} ${r.name} results | PitCorner`, about: `${plain(story)} Full results${r.quali.length ? ', qualifying' : ''}${r.sprint.length ? ', sprint' : ''} and grid.`, body, end, changed: year > LAST_OLD_SEASON ? r.end : null
  };
}

/** The team a driver raced for most in a season */
const teamIn = (d, year) => { const s = d.seasons[year], n = s.rt ? [...s.rt].sort((a, b) => s.rt.filter(x => x === b).length - s.rt.filter(x => x === a).length)[0] : s.t[0]; return careers.teams[n][0]; };

function seasonPage(season, [first, last]) {
  const { year, races, live, drivers, teams: table } = season, end = season.latest ? races.at(-1).end : null, [one, two] = drivers, best = table[0];
  const winners = new Map();
  for (const w of races.flatMap(winnersOf)) winners.set(w.name, (winners.get(w.name) || 0) + 1);
  const most = [...winners].sort((a, b) => b[1] - a[1]), top = most.filter(m => m[1] === most[0][1]), pts = p => `${p} point${p === 1 ? '' : 's'}`;
  const story = `${person(one.name)} ${live ? `leads the ${year} championship with` : `won the ${year} championship with`} ${pts(one.points)}, ahead of ${person(two.name)} with ${two.points}.${
    best ? ` ${teamLink(best.name, year)} ${live ? 'leads among the teams' : 'won the constructors\' title'}.` : ' There was no championship for teams yet.'} ${count(most.length, 'driver')} won a race${top.length < 4 && most[0][1] > 1 ? `, ${list(top.map(([n]) => person(n)))} the most: ${most[0][1]}` : ''}.`;
  const stats = new Map(careers.drivers.filter(d => d.seasons[year]).map(d => [d, statsOf(careers, d, year, year)]));
  const champion = careers.find(one.name), team = teamIn(champion, year), lead = round2(one.points - two.points), sofar = live ? ' so far' : '';
  const photo = photoOf({ ...champion, team_name: team }, year), credit = photoCredit(photo), car = best && carOf(best.name, year, 430);
  const wins = s => [s?.wins && count(s.wins, 'win'), s?.podiums && s.podiums !== s.wins && (s.wins ? `<span class="hx-wide">${count(s.podiums, 'podium')}</span>` : count(s.podiums, 'podium'))].filter(Boolean).join('<span class="hx-wide">, </span>');
  const driverRows = drivers.map(d => {
    const who = careers.find(d.name), s = stats.get(who), own = s && teamIn(who, year);
    return row({ mark: d.place || '–', team: own, who: person(d.name), face: faceOf(who, own, year, 40), note: s ? s.seasons[0].teams.map(t => teamLink(careers.teams[t][0], year)).join(', ') : '', extra: wins(s) ? `<span class="hx-extra">${wins(s)}</span>` : '', value: d.points });
  });
  const teamWins = new Map();
  for (const r of races) for (const t of new Set(winnersOf(r).map(x => x.team))) teamWins.set(t, (teamWins.get(t) || 0) + 1);
  const teamRows = table.map(t => {
    const logo = logoOf(t.name, year, 40);
    return row({ mark: t.place, team: t.name, who: teamLink(t.name, year), face: logo ? `<span class="hx-face is-logo"><img src="${esc(logo.url)}" alt="" loading="lazy" data-img-error="hide"></span>` : '', extra: teamWins.has(t.name) ? `<span class="hx-extra">${count(teamWins.get(t.name), 'win')}</span>` : '', value: t.points });
  });
  const winsHtml = title(`Race wins${sofar}`) + bars(most.map(([n, c]) => [person(n), c, teamIn(careers.find(n), year)]), 8, 'Everyone else');
  const body = `${hero({
    name: `<small>F1 season</small> ${year}`, sub: `${shortDate(races[0].date)} to ${shortDate(races.at(-1).date)}`, flag: champion.flag, flagNew: end, style: teamStyle(colorOf(team)),
    art: `<a class="hx-champion" href="${rootPath()}${driverPath(champion.full_name)}"${neu(end)}><span><small>${live ? 'Leader so far' : 'World champion'}</small><b>${esc(champion.full_name)}</b><small>${esc(team)}</small></span>${photo.startsWith('data:') ? '' : `<img class="${isCutout(photo) ? 'is-cut' : ''}" src="${esc(photoAt(photo, 200))}" alt="" data-img-error="hide">`}</a>`,
    numbers: [[races.length, `Races${sofar}`], [most.length, 'Winners', end], [lead, `Point${lead === 1 ? '' : 's'} ahead`, end], [drivers.length, 'Drivers']]
  })}
    ${hold(end, `<p class="tl-headline">${story}</p>`)}
    ${actions([[`races?year=${year}`, 'flag', 'Open this season'], [`standings?year=${year}`, 'trophy', 'Standings'], ['seasons', 'calendar', 'All seasons']])}
    ${hold(end, `<div class="hx-cols"><section>${title(`Drivers' championship${sofar}`)}${rows(driverRows, 10, 'Everyone else')}${teamRows.length ? winsHtml : ''}</section>
      <section>${teamRows.length ? `${title(`Constructors' championship${sofar}`)}${car ? `<div class="hx-car" style="${teamStyle(colorOf(best.name))}"><img src="${esc(car)}" alt="${esc(best.name)}" loading="lazy" data-img-error="hide"></div>` : ''}${rows(teamRows, 12, 'Other teams')}` : winsHtml}</section></div>`)}
    ${title('Races')}
    <ul class="hx-races">${races.map((_, i) => raceCard(season, i)).join('')}</ul>
    ${steps(year > first && linkTo(seasonPath(year - 1), `Before: ${year - 1} season`), year < last && linkTo(seasonPath(year + 1), `Next: ${year + 1} season`))}
    ${credit ? `<p class="at-small"${neu(end)}>Photo of ${esc(champion.full_name)}: ${esc(credit.author)}, <a href="${esc(credit.page)}" target="_blank" rel="noopener">${esc(credit.license)}, Wikimedia Commons</a>. Cropped. ${PHOTOS}</p>` : `<p class="at-small">${PHOTOS}</p>`}`;
  return {
    path: seasonPath(year), crumbs: [['Seasons', 'seasons'], [String(year), seasonPath(year)]],
    title: `F1 ${year} season: standings and race results | PitCorner`, about: `${plain(story)} All results and standings.`, body, end, changed: year > LAST_OLD_SEASON ? races.at(-1).end : null
  };
}
const PHOTOS = 'Many older photos are from Wikimedia Commons. The page of each driver says who took them.';

/** Wins of a Grand Prix: { drivers: [[name, wins, [year, team] of the last one]], makers: [[team, wins, name in the results]] }, most first */
function winsIn(held) {
  const wins = new Map(), teamWins = new Map(), add = (map, key, last) => { const [, n = 0, at = last] = map.get(key) || []; map.set(key, [key, n + 1, at]); };
  for (const { season, race } of held) { // newest first
    const w = winnersOf(race);
    for (const n of new Set(w.map(x => x.name))) add(wins, n, [season.year, w.find(x => x.name === n).team]);
    for (const t of new Set(w.map(x => teamNameOf(x.team, season.year)))) add(teamWins, t, w.find(x => teamNameOf(x.team, season.year) === t).team);
  }
  const rank = map => [...map.values()].sort((a, b) => b[1] - a[1]);
  return { drivers: rank(wins), makers: rank(teamWins) };
}

/** "Madring, Madrid, Spain", without saying the town twice */
const placeOf = (race, year) => { const track = trackName(race, year); return slug(track).includes(slug(String(race.town))) ? [track, ...race.place.split(', ').slice(1)].join(', ') : `${track}, ${race.place}`; };
/** The tracks of a Grand Prix, the latest first: { name, held } */
const tracksOf = held => { const all = new Map(); for (const h of held) { const n = trackName(h.race, h.season.year); all.set(n, [...(all.get(n) || []), h]); } return [...all].map(([name, list]) => ({ name, held: list })); };
/** The races at a track under other names: "Barcelona GP 2026" */
const othersOf = others => { const names = new Map(); for (const h of others) { const n = careers.races[h.season.year][h.i]; names.set(n, [...(names.get(n) || []), h.season.year]); } return [...names].map(([n, years]) => `${n} ${stretches(years)}`).join(', '); };
/** One of them as a card. Pressing it leaves only its winners in the list (page.js) */
function trackCard({ name, held, others }, gp) {
  const last = held[0], years = held.map(h => h.season.year), { drivers } = winsIn(held), top = drivers.filter(d => d[1] === drivers[0][1]), drawing = trackOf(last.race), code = flagFor(gp, last.race);
  const best = held.length === 1 ? `Winner: ${nameList(winnersOf(last.race)).join(', ')}` : drivers[0][1] < 2 ? 'A new winner every time' : top.length > 2 ? `Most wins: ${drivers[0][1]}, by ${top.length} drivers` : `Most wins: ${top.map(t => careers.find(t[0])?.last || t[0]).join(' and ')}, ${drivers[0][1]}`;
  return `<li><button type="button" class="race-card" data-track="${slug(name)}" aria-pressed="false"><span class="race-card-top">${flagImg(code, 320, 'race-card-flag-bg')}${drawing || `<span class="hx-when">${years.length === 1 ? years[0] : `${years.at(-1)}–${years[0]}`}</span>`}</span>
    <span class="race-card-body"><b class="race-card-name">${esc(name)}</b><span class="race-card-line"><span class="race-card-place">${esc(last.race.place)}</span><span>${count(held.length, 'race')}</span></span><span class="hx-years">${stretches(years)}</span><span class="race-card-line"><span class="race-card-place"${neu(last.season.latest && last.race.end)}>${esc(best)}</span></span>${others.length ? `<span class="hx-years">Also ${esc(othersOf(others))}</span>` : ''}</span></button></li>`;
}

function grandPrixPage(name, held, everyRace) {
  const full = fullRace(name), last = held[0], end = last.season.latest ? last.race.end : null, { drivers, makers } = winsIn(held), top = drivers.filter(d => d[1] === drivers[0][1]);
  const years = held.map(h => h.season.year), once = held.length === 1;
  const often = `${once ? `was held once, in ${years[0]}` : `has been part of Formula 1 ${held.length} times ${years.at(-1) === FIRST_OLD_SEASON ? 'since 1950' : `since ${years.at(-1)}`}`}`;
  const story = `The ${esc(full)} ${often}.${!once && drivers[0][1] > 1 && top.length < 5 ? ` ${list(top.map(([n]) => person(n)))} won it most often: ${drivers[0][1]} times${top.length > 1 ? ' each' : ''}.` : ''}${
    !once && makers[0][1] > 1 ? ` The most successful team is ${teamLink(makers[0][0], years[0])} with ${makers[0][1]} wins.` : ''}`;
  const more = drivers.filter(d => d[1] > 1), tracks = tracksOf(held).map(t => ({ ...t, others: everyRace.filter(h => careers.races[h.season.year][h.i] !== name && trackName(h.race, h.season.year) === t.name) })),
    elsewhere = tracks.flatMap(t => t.others), several = tracks.length > 1 || elsewhere.length > 0, most = [...tracks].sort((a, b) => b.held.length - a.held.length);
  const winnerRow = ({ season, race, i }) => {
    const w = winnersOf(race), pole = poleOf(season.year, i), team = w[0]?.team, hide = neu(season.latest && race.end), y = season.year, own = careers.races[y][i], other = own !== name;
    return `<li class="hx-row is-year"${other ? ' data-other hidden' : ''} data-on="${slug(trackName(race, y))}" style="${teamStyle(team ? colorOf(team) : '#59606a')}"><span class="hx-mark">${raceLink(y, race, String(y))}</span><span class="hx-face-box"${hide}>${w.length ? faceOf(careers.find(w[0].name), team, y, 40) : ''}</span><span class="hx-who"${hide}><b>${both(w, x => person(x.name)) || 'No winner'}</b><small>${both(w, x => teamLink(x.team, y))}</small></span>${several ? `<span class="hx-extra hx-on"><small>${other ? 'Held as' : 'Track'}</small>${esc(other ? own : trackName(race, y))}</span>` : ''}${pole ? `<span class="hx-extra"${hide}><small>Pole</small>${linkTo(driverPath(pole.full_name), esc(pole.last))}</span>` : ''}</li>`;
  };
  const listed = [...held, ...elsewhere].sort((a, b) => b.race.date.localeCompare(a.race.date)), decades = decadesOf(listed.map(h => h.season.year)), topThree = more.slice(0, 3);
  const body = `${hero({ name: esc(full), sub: `${stretches(years)}<br>${esc(placeOf(last.race, years[0]))}${tracks.length > 1 ? `<br>${tracks.length} tracks so far` : ''}`, flag: flagFor(full, last.race), art: trackOf(last.race),
    numbers: [[held.length, once ? 'Race' : 'Races'], [drivers.length, drivers.length === 1 ? 'Winner' : 'Winners', end], [makers.length, makers.length === 1 ? 'Winning team' : 'Winning teams', end], [years.at(-1), 'First held']] })}
    ${hold(end, `<p class="tl-headline">${story}</p>
    ${topThree.length ? `<ol class="hx-podium is-most">${topThree.map(([n, c, [y, team]]) => `<li style="${teamStyle(colorOf(team))}">${faceOf(careers.find(n), team, y, 120)}<span class="hx-mark">${c}</span><span class="hx-who"><b>${person(n)}</b><small>wins, the last in ${y}</small></span></li>`).join('')}</ol>` : ''}`)}
    ${actions([['grands-prix', 'flag', 'All Grands Prix']])}
    ${several ? `${title(tracks.length > 1 ? 'Tracks' : 'Track')}<p class="rc-note">${most[1] && most[0].held.length > most[1].held.length ? `Most often at ${esc(most[0].name)}: ${count(most[0].held.length, 'time')}. ` : ''}${tracks.length > 1 ? 'Press a track to see only its winners' : 'Press it to see all its winners'}${elsewhere.length ? ', also from races with another name' : ''}.</p><ul class="hx-races hx-tracks">${tracks.map(t => trackCard(t, name)).join('')}</ul>` : ''}
    ${once && !several ? `${title('The race')}<ul class="hx-races">${raceCard(last.season, last.i, { label: String(years[0]) })}</ul>` : `<div class="hx-cols is-wide"><section id="winners">${title('Every winner')}${several ? '<p class="hx-said" role="status"></p>' : ''}${decades.map(d => `<h3 class="hx-decade"${years.some(y => Math.floor(y / 10) * 10 === d) ? '' : ' hidden'}>${d}s</h3><ol class="hx-rows">${listed.filter(h => Math.floor(h.season.year / 10) * 10 === d).map(winnerRow).join('')}</ol>`).join('')}</section>
    <section>${hold(end, `${makers.length > 1 ? title('Wins by team') + bars(makers.map(([n, c, t]) => [teamLink(n, 2030), c, t]), 10, 'Other teams') : ''}${more.length > 1 ? title('Wins by driver') + bars(more.map(([n, c, [, t]]) => [person(n), c, t]), 10, 'Everyone else with more than one') : ''}`)}</section></div>`}`;
  return {
    path: grandPrixPath(name), crumbs: [['Grands Prix', 'grands-prix'], [full, grandPrixPath(name)]],
    title: `${full}${once ? `: ${years[0]} winner and results` : ` winners since ${years.at(-1)}`} | PitCorner`, about: `${plain(story)} Every winner and pole position, year by year.`, body, end: [end, ...elsewhere.map(h => h.season.latest && h.race.end)].filter(Boolean).sort().at(-1) || null, changed: years[0] > LAST_OLD_SEASON ? last.race.end : null
  };
}

function seasonCard(s) {
  const { year, races, live, latest } = s, end = latest && races.at(-1).end, champion = careers.find(s.drivers[0].name), team = teamIn(champion, year), best = s.teams[0];
  return `<li data-n="0,0,0,0,${races.length},${year},${year}" data-k="d${Math.floor(year / 10) * 10}"><a class="hx-season" href="${rootPath()}${seasonPath(year)}">
    <span class="hx-season-top"><span class="hx-season-art"${neu(end)} style="${teamStyle(colorOf(team))}">${faceOf(champion, team, year, 130)}</span><b>${year}</b><small>${count(races.length, 'race')}${live ? ' so far' : ''}</small></span>
    <span class="hx-season-who"${neu(end)}><small>${live ? 'Leader so far' : 'Champion'}</small><b>${esc(champion.full_name)}</b><small class="hx-key">${esc(team)}, ${s.drivers[0].points} points</small></span>
    ${foot(best ? best.name : 'No title for teams yet', best ? (live ? 'Leading team' : 'Best team that year') : 'It started in 1958', best?.name, end, 'car')}</a></li>`;
}

function grandPrixCard([name, held], latest) {
  const last = held[0], { race, season } = last, years = held.map(h => h.season.year), end = season.latest && race.end, w = winnersOf(race), { drivers } = winsIn(held), top = drivers.filter(d => d[1] === drivers[0][1]), track = trackOf(race);
  const most = drivers[0][1] < 2 ? '' : top.length > 2 ? `Most wins: ${drivers[0][1]}, by ${top.length} drivers` : `Most wins: ${top.map(t => careers.find(t[0])?.last || t[0]).join(' and ')}, ${drivers[0][1]}`;
  return `<li data-n="0,0,0,0,${held.length},${years.at(-1)},${years[0]}" data-k="${years[0] === latest ? 'now' : 'gone'}" data-d="${decadesOf(years).join(' ')}"><a class="race-card" href="${rootPath()}${grandPrixPath(name)}">
    <span class="race-card-top">${flagImg(flagFor(name, race), 320, 'race-card-flag-bg')}${track || `<span class="hx-when">${years.at(-1) === years[0] ? years[0] : `${years.at(-1)}–${years[0]}`}</span>`}</span>
    <span class="race-card-body"><b class="race-card-name">${esc(name)}</b><span class="race-card-line"><span>${count(held.length, 'race')}${tracksOf(held).length > 1 ? `, ${tracksOf(held).length} tracks` : ''}</span><span>${years.length === 1 ? `Only in ${years[0]}` : years[0] === latest ? `Since ${years.at(-1)}` : `${years.at(-1)} to ${years[0]}`}</span></span>
      <span class="race-card-line"><span class="race-card-place"${neu(end)}>${esc(most) || 'Never the same winner twice'}</span></span><span class="hx-key" hidden>${esc([...new Set(held.flatMap(h => [h.race.place, trackName(h.race, h.season.year)]))].join(' '))}</span></span>
    ${foot(w.length ? nameList(w).join(', ') : 'No winner', `Winner in ${years[0]}`, w[0]?.team, end)}</a></li>`;
}

function listPages(seasons, grandsPrix, end) {
  const latest = careers.through[0], all = teams.teams, decades = decadesOf(seasons.map(s => s.year)).reverse(), gps = [...grandsPrix].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const head = (h1, sub) => `<header class="pg-head"><h1>${h1}</h1><p>${sub}</p></header>`, on = gps.filter(g => g[1][0].season.year === latest).length;
  return [
    { path: 'drivers', name: 'Drivers', title: `All F1 drivers since 1950: ${careers.drivers.length} careers | PitCorner`, about: `Every driver who has raced in Formula 1 since 1950, from Fangio and Senna to today's grid. Wins, titles, teams, teammates and records of all ${careers.drivers.length}.`,
      body: `${head('F1 drivers since 1950', 'Everyone who raced in a Grand Prix. Choose one to see the whole career.')}<div data-list="drivers">${driverList(careers)}</div>
        <p class="at-small">${PHOTOS}</p>` },
    { path: 'teams', name: 'Teams', title: `All F1 teams since 1950: ${all.length} histories | PitCorner`, about: `Every team that has raced in Formula 1 since 1950, from Ferrari and Lotus to teams that came once. Wins, titles, drivers and records of all ${all.length}.`,
      body: `${head('F1 teams since 1950', 'Every team that raced in a Grand Prix. Choose one to see its whole history.')}<div data-list="teams">${teamList(careers)}</div>` },
    { path: 'seasons', name: 'Seasons', title: `All F1 seasons and champions since 1950 | PitCorner`, about: `Every Formula 1 season since 1950 with its world champion, standings and all race results.`,
      body: `${head('F1 seasons since 1950', 'Every season with its champion, standings and results.')}${finderHtml({
        label: 'Find a season', example: 'Year, champion or team', look: 'is-seasons', cards: [...seasons].reverse().map(seasonCard),
        chips: [['', 'All', seasons.length], ...decades.map(d => [`d${d}`, `${d}s`])], selects: [['order', 'Order', [['new', 'Newest first'], ['old', 'Oldest first'], ['races', 'Most races']]]]
      })}<p class="at-small">${PHOTOS}</p>` },
    { path: 'grands-prix', name: 'Grands Prix', title: `All F1 Grands Prix and their winners since 1950 | PitCorner`, about: `Every Grand Prix in the history of Formula 1, from Monaco and Monza to races that were held once. All winners and results since 1950.`,
      body: `${head('F1 Grands Prix since 1950', 'Every Grand Prix with all its winners.')}${finderHtml({
        label: 'Find a Grand Prix', example: 'Name, track or country', look: 'is-races', cards: gps.map(g => grandPrixCard(g, latest)),
        chips: [['', 'All', gps.length], ['now', `In ${latest}`, on], ['gone', 'Not held any more', gps.length - on]],
        selects: [['order', 'Order', [['races', 'Most races'], ['name', 'Name, A to Z'], ['new', 'Newest first'], ['old', 'Oldest first']]], ['decade', 'Held in', [['', 'All years'], ...[...decades].map(d => [d, `${d}s`])]]]
      })}` }
  ].map(p => ({ ...p, end, crumbs: [[p.name, p.path]], changed: end || careers.latest?.ends.at(-1) }));
}


/** Every page: { path, title, about, body, crumbs, end: when the newest result in it ended, for the switch that hides results, changed } */
export async function infoPages() {
  const file = await readJson('careers.json');
  careers = prepare(file);
  teams = teamsOf(careers);
  outlines = (await readJson('tracks/outlines.json')) || {};
  usePhotos(await Promise.all(PHOTO_FILES.map(async f => (await readJson(f)) || {})));
  const seasons = [];
  for (let year = FIRST_OLD_SEASON; year <= careers.through[0]; year++) {
    const s = year <= LAST_OLD_SEASON ? await oldSeason(year) : await newSeason(year);
    // A race that careers.json doesn't have yet would get the wrong pole and winner
    if (s && s.races.length === careers.races[year]?.length) seasons.push(s);
    else console.warn(`No pages for ${year}: careers.json and the results don't agree`);
  }
  const span = [seasons[0].year, seasons.at(-1).year], latest = careers.through[0], end = careers.latest?.ends.at(-1) || null, grandsPrix = new Map();
  for (const season of [...seasons].reverse()) {
    season.races.forEach((race, i) => { const name = careers.races[season.year][i]; grandsPrix.set(name, [...(grandsPrix.get(name) || []), { season, race, i }]); });
  }
  const everyRace = [...grandsPrix.values()].flat();
  setRoot('../');
  const pages = [
    ...careers.drivers.map(d => ({ path: driverPath(d.full_name), crumbs: [['Drivers', 'drivers'], [d.full_name, driverPath(d.full_name)]], who: ['driver', d.full_name], end: d.years.at(-1) === latest ? end : null, changed: d.years.at(-1) === latest ? end : null,
      title: `${d.full_name}: F1 ${d.titles ? 'titles, ' : ''}${d.wins ? 'wins' : 'results'} and career stats | PitCorner`, about: `${driverStory(careers, d)} Season by season, with teams and teammates.`, body: driverHtml(careers, d) })),
    ...teams.teams.map(t => ({ path: teamPath(t.full_name), crumbs: [['Teams', 'teams'], [t.full_name, teamPath(t.full_name)]], who: ['team', t.full_name], end: t.years.at(-1) === latest ? end : null, changed: t.years.at(-1) === latest ? end : null,
      title: `${t.full_name} in F1: ${t.titles ? 'titles, ' : ''}${t.wins ? 'wins' : 'results'} and drivers | PitCorner`, about: `${teamStory(careers, t)} Every driver and season.`, body: teamHtml(careers, t) })),
    ...seasons.flatMap(s => [seasonPage(s, span), ...s.races.map((_, i) => racePage(s, i))]),
    ...[...grandsPrix].map(([name, held]) => grandPrixPage(name, held, everyRace))
  ];
  setRoot('./');
  return [...listPages(seasons, grandsPrix, end), ...pages];
}
