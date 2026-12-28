// =============================================
// PITCORNER — The page of one team (/team/ferrari)
// Its whole history: milestones, runs, drivers, seasons, and its names before and after.
// Made and drawn like the page of a driver, see career.js. The maths lives in team-stats.js.
// =============================================

import { finishes, list, long, percent, stepsHtml } from './career.js';
import { longestRun, rankOf, tally } from './career-stats.js';
import { stretches } from './driver-finder.js';
import { carOf, logoOf } from './driver-photos.js';
import { driverPath, grandPrixPath, linkTo, racePath, rootPath, seasonPath, teamPath } from './links.js';
import { count, esc, numberGroups, resultsTable, surname } from './profile-modal.js';
import { chainOf, driversOf, teamsOf, teamStatsOf } from './team-stats.js';
import { getTeamColor, ordinal, textOn } from './utils.js';

let careers = null;
let all = null; // { teams, find }
let team = null;

const raceLink = r => { const name = careers.races[r.year][r.race]; return linkTo(racePath(r.year, name), `${r.year} ${esc(name)}`); };
const driverLink = d => linkTo(driverPath(d.full_name), esc(d.full_name));

/** One sentence or two about a team, without links */
export function teamStory(file, one) {
  const first = one.years[0], last = one.years.at(-1), won = [[one.wins, 'win'], [one.podiums, 'podium'], [one.poles, 'pole']].filter(([n]) => n).map(([n, word]) => count(n, word));
  const titles = [[one.titles, 'constructors\''], [one.driverTitles, 'drivers\'']].filter(([n]) => n).map(([n, whose]) => `${n} ${whose} ${n === 1 ? 'title' : 'titles'}`);
  return `${one.full_name} ${last === file.through[0] ? (first === last ? `is new in Formula 1 in ${first}` : `has raced in Formula 1 since ${first}`) : first === last ? `raced in Formula 1 in ${first}` : `raced in Formula 1 between ${first} and ${last}`}: ${list([count(one.races, 'race'), ...won])}.${titles.length ? ` It won ${list(titles)}.` : ''}`;
}

export function teamHtml(file, one) {
  careers = file;
  all = teamsOf(file);
  team = one;
  return pageHtml();
}

