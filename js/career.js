// =============================================
// PITCORNER — The page of one driver (/driver/ayrton-senna)
// A whole career: milestones, runs, results by team, teammate and Grand Prix.
// scripts/build-pages.mjs puts it in the files. page.js draws it again without results the visitor hides.
// The maths lives in career-stats.js.
// =============================================

import { longestRun, rankOf, statsOf, tally, teammatesOf } from './career-stats.js';
import { flagOf, stretches } from './driver-finder.js';
import { isCutout, photoAt, photoCredit, photoOf } from './driver-photos.js';
import { driverPath, grandPrixPath, linkTo, racePath, rootPath, seasonPath, teamPath } from './links.js';
import { count, esc, fold, numberGroups, resultsTable, surname } from './profile-modal.js';
import { teamNameOf } from './team-stats.js';
import { getTeamColor, ordinal, textOn } from './utils.js';

const ROWS = 8; // of a long table; the rest is folded
let careers = null;
let driver = null;

export const percent = v => `${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}%`;
export const list = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const team = id => careers.teams[id][0];
const raceLink = r => { const name = careers.races[r.year][r.race]; return linkTo(racePath(r.year, name), `${r.year} ${esc(name)}`); };
/** The year tells apart teams that had the same name. */
const teamLink = (id, year) => linkTo(teamPath(teamNameOf(team(id), year)), esc(team(id)));

/** One sentence or two about a career, without links */
export function driverStory(all, one) {
  const s = statsOf(all, one, one.years[0], one.years.at(-1)), first = one.years[0], last = one.years.at(-1), active = last === all.through[0];
  const titles = s.seasons.filter(x => x.champion).map(x => x.year), won = [[s.wins, 'win'], [s.podiums, 'podium'], [s.poles, 'pole']].filter(([n]) => n).map(([n, word]) => count(n, word));
  return `${one.full_name} ${active ? `has raced in Formula 1 since ${first}` : first === last ? `raced in Formula 1 in ${first}` : `raced in Formula 1 from ${first} to ${last}`}: ${list([count(s.races, 'race'), ...won])}.${titles.length ? ` World champion in ${list(titles)}.` : ''}`;
}

export function driverHtml(all, one) {
  careers = all;
  driver = one;
  return pageHtml();
}

