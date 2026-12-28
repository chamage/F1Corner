// =============================================
// PITCORNER — Compare > One team
// The whole history of a team: milestones, runs, drivers, seasons, and its names before and after.
// The maths lives in team-stats.js.
// =============================================

import { finishes, list, long, percent, stepsHtml } from './career.js';
import { loadCareers, longestRun, rankOf, tally } from './career-stats.js';
import { findDriver, stretches } from './driver-finder.js';
import { carOf, loadPhotos, logoOf } from './driver-photos.js';
import { count, esc, numberGroups, resultsTable, surname } from './profile-modal.js';
import { getFavorites } from './favorites.js';
import { chainOf, driversOf, teamsOf, teamStatsOf } from './team-stats.js';
import { getTeamColor, ordinal, textOn } from './utils.js';

const FIND = { title: 'Choose a team', none: 'No team with that name has raced in Formula 1 since 1950.', example: 'Name, for example Lotus', label: 'Find a team' };
let careers = null;
let all = null; // { teams, find }
let team = null;

const raceName = r => `${r.year} ${careers.races[r.year][r.race]}`;
const driverLink = d => `<button type="button" class="pf-link-btn" data-profile="${esc(d.full_name)}">${esc(d.full_name)}</button>`;

/** @param name shows this team, otherwise the last one, the favorite or the most successful */
export async function showTeamCareer(box, name = null) {
  try {
    const [latest] = await Promise.all([loadCareers(), loadPhotos()]);
    // Hiding or showing new results changes the careers
    if (careers !== latest) {
      careers = latest;
      all = teamsOf(careers);
      team = team && all.find(team.full_name);
    }
  } catch (err) {
    console.error('[Team history] Loading failed:', err);
    box.innerHTML = '<div class="no-data"><div class="no-data-text">The team could not be loaded. Check your connection.</div><button type="button" class="text-btn">Try again</button></div>';
    box.querySelector('button').onclick = () => showTeamCareer(box, name);
    return;
  }
  const favorite = getFavorites().team;
  team = (name && all.find(name)) || team || (favorite && all.find(favorite)) || all.teams[0];
  box.innerHTML = pageHtml();
  box.onclick = async e => {
    if (e.target.closest('[data-find]')) {
      const found = await findDriver({ drivers: all.teams }, team, FIND);
      if (found) await showTeamCareer(box, found.full_name);
      box.querySelector('[data-find]')?.focus({ preventScroll: true });
    }
  };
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
          <h3>${name}</h3>
          <div class="pf-sub"><span>${stretches(team.years)}</span></div>
        </div>
        ${car ? `<img class="pf-team-car" src="${esc(car)}" alt="" data-img-error="hide">` : ''}
        ${logo ? `<img class="cp-logo" src="${esc(logo.url)}" alt="" data-img-error="hide">` : ''}
      </header>
      <div class="cp-actions">
        <button type="button" data-find><i class="ic ic-search" aria-hidden="true"></i> Another team</button>
        <button type="button" data-team-compare="${name}"><i class="ic ic-compare" aria-hidden="true"></i> Compare</button>
      </div>
      <p class="tl-headline">${story}</p>
      ${gone.length ? `<p class="tl-note">The results of ${list(gone)} are not in yet, so these numbers may not be complete.</p>` : ''}
      <dl class="pf-stats">
        ${[[s.races, 'Races', ''], [s.wins, 'Wins', `${percent(s.winShare)} of races`], [s.podiums, 'Podiums', `in ${percent(s.podiumShare)} of races`], [s.poles, 'Poles', `${percent(s.poleShare)} of races`]].map(([value, label, note]) =>
          `<div><dt>${value === 1 ? label.replace(/s$/, '') : label}</dt><dd>${value}</dd>${note && value ? `<dd class="pf-note">${note}</dd>` : ''}</div>`).join('')}
      </dl>
      ${chain ? `<h4 class="rp-title">One team, many names</h4>
        <ol class="cp-names">${chain.filter(([, from]) => from <= latest).map(([other, from, to]) =>
          `<li><button type="button" data-team-history="${esc(other)}"${other === team.full_name ? ' aria-current="true"' : ''}>${esc(other)}<small>${from === to ? from : `${from}–${to || (active || other !== team.full_name ? 'now' : latest)}`}</small></button></li>`).join('')}</ol>
        <p class="rc-note">The same team was sold or renamed over the years. The numbers on this page are only for ${name}.</p>` : ''}
      <div class="cp-cols">
        <section><h4 class="rp-title">Milestones</h4>${milestones(s, active)}</section>
        <section><h4 class="rp-title">Where the best car finished</h4>${finishes(s, 'Number of races by the place of the best car. “Out” is every race in which no car was classified.')}</section>
      </div>
      ${records(s)}
      <h4 class="rp-title">Drivers</h4>
      ${long([['Driver'], ['Years'], ['Races', 1], ['Titles', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]],
        drivers.map(g => [driverLink(g.driver), stretches(g.years), g.races, g.titles || '–', g.wins || '–', g.podiums || '–', g.poles || '–']), 'All drivers')}
      <h4 class="rp-title">Season by season</h4>
      <div class="cp-seasons">${resultsTable([['Season'], ['Drivers'], ['Place', 1], ['Races', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]], [...s.seasons].reverse().map(x => [
        `<b>${x.year}</b>`, x.drivers.length > 4 ? `${x.drivers.length} drivers` : x.drivers.map(d => esc(surname(d))).join(', '),
        `${x.champion ? '<i class="ic ic-trophy" role="img" aria-label="Champion"></i> ' : ''}${x.place ? ordinal(x.place) : '–'}${x.live ? '<small>so far</small>' : ''}`,
        x.races.length, x.wins || '–', x.podiums || '–', x.poles || '–']))}</div>
      <h4 class="rp-title">By Grand Prix</h4>
      ${long([['Grand Prix'], ['Races', 1], ['Wins', 1], ['Best', 1]],
        tally(s.list, r => careers.races[r.year][r.race]).map(g => [`<b>${esc(g.key)}</b>`, g.races, g.wins || '–', g.best ? ordinal(g.best) : '–']), 'All Grands Prix')}
      <p class="at-small">Grands Prix only, up to the ${esc(careers.through.join(' '))}. Cars entered by private teams count for the maker of the car, as in the official results. The constructors' championship began in 1958.</p>
    </div>`;
}

/** Firsts and lasts, oldest first */
function milestones(s, active) {
  const races = s.list, rows = [], at = test => races.findIndex(test), nth = i => (i ? `race ${i + 1}` : 'in the first race');
  const by = (r, test) => list([...new Set(r.cars.filter(test).map(c => esc(surname(c.driver))))]);
  const add = (label, i, note) => { if (i >= 0) rows.push([i, label, esc(raceName(races[i])), note(races[i])]); };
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
  if (title) rows.push([races.findLastIndex(r => r.year === title.year) + 0.5, 'First title', String(title.year), `season ${s.seasons.indexOf(title) + 1}`]);
  return stepsHtml(rows);
}

function records(s) {
  const races = s.list, wins = races.filter(r => r.place === 1), top = (items, value) => items.reduce((a, b) => (value(b) > value(a) ? b : a), items[0]);
  const run = test => {
    const r = longestRun(races, test);
    return r.length > 1 ? `${count(r.length, 'race')}<small>${esc(raceName(r.from))} to ${esc(raceName(r.to))}</small>` : null;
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
      ['Longest wait between wins', wait && wait[0] > 1 ? `${count(wait[0], 'race')}<small>ended at the ${esc(raceName(wait[1]))}</small>` : null],
      ['Different Grands Prix won', wins.length ? new Set(wins.map(r => careers.races[r.year][r.race])).size : null],
      ['Drivers', s.drivers], ['Drivers who won', winners || null]
    ]],
    [`Among all ${all.teams.length} teams`, [rank('Constructors\' titles', 'titles'), rank('Drivers\' titles', 'driverTitles'), rank('Wins', 'wins'), rank('Podiums', 'podiums'), rank('Poles', 'poles'), rank('Races', 'races')]]
  ])}</div>`;
}