function pageHtml() {
  const s = teamStatsOf(careers, team, team.years[0], team.years.at(-1)), latest = careers.through[0], name = esc(team.full_name);
  const active = team.years.at(-1) === latest, color = getTeamColor(team.color), year = team.years.at(-1), car = carOf(team.full_name, year, 430), logo = !car && logoOf(team.full_name, year, 96);
  const own = s.seasons.filter(x => x.champion).map(x => x.year), theirs = s.seasons.filter(x => x.driverTitle), drivers = driversOf(s), chain = chainOf(team);
  const said = years => (years.length > 4 ? `, the last in ${years.at(-1)}` : ` in ${list(years)}`), placed = s.seasons.filter(x => x.place), best = s.bestSeason;
  const first = s.list.find(r => r.place === 1);
  const story = `<strong>${name}</strong> ${active ? (team.years.length === 1 ? `is new in ${latest}` : `has raced since ${team.years[0]}`) : team.years.length === 1 ? `raced in ${team.years[0]}` : `raced from ${team.years[0]} to ${team.years.at(-1)}`}${team.years.at(-1) - team.years[0] >= team.years.length ? ', with breaks' : ''}.${
    own.length ? ` It won ${own.length === 1 ? `the constructors' title in ${own[0]}` : `${own.length} constructors' titles${said(own)}`}.` : best ? ` Best championship: ${ordinal(best)} in ${list(placed.filter(x => x.place === best).map(x => x.year))}.` : ''}${
    theirs.length ? ` ${theirs.length === 1 ? 'Drivers\' champion' : `${theirs.length} drivers' titles`}${theirs.length > 4 ? `, the last with ${esc(theirs.at(-1).driverTitle.full_name)} in ${theirs.at(-1).year}` : `: ${list([...new Set(theirs.map(x => x.driverTitle))].map(d => `${esc(d.full_name)} in ${list(theirs.filter(x => x.driverTitle === d).map(x => x.year))}`))}`}.` : ''}${
    first ? '' : ' It never won a race.'}`;
  const gone = careers.missing.filter(m => m > team.years[0] - 2 && m < team.years.at(-1) + 2);

  return `
    <div class="cp" style="--team:${color};--on-team:${textOn(color)}">
      <header class="pf-head${car ? ' has-car' : ''}">
        ${own.length ? `<span class="pf-pos cp-titles"><b>${own.length}</b><small>${own.length === 1 ? 'title' : 'titles'}</small></span>` : ''}
        <div class="pf-id">
          <h1>${name}</h1>
          <div class="pf-sub"><span>${stretches(team.years)}</span></div>
        </div>
        ${car ? `<img class="pf-team-car" src="${esc(car)}" alt="" data-img-error="hide">` : ''}
        ${logo ? `<img class="cp-logo" src="${esc(logo.url)}" alt="" data-img-error="hide">` : ''}
      </header>
      <div class="cp-actions">
        <a href="${rootPath()}teams"><i class="ic ic-search" aria-hidden="true"></i> Another team</a>
        <a href="${rootPath()}compare?team=${encodeURIComponent(team.full_name)}"><i class="ic ic-compare" aria-hidden="true"></i> Compare</a>
      </div>
      <p class="tl-headline">${story}</p>
      ${gone.length ? `<p class="tl-note">The results of ${list(gone)} are not in yet, so these numbers may not be complete.</p>` : ''}
      <dl class="pf-stats">
        ${[[s.races, 'Races', ''], [s.wins, 'Wins', `${percent(s.winShare)} of races`], [s.podiums, 'Podiums', `in ${percent(s.podiumShare)} of races`], [s.poles, 'Poles', `${percent(s.poleShare)} of races`]].map(([value, label, note]) =>
          `<div><dt>${value === 1 ? label.replace(/s$/, '') : label}</dt><dd>${value}</dd>${note && value ? `<dd class="pf-note">${note}</dd>` : ''}</div>`).join('')}
      </dl>
      ${chain ? `<h2 class="rp-title">One team, many names</h2>
        <ol class="cp-names">${chain.filter(([, from]) => from <= latest).map(([other, from, to]) =>
          `<li><a href="${rootPath()}${teamPath(other)}"${other === team.full_name ? ' aria-current="true"' : ''}>${esc(other)}<small>${from === to ? from : `${from}–${to || (active || other !== team.full_name ? 'now' : latest)}`}</small></a></li>`).join('')}</ol>
        <p class="rc-note">The same team was sold or renamed over the years. The numbers on this page are only for ${name}.</p>` : ''}
      <div class="cp-cols">
        <section><h2 class="rp-title">Milestones</h2>${milestones(s, active)}</section>
        <section><h2 class="rp-title">Where the best car finished</h2>${finishes(s, 'Number of races by the place of the best car. “Out” is every race in which no car was classified.')}</section>
      </div>
      ${records(s)}
      <h2 class="rp-title">Drivers</h2>
      ${long([['Driver'], ['Years'], ['Races', 1], ['Titles', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]],
        drivers.map(g => [driverLink(g.driver), stretches(g.years), g.races, g.titles || '–', g.wins || '–', g.podiums || '–', g.poles || '–']), 'All drivers')}
      <h2 class="rp-title">Season by season</h2>
      <div class="cp-seasons">${resultsTable([['Season'], ['Drivers'], ['Place', 1], ['Races', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]], [...s.seasons].reverse().map(x => [
        `<b>${linkTo(seasonPath(x.year), x.year)}</b>`, x.drivers.length > 4 ? `${x.drivers.length} drivers` : x.drivers.map(d => linkTo(driverPath(d.full_name), esc(surname(d)))).join(', '),
        `${x.champion ? '<i class="ic ic-trophy" role="img" aria-label="Champion"></i> ' : ''}${x.place ? ordinal(x.place) : '–'}${x.live ? '<small>so far</small>' : ''}`,
        x.races.length, x.wins || '–', x.podiums || '–', x.poles || '–']))}</div>
      <h2 class="rp-title">By Grand Prix</h2>
      ${long([['Grand Prix'], ['Races', 1], ['Wins', 1], ['Best', 1]],
        tally(s.list, r => careers.races[r.year][r.race]).map(g => [`<b>${linkTo(grandPrixPath(g.key), esc(g.key))}</b>`, g.races, g.wins || '–', g.best ? ordinal(g.best) : '–']), 'All Grands Prix')}
      <p class="at-small">Grands Prix only${active ? `, up to the ${esc(careers.through.join(' '))}` : ''}. Cars entered by private teams count for the maker of the car, as in the official results. The constructors' championship began in 1958.</p>
    </div>`;
}

