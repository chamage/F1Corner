// =============================================
// PITCORNER — Compare two drivers over a season, or careers of drivers and teams (alltime.js, career.js, team-career.js)
// Who leads and by how much, the season's totals side by side, then every race and qualifying.
// Everything comes from the season that is already loaded.
// =============================================

import { getSeasonData, computeStandingsFromSeason } from './season-data.js';
import { getTeamColor, separateColor, $ } from './utils.js';
import { photoAt } from './driver-photos.js';
import { getFavorites, isFavoriteDriver, isFavoriteTeam } from './favorites.js';
import { average, closeProfile, count, esc, isFinish, round2, surname } from './profile-modal.js';
import { choice } from './race-parts.js';
import { showAllTime } from './alltime.js';
import { showCareer } from './career.js';
import { showTeamCareer } from './team-career.js';
import { goTo } from './router.js';

let drivers = [];
let season = null;
let shownYear = null;
let seasonYear = null; // also while it loads
let picked = [null, null]; // codes of the two drivers
let userPicked = false;    // false = still showing the automatic pair
let loadId = 0;

const BLANK_HEADSHOT = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'%3E%3C/svg%3E";
const byCode = code => drivers.find(d => d.name_acronym === code);

window.addEventListener('pitcorner:favorites-changed', () => {
  if (drivers.length > 1 && $('#h2h-pairs')) drawPairs();
});

// ── This season, all time or one driver ──

let mode = 'season';   // 'season' (drivers only), 'all' or 'one'
let kind = 'drivers';  // or 'teams'

function drawMode() {
  const box = $('#h2h-mode'), focused = box.contains(document.activeElement) && document.activeElement.dataset.choose;
  box.innerHTML = choice('Drivers or teams', [['drivers', 'Drivers'], ['teams', 'Teams']], kind) + choice('What to show',
    kind === 'teams' ? [['all', 'All time'], ['one', 'One team']] : [['season', `${seasonYear} season`], ['all', 'All time'], ['one', 'One driver']], mode);
  if (focused) box.querySelector(`[data-choose="${focused}"]`)?.focus({ preventScroll: true });
}

function setMode(next, name = null, who = kind) {
  kind = who;
  mode = kind === 'teams' && next === 'season' ? 'all' : next;
  drawMode();
  $('#h2h-content').hidden = mode !== 'season';
  $('#h2h-alltime').hidden = mode !== 'all';
  $('#h2h-career').hidden = mode !== 'one';
  const teams = kind === 'teams';
  $('#h2h > .section-title').textContent = mode === 'one' ? (teams ? 'Team history' : 'Driver career') : `Compare ${kind}`;
  if (mode === 'all') showAllTime($('#h2h-alltime'), kind, name);
  if (mode === 'one') (teams ? showTeamCareer : showCareer)($('#h2h-career'), name);
}

// What is on screen may hold a result that is now hidden
window.addEventListener('pitcorner:hiding-changed', () => { if (mode !== 'season') setMode(mode); });

document.addEventListener('click', e => {
  const chosen = e.target.closest('#h2h-mode [data-choose]');
  if (chosen) {
    const { choose } = chosen.dataset;
    return ['drivers', 'teams'].includes(choose) ? setMode(mode, null, choose) : setMode(choose);
  }
  // Links in the pop-ups and on other pages
  if (e.target.closest('[data-compare]')) return setMode('season', null, 'drivers');
  const link = e.target.closest('[data-career], [data-profile], [data-team-history], [data-team-compare]');
  if (!link) return;
  closeProfile();
  goTo('h2h');
  const { profile, career, teamHistory, teamCompare } = link.dataset;
  if (teamHistory || teamCompare) setMode(teamHistory ? 'one' : 'all', teamHistory || teamCompare, 'teams');
  else setMode(profile ? 'one' : 'all', profile || career, 'drivers');
  window.scrollTo({ top: 0, behavior: 'instant' });
});