function pageHtml() {
  const s = statsOf(careers, driver, driver.years[0], driver.years.at(-1)), races = s.list, name = esc(surname(driver));
  const active = driver.years.at(-1) === careers.through[0], last = races.at(-1), teams = tally(races, r => r.team);
  const main = [...teams].sort((a, b) => b.races - a.races)[0].key, color = getTeamColor(careers.teams[main][1]);
  const photo = photoOf({ ...driver, team_name: team(last.team) }, last.year), credit = photoCredit(photo);
  const inOrder = [...new Set(races.map(r => r.team))].map(t => teamLink(t, races.find(r => r.team === t).year));
  const titles = s.seasons.filter(x => x.champion).map(x => x.year);

  const scored = s.seasons.filter(x => x.scored && x.place), best = scored.length ? Math.min(...scored.map(x => x.place)) : null;
  const story = `<strong>${esc(driver.full_name)}</strong> ${active ? `has raced since ${driver.years[0]}` : driver.years.length === 1 ? `raced in ${driver.years[0]}` : `raced from ${driver.years[0]} to ${driver.years.at(-1)}`}, for ${inOrder.length > 4 ? `${inOrder.length} teams` : list(inOrder)}.${
    titles.length ? ` World champion in ${list(titles)}.` : best ? ` Best championship: ${ordinal(best)} in ${list(scored.filter(x => x.place === best).map(x => x.year))}.` : ' Never scored a point.'}`;
  const gone = careers.missing.filter(m => m > driver.years[0] - 2 && m < driver.years.at(-1) + 2);

  return `
    <div class="cp" style="--team:${color};--on-team:${textOn(color)}">
      <header class="pf-head">
        ${titles.length ? `<span class="pf-pos cp-titles"><b>${titles.length}</b><small>${titles.length === 1 ? 'title' : 'titles'}</small></span>` : ''}
        <div class="pf-id">
          <h1>${esc(driver.full_name)}</h1>
          <div class="pf-sub"><span>${flagOf(driver)} ${stretches(driver.years)}</span></div>
        </div>
        ${driver.flag ? `<img class="pf-flag" src="https://flagcdn.com/w640/${esc(driver.flag)}.png" alt="" data-img-error="hide">` : ''}
        <img class="pf-photo${isCutout(photo) ? '' : ' is-framed'}" src="${esc(photoAt(photo, 150))}" alt="" data-img-error="hide">
      </header>
      <div class="cp-actions">
        <a href="${rootPath()}drivers"><i class="ic ic-search" aria-hidden="true"></i> Another driver</a>
        <a href="${rootPath()}compare?driver=${encodeURIComponent(driver.full_name)}"><i class="ic ic-compare" aria-hidden="true"></i> Compare</a>
      </div>
      <p class="tl-headline">${story}</p>
      ${gone.length ? `<p class="tl-note">The results of ${list(gone)} are not in yet, so this career may not be complete.</p>` : ''}
      <dl class="pf-stats">
        ${[[s.races, 'Races', ''], [s.wins, 'Wins', percent(s.winShare)], [s.podiums, 'Podiums', percent(s.podiumShare)], [s.poles, 'Poles', percent(s.poleShare)]].map(([value, label, note]) =>
          `<div><dt>${value === 1 ? label.replace(/s$/, '') : label}</dt><dd>${value}</dd>${note && value ? `<dd class="pf-note">${note} of races</dd>` : ''}</div>`).join('')}
      </dl>
      <div class="cp-cols">
        <section><h2 class="rp-title">Milestones</h2>${milestones(s, active)}</section>
        <section><h2 class="rp-title">Where ${name} finished</h2>${finishes(s)}
          ${teams.length > 1 ? `<h2 class="rp-title">By team</h2>${resultsTable([['Team'], ['Years'], ['Races', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]],
        teams.map(g => [`<b class="cp-team" style="--team:${getTeamColor(careers.teams[g.key][1])}">${teamLink(g.key, Math.min(...g.years))}</b>`, stretches(g.years), g.races, g.wins || '–', g.podiums || '–', g.poles || '–']))}` : ''}</section>
      </div>
      ${records(s)}
      <h2 class="rp-title">Season by season</h2>
      ${resultsTable([['Season'], ['Team'], ['Place', 1], ['Races', 1], ['Wins', 1], ['Podiums', 1], ['Poles', 1]], [...s.seasons].reverse().map(x => [
        `<b>${linkTo(seasonPath(x.year), x.year)}</b>`, x.teams.map(t => (x.races.some(r => r.team === t) ? teamLink(t, x.year) : esc(team(t)))).join(', '),
        `${x.champion ? '<i class="ic ic-trophy" role="img" aria-label="Champion"></i> ' : ''}${x.place ? ordinal(x.place) : '–'}${x.live ? '<small>so far</small>' : ''}`,
        x.races.length, x.wins || '–', x.podiums || '–', x.poles || '–']))}
      <div class="cp-cols">
        <section><h2 class="rp-title">Against teammates</h2>${mates(s)}</section>
        <section><h2 class="rp-title">By Grand Prix</h2>${long([['Grand Prix'], ['Races', 1], ['Wins', 1], ['Podiums', 1], ['Best', 1]],
          tally(races, r => careers.races[r.year][r.race]).map(g => [`<b>${linkTo(grandPrixPath(g.key), esc(g.key))}</b>`, g.races, g.wins || '–', g.podiums || '–', g.best ? ordinal(g.best) : '–']), 'All Grands Prix')}</section>
      </div>
      <p class="at-small">Grands Prix only${active ? `, up to the ${esc(careers.through.join(' '))}` : ''}. Qualifying is the place on the grid where no qualifying result is known, as in most races before 2003.</p>
      ${credit ? `<p class="at-small">Photo: ${esc(credit.author)}, <a href="${esc(credit.page)}" target="_blank" rel="noopener">${esc(credit.license)}, Wikimedia Commons</a>. Cropped.</p>` : ''}
    </div>`;
}

export const long = (head, rows, title) => resultsTable(head, rows.slice(0, ROWS)) + (rows.length > ROWS ? fold(`${title} (${rows.length})`, resultsTable(head, rows)) : '');

/** Firsts and lasts, oldest first */
function milestones(s, active) {
  const races = s.list, ended = r => (r.place ? `finished ${ordinal(r.place)}` : 'not classified');
  const at = test => races.findIndex(test), rows = [];
  const add = (label, i, note) => { if (i >= 0) rows.push([i, label, raceLink(races[i]), note]); };
  const nth = i => (i ? `race ${i + 1}` : 'in the first race');
  const pole = at(r => r.pole), podium = at(r => r.place && r.place <= 3), win = at(r => r.place === 1), points = at(r => r.points);
  add('First race', 0, `${races[0].start ? `qualified ${ordinal(races[0].start)}, ` : ''}${ended(races[0])}`);
  if (podium < 0) add('First top ten', points, `${ordinal(races[points]?.place || 0)}, ${nth(points)}`);
  add('First podium', podium, podium < 0 ? '' : `${ordinal(races[podium].place)}, ${nth(podium)}`);
  add('First pole', pole, nth(pole));
  add('First win', win, nth(win));
  for (const n of [100, 200, 300, 400]) if (races[n - 1]) add(`${n}th race`, n - 1, ended(races[n - 1]));
  const lastWin = races.findLastIndex(r => r.place === 1);
  if (lastWin !== win) add(active ? 'Latest win' : 'Last win', lastWin, `number ${s.wins}`);
  if (races.length > 1) add(active ? 'Latest race' : 'Last race', races.length - 1, ended(races.at(-1)));
  const first = s.seasons.find(x => x.champion);
  if (first) rows.push([races.findLastIndex(r => r.year === first.year) + 0.5, 'First title', linkTo(seasonPath(first.year), first.year), `season ${s.seasons.indexOf(first) + 1}`]);
  return stepsHtml(rows);
}