/** Firsts and lasts, oldest first */
function milestones(s, active) {
  const races = s.list, rows = [], at = test => races.findIndex(test), nth = i => (i ? `race ${i + 1}` : 'in the first race');
  const by = (r, test) => list([...new Set(r.cars.filter(test).map(c => esc(surname(c.driver))))]);
  const add = (label, i, note) => { if (i >= 0) rows.push([i, label, raceLink(races[i]), note(races[i])]); };
  const won = c => c.place === 1, pole = at(r => r.pole), podium = at(r => r.podiums), win = at(r => r.place === 1), oneTwo = at(r => r.oneTwo);
  add('First race', 0, r => (r.place ? `best car ${ordinal(r.place)}` : 'no car classified'));
  if (podium < 0) add('First top ten', at(r => r.points), r => `${by(r, c => c.place === r.place)}, ${ordinal(r.place)}`);
  add('First podium', podium, r => `${by(r, c => c.place === r.place)}, ${nth(podium)}`);
  add('First pole', pole, r => `${by(r, c => c.pole)}, ${nth(pole)}`);
  add('First win', win, r => `${by(r, won)}, ${nth(win)}`);
  add('First one-two', oneTwo, r => by(r, c => c.place === 1 || c.place === 2));
  let wins = 0;
  races.forEach((r, i) => { if (r.place === 1 && ++wins % 100 === 0) add(`${wins}th win`, i, x => by(x, won)); });
  if (races.length >= 500) for (let n = 500; n <= races.length; n += 500) add(`${n}th race`, n - 1, r => (r.place ? `best car ${ordinal(r.place)}` : 'no car classified'));
  const lastWin = races.findLastIndex(r => r.place === 1);
  if (lastWin !== win) add(active ? 'Latest win' : 'Last win', lastWin, r => `${by(r, won)}, number ${s.wins}`);
  if (races.length > 1) add(active ? 'Latest race' : 'Last race', races.length - 1, r => (r.place ? `best car ${ordinal(r.place)}` : 'no car classified'));
  const title = s.seasons.find(x => x.champion);
  if (title) rows.push([races.findLastIndex(r => r.year === title.year) + 0.5, 'First title', linkTo(seasonPath(title.year), title.year), `season ${s.seasons.indexOf(title) + 1}`]);
  return stepsHtml(rows);
}

function records(s) {
  const races = s.list, wins = races.filter(r => r.place === 1), top = (items, value) => items.reduce((a, b) => (value(b) > value(a) ? b : a), items[0]);
  const run = test => {
    const r = longestRun(races, test);
    return r.length > 1 ? `${count(r.length, 'race')}<small>${raceLink(r.from)} to ${raceLink(r.to)}</small>` : null;
  };
  const year = top(s.seasons, x => x.wins), share = top(s.seasons.filter(x => x.races.length >= 5), x => x.wins / x.races.length);
  const waits = wins.map((r, i) => [i ? races.indexOf(r) - races.indexOf(wins[i - 1]) : 0, r]), wait = waits.length > 1 ? top(waits, w => w[0]) : null;
  const winners = new Set(races.flatMap(r => r.cars.filter(c => c.place === 1).map(c => c.driver))).size;
  const rank = (label, key) => [label, team[key] ? `${ordinal(rankOf(all.teams, team, key))}<small>${team[key]}</small>` : null];
  return `<div class="cp-records">${numberGroups([
    ['Longest runs', [
      ['Wins', run(r => r.place === 1)], ['Podiums', run(r => r.podiums)], ['Top tens', run(r => r.place && r.place <= 10)], ['Pole positions', run(r => r.pole)], ['Races without a win', wins.length ? run(r => r.place !== 1) : null]
    ]],
    ['Team bests', [
      ['Most wins in a season', year.wins > 1 ? `${year.wins}<small>${year.year}, from ${count(year.races.length, 'race')}</small>` : null],
      ['Most dominant season', share?.wins > 1 ? `won ${percent((share.wins / share.races.length) * 100)}<small>${share.year}, ${share.wins} of ${share.races.length}</small>` : null],
      ['First and second', s.oneTwos || null],
      ['Longest wait between wins', wait && wait[0] > 1 ? `${count(wait[0], 'race')}<small>ended at the ${raceLink(wait[1])}</small>` : null],
      ['Different Grands Prix won', wins.length ? new Set(wins.map(r => careers.races[r.year][r.race])).size : null],
      ['Drivers', s.drivers], ['Drivers who won', winners || null]
    ]],
    [`Among all ${all.teams.length} teams`, [rank('Constructors\' titles', 'titles'), rank('Drivers\' titles', 'driverTitles'), rank('Wins', 'wins'), rank('Podiums', 'podiums'), rank('Poles', 'poles'), rank('Races', 'races')]]
  ])}</div>`;
}