export async function initH2H(year) {
  const id = ++loadId;
  seasonYear = year;
  drawMode();
  const container = $('#h2h-content');
  // The season may still be filling up: this runs again then, so keep what the visitor picked
  const isRefresh = shownYear === year;
  if (!isRefresh) userPicked = false;
  if (isRefresh && container.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;

  try {
    const data = await getSeasonData(year);
    if (id !== loadId) return;
    shownYear = year;
    season = data;
    const raced = (data.races || []).some(r => r.session_name === 'Race' && r.results.length);
    drivers = raced ? computeStandingsFromSeason(data).drivers : [];
    if (drivers.length < 2) {
      container.innerHTML = `<div class="no-data"><div class="no-data-text">${raced ? 'Not enough results to compare drivers yet' : `No finished races in ${year} yet`}</div></div>`;
      return;
    }
    if (!userPicked || !byCode(picked[0]) || !byCode(picked[1])) picked = firstPair();

    container.innerHTML = `
      <div class="hc-picks">
        ${pickerHtml(0)}
        <button type="button" class="tl-swap" id="h2h-swap" aria-label="Swap the two drivers" title="Swap"><i class="ic ic-swap" aria-hidden="true"></i></button>
        ${pickerHtml(1)}
      </div>
      <div class="hc-pairs" id="h2h-pairs" role="group" aria-label="Teammates"></div>
      <div id="h2h-comparison"></div>`;
    container.querySelectorAll('.hc-pick select').forEach((select, i) => select.addEventListener('change', () => {
      const other = picked[1 - i];
      // Choosing the driver who is already on the other side swaps the two
      if (select.value === other) picked = [picked[1], picked[0]];
      else picked[i] = select.value;
      userPicked = true;
      draw();
    }));
    $('#h2h-swap').addEventListener('click', () => { picked.reverse(); userPicked = true; draw(); });
    $('#h2h-pairs').addEventListener('click', e => {
      const pair = e.target.closest('[data-pair]')?.dataset.pair.split('|');
      if (!pair) return;
      picked = pair;
      userPicked = true;
      draw();
    });
    draw();
  } catch (err) {
    console.error('H2H init failed:', err);
    container.innerHTML = '<div class="no-data"><div class="no-data-text">The comparison could not be loaded. Reload the page to try again.</div></div>';
  }
}

function pickerHtml(i) {
  const teams = new Map();
  for (const d of drivers) teams.set(d.team_name || 'Other', [...(teams.get(d.team_name || 'Other') || []), d]);
  return `
    <label class="hc-pick">
      <img alt="" data-img-error="blank" src="${BLANK_HEADSHOT}">
      <select aria-label="${i ? 'Second' : 'First'} driver">${[...teams].map(([team, list]) =>
        `<optgroup label="${esc(team)}">${list.map(d => `<option value="${esc(d.name_acronym)}">${esc(d.full_name)}</option>`).join('')}</optgroup>`).join('')}</select>
    </label>`;
}

/** Two drivers who raced for the same team on the same day, most races together first */
function teammatePairs() {
  const together = new Map();
  const rank = new Map(drivers.map((d, i) => [d.name_acronym, i]));
  for (const race of season.races || []) {
    if (race.session_name === 'Sprint' || !race.drivers || !race.results) continue;
    const raced = new Set(race.results.map(r => r.driver_number));
    const teams = new Map();
    for (const d of race.drivers) {
      if (!d.team_name || d.team_name === 'Unknown' || !raced.has(d.driver_number) || !rank.has(d.name_acronym)) continue;
      teams.set(d.team_name, new Set([...(teams.get(d.team_name) || []), d.name_acronym]));
    }
    for (const members of teams.values()) {
      const list = [...members].sort((a, b) => rank.get(a) - rank.get(b));
      list.forEach((a, i) => list.slice(i + 1).forEach(b => together.set(`${a}|${b}`, (together.get(`${a}|${b}`) || 0) + 1)));
    }
  }
  return [...together].sort((a, b) => b[1] - a[1]).map(([key]) => key.split('|'));
}

/** The visitor's own driver and teammate, or own team, or the top two */
function firstPair() {
  const fav = getFavorites(), pairs = teammatePairs();
  const mine = fav.driver && drivers.find(d => isFavoriteDriver(d.name_acronym));
  if (mine) {
    const pair = pairs.find(p => p.includes(mine.name_acronym));
    const other = pair ? pair.find(code => code !== mine.name_acronym) : drivers.find(d => d !== mine).name_acronym;
    return [mine.name_acronym, other];
  }
  const team = fav.team ? drivers.filter(d => isFavoriteTeam(d.team_name)) : [];
  return (team.length > 1 ? team : drivers).slice(0, 2).map(d => d.name_acronym);
}

function drawPairs() {
  $('#h2h-pairs').innerHTML = `<span>Teammates</span>${teammatePairs().map(pair => {
    const d = byCode(pair[0]);
    const mine = pair.some(isFavoriteDriver) || isFavoriteTeam(d.team_name);
    const on = pair.every(code => picked.includes(code));
    return `<button type="button" data-pair="${esc(pair.join('|'))}" aria-pressed="${on}" style="--team:${getTeamColor(d.team_colour)}">${mine ? '<i class="ic ic-starred fav-inline-star" aria-hidden="true"></i> ' : ''}${pair.map(code => esc(surname(byCode(code)))).join(' and ')}</button>`;
  }).join('')}`;
}

/** Every weekend with a result, oldest first: where both qualified and finished, and the points so far */
function weekends(a, b) {
  const meetings = new Map();
  for (const r of season.races || []) {
    if (!r.results?.length) continue;
    const m = meetings.get(r.meeting_key) || meetings.set(r.meeting_key, { key: r.meeting_key, date: r.date_end, name: r.circuit_short_name }).get(r.meeting_key);
    if (r.session_name === 'Race') Object.assign(m, { race: true, date: r.date_end, name: r.circuit_short_name });
  }
  const of = d => ({
    race: new Map((d.allResults || []).filter(r => !r.isSprint && r.status !== 'ABSENT').map(r => [r.meeting_key, r])),
    quali: new Map((d.qualiEntries || []).map(q => [q.meeting_key, q.position])),
    points: key => (d.allResults || []).filter(r => r.meeting_key === key).reduce((s, r) => s + (r.points || 0), 0)
  });
  const [x, y] = [of(a), of(b)];
  const sum = [0, 0];
  return [...meetings.values()].sort((m, n) => new Date(m.date) - new Date(n.date)).map((m, i) => {
    sum[0] = round2(sum[0] + x.points(m.key));
    sum[1] = round2(sum[1] + y.points(m.key));
    return { ...m, round: i + 1, race: [x.race.get(m.key), y.race.get(m.key)], quali: [x.quali.get(m.key), y.quali.get(m.key)], lead: round2(sum[0] - sum[1]) };
  });
}

function draw() {
  const [a, b] = picked.map(byCode);
  const colors = [getTeamColor(a.team_colour), getTeamColor(b.team_colour)];
  colors[1] = separateColor(colors[0], colors[1]);
  document.querySelectorAll('.hc-pick').forEach((box, i) => {
    const d = [a, b][i];
    box.style.setProperty('--team', colors[i]);
    box.querySelector('select').value = d.name_acronym;
    box.querySelector('img').src = photoAt(d.headshot_url, 80) || BLANK_HEADSHOT;
  });
  drawPairs();

  const rounds = weekends(a, b);
  const names = [a, b].map(d => esc(surname(d)));
  /** -1: the first driver was ahead, 1: the second, 0: can't be said */
  const raceAhead = ({ race: [x, y] }) => (!x || !y || (!isFinish(x) && !isFinish(y)) ? 0 : Math.sign(x.position - y.position));
  const qualiAhead = ({ quali: [x, y] }) => (!x || !y ? 0 : Math.sign(x - y));
  const score = ahead => [rounds.filter(r => ahead(r) < 0).length, rounds.filter(r => ahead(r) > 0).length];
  const races = score(raceAhead), qualis = score(qualiAhead);
  const finishes = [a, b].map(d => (d.allResults || []).filter(r => !r.isSprint && isFinish(r)).map(r => r.position));
  const grids = [a, b].map(d => (d.qualiEntries || []).map(q => q.position));
  const total = d => round2(d.points);

  // [label, [first, second], lower is better]
  const rows = [
    ['Points', [total(a), total(b)]],
    ['Finished ahead', races],
    qualis[0] + qualis[1] && ['Qualified ahead', qualis],
    ['Wins', [a.wins, b.wins]],
    ['Podiums', [a.podiums, b.podiums]],
    grids[0].length && grids[1].length && ['Fastest in qualifying', grids.map(g => g.filter(p => p === 1).length)],
    ['Average finish', finishes.map(f => average(f)), true],
    qualis[0] + qualis[1] && ['Average in qualifying', grids.map(g => average(g)), true],
    ['Best finish', finishes.map(f => (f.length ? Math.min(...f) : null)), true],
    ['Retired', [a, b].map(d => (d.allResults || []).filter(r => !r.isSprint && r.status === 'DNF').length), true]
  ].filter(Boolean);
  const better = ([x, y], low) => {
    if (x === null || y === null || x === undefined || y === undefined || Number(x) === Number(y)) return -1;
    return (Number(x) > Number(y)) !== Boolean(low) ? 0 : 1;
  };

  const lead = round2(total(a) - total(b)), front = lead < 0 ? 1 : 0, back = 1 - front;
  const versus = ([x, y]) => (front ? `${y} to ${x}` : `${x} to ${y}`);
  const headline = `${lead ? `<strong>${names[front]}</strong> ${season.is_fetching_background ? 'has' : 'scored'} ${count(Math.abs(lead), 'point')} more than <strong>${names[back]}</strong>` : `<strong>${names[0]}</strong> and <strong>${names[1]}</strong> have the same number of points`}.${
    races[0] + races[1] ? ` Between the two, it's ${versus(races)} in races${qualis[0] + qualis[1] ? ` and ${versus(qualis)} in qualifying` : ''}.` : ' They never raced each other.'}`;

  const widest = Math.max(1, ...rounds.map(r => Math.abs(r.lead)));
  const above = Math.max(0, ...rounds.map(r => r.lead)), below = Math.max(0, ...rounds.map(r => -r.lead));
  const reach = above + below || 1;
  const cell = (value, ahead, side, out) => `<td class="${ahead ? `is-ahead is-${side}` : ''}${out ? ' is-out' : ''}">${value ?? '–'}</td>`;
  const resultOf = r => (!r ? null : isFinish(r) ? r.position : r.status === 'DNF' ? 'Out' : r.status);

  $('#h2h-comparison').innerHTML = `
    <div class="hc" style="--a:${colors[0]};--b:${colors[1]}">
      <p class="tl-headline">${headline}</p>
      <div class="hc-body">
        <table class="hc-score">
          <thead><tr><th scope="col">${names[0]}</th><td></td><th scope="col">${names[1]}</th></tr></thead>
          <tbody>${rows.map(([label, values, low]) => {
            const win = better(values, low);
            return `<tr><td class="${win === 0 ? 'is-ahead' : ''}">${values[0] ?? '–'}</td><th scope="row">${label}</th><td class="${win === 1 ? 'is-ahead' : ''}">${values[1] ?? '–'}</td></tr>`;
          }).join('')}</tbody>
        </table>
        <div>
          <h4 class="rp-title">Points lead after each race</h4>
          <div class="hc-gap" style="--base:${above + below ? (below / reach) * 100 : 50}%" role="img" aria-label="Points lead after each race">${rounds.map(r =>
            `<span title="After ${esc(r.name)}: ${r.lead ? `${names[r.lead > 0 ? 0 : 1]} by ${Math.abs(r.lead)}` : 'level'}"><i class="${r.lead < 0 ? 'is-b' : 'is-a'}" style="height:${(Math.abs(r.lead) / reach) * 100}%"></i></span>`).join('')}</div>
          <p class="hc-key"><span class="is-a">${names[0]} ahead</span><span class="is-b">${names[1]} ahead</span><span>Biggest lead: ${count(widest, 'point')}</span></p>
          <h4 class="rp-title">Race by race</h4>
          <table class="hc-races">
            <thead>
              <tr><th></th><th colspan="2" scope="colgroup">Qualifying</th><th colspan="2" scope="colgroup">Race</th></tr>
              <tr><th></th>${[0, 1, 0, 1].map(i => `<th scope="col" class="is-${i ? 'b' : 'a'}">${esc([a, b][i].name_acronym)}</th>`).join('')}</tr>
            </thead>
            <tbody>${rounds.map(r => {
              const q = qualiAhead(r), f = raceAhead(r), out = r.race.map(x => x && !isFinish(x));
              return `<tr><th scope="row"><small>${r.round}</small>${esc(r.name)}</th>${cell(r.quali[0], q < 0, 'a')}${cell(r.quali[1], q > 0, 'b')}${cell(resultOf(r.race[0]), f < 0, 'a', out[0])}${cell(resultOf(r.race[1]), f > 0, 'b', out[1])}</tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </div>
    </div>`;
}