/** @param rows [order, label, where, note] */
export const stepsHtml = rows => `<ol class="cp-steps">${rows.sort((a, b) => a[0] - b[0]).map(([, label, where, note]) => `<li><span>${label}</span><b>${where}</b><small>${note}</small></li>`).join('')}</ol>`;

/** One column per finishing place */
export function finishes(s, note = 'Number of races by finishing place. “Out” is every race without a classified finish.') {
  const of = test => s.list.filter(test).length;
  const columns = [...Array.from({ length: 10 }, (_, i) => [String(i + 1), of(r => r.place === i + 1)]), ['11+', of(r => r.place > 10)], ['Out', of(r => !r.place)]];
  const most = Math.max(...columns.map(c => c[1]));
  return `<div class="cp-places" role="img" aria-label="${columns.map(([l, n]) => `${l === 'Out' ? 'Not classified' : l}: ${n}`).join(', ')}">${columns.map(([label, n], i) =>
    `<span class="${i < 3 ? 'is-top' : i > 9 ? 'is-low' : ''}"><b>${n || ''}</b><i style="height:calc((100% - 46px) * ${n / most})"></i><small>${label}</small></span>`).join('')}</div>
    <p class="rc-note">${note}</p>`;
}

function records(s) {
  const races = s.list, wins = races.filter(r => r.place === 1), run = test => {
    const r = longestRun(races, test);
    return r.length > 1 ? `${count(r.length, 'race')}<small>${raceLink(r.from)} to ${raceLink(r.to)}</small>` : null;
  };
  const withPlace = r => `<small>${raceLink(r)}</small>`;
  const top = (items, value) => items.reduce((a, b) => (value(b) > value(a) ? b : a), items[0]);
  const known = wins.filter(r => r.start), back = known.length ? top(known, r => r.start) : null;
  const climbs = races.filter(r => r.place && r.start > r.place), climb = climbs.length ? top(climbs, r => r.start - r.place) : null;
  const year = top(s.seasons, x => x.wins), fromPole = wins.filter(r => r.pole).length;
  const waits = wins.map((r, i) => [i ? races.indexOf(r) - races.indexOf(wins[i - 1]) : 0, r]), wait = waits.length > 1 ? top(waits, w => w[0]) : null;
  const rank = (label, key) => [label, driver[key] ? `${ordinal(rankOf(careers.drivers, driver, key))}<small>${driver[key]}</small>` : null];
  return `<div class="cp-records">${numberGroups([
    ['Longest runs', [
      ['Wins', run(r => r.place === 1)], ['Podiums', run(r => r.place && r.place <= 3)], ['Top tens', run(r => r.place && r.place <= 10)],
      ['Classified finishes', run(r => r.place)], ['Pole positions', run(r => r.pole)]
    ]],
    ['Personal bests', [
      ['Most wins in a season', year.wins > 1 ? `${year.wins}<small>${year.year}, from ${count(year.races.length, 'race')}</small>` : null],
      ['Won from furthest back', back && back.start > 1 ? `qualified ${ordinal(back.start)}${withPlace(back)}` : null],
      ['Biggest climb', climb ? `${ordinal(climb.start)} to ${ordinal(climb.place)}${withPlace(climb)}` : null],
      ['Wins from pole', wins.length ? `${fromPole} of ${wins.length}` : null],
      ['Longest wait between wins', wait && wait[0] > 1 ? `${count(wait[0], 'race')}<small>ended at the ${raceLink(wait[1])}</small>` : null],
      ['Different Grands Prix won', wins.length ? new Set(wins.map(r => careers.races[r.year][r.race])).size : null],
      ['Average finish', s.averageFinish?.toFixed(1)], ['Points scored at the time', s.scored ? s.scored.toLocaleString('en') : null]
    ]],
    [`Among all ${careers.drivers.length} drivers`, [rank('Titles', 'titles'), rank('Wins', 'wins'), rank('Podiums', 'podiums'), rank('Poles', 'poles'), rank('Races', 'races')]]
  ])}</div>`;
}

function mates(s) {
  const rows = teammatesOf(careers, driver, s).map(m => {
    const score = ([a, b]) => (a + b ? `<span class="${a > b ? 'cp-up' : ''}">${a}–${b}</span>` : '–');
    return [`${linkTo(driverPath(m.driver.full_name), esc(m.driver.full_name))}<small>${stretches(m.years)}</small>`, m.met, score(m.race), score(m.quali)];
  });
  return rows.length ? long([['Teammate'], ['Races', 1], ['Finished ahead', 1], ['Qualified ahead', 1]], rows, 'All teammates') : '<p class="rc-note">Never had a teammate in the same race.</p>';
}
