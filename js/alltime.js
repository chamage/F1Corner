// =============================================
// PITCORNER — Compare > All time
// Any two drivers since 1950, each over the seasons the visitor picks. The same driver can be on both
// sides, to compare two parts of one career. The maths lives in career-stats.js.
// =============================================

import { bestSeasonOf, duelOf, loadCareers, statsOf } from './career-stats.js';
import { drawRaceLines } from './race-lines.js';
import { choice, showTip } from './race-parts.js';
import { loadPhotos, photoAt, photoCredit, photoOf } from './driver-photos.js';
import { count, esc, surname } from './profile-modal.js';
import { getFavorites } from './favorites.js';
import { findDriver, flagOf, span } from './driver-finder.js';
import { getTeamColor, ordinal, separateColor, $ } from './utils.js';

const PAIRS = [
  ['Lewis Hamilton', 'Michael Schumacher'], ['Ayrton Senna', 'Alain Prost'], ['Max Verstappen', 'Lewis Hamilton'],
  ['Sebastian Vettel', 'Fernando Alonso'], ['Niki Lauda', 'James Hunt'], ['Jim Clark', 'Jackie Stewart']
];
const METRICS = { wins: 'Wins', podiums: 'Podiums', poles: 'Poles', points: 'Points' };
const COUNTS = { wins: r => Number(r.place === 1), podiums: r => Number(r.place > 0 && r.place <= 3), poles: r => Number(r.pole), points: r => r.points };

let careers = null;
let sides = null; // [{ driver, from, to }, ...]
let metric = 'wins';
let now = null;

const whole = driver => ({ driver, from: driver.years[0], to: driver.years.at(-1) });
const percent = v => `${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}%`;

/** Opens the page's all-time half. @param name puts this driver on the first side */
export async function showAllTime(box, name = null) {
  try {
    const [latest] = await Promise.all([loadCareers(), loadPhotos()]);
    // Hiding or showing new results changes the careers
    if (careers !== latest) {
      careers = latest;
      sides = sides?.map(s => {
        const driver = careers.find(s.driver.full_name);
        if (!driver) return null;
        const whole = s.from === s.driver.years[0] && s.to === s.driver.years.at(-1), last = driver.years.at(-1);
        return whole ? { driver, from: driver.years[0], to: last } : { driver, from: Math.min(s.from, last), to: Math.min(s.to, last) };
      });
      if (sides?.includes(null)) sides = null;
    }
  } catch (err) {
    console.error('[All time] Loading failed:', err);
    box.innerHTML = '<div class="no-data"><div class="no-data-text">The careers could not be loaded. Check your connection.</div><button type="button" class="text-btn">Try again</button></div>';
    box.querySelector('button').onclick = () => showAllTime(box, name);
    return;
  }
  const named = name && careers.find(name);
  if (named || !sides) {
    const latest = careers.through[0], code = getFavorites().driver;
    const first = named || (code && careers.drivers.find(d => d.name_acronym === code && d.years.at(-1) === latest)) || careers.find(PAIRS[0][0]);
    const second = [sides?.[1].driver, careers.find(PAIRS[0][0]), careers.find(PAIRS[0][1])].find(d => d && d !== first);
    sides = [whole(first), whole(second)];
  }
  if (!box.querySelector('.hc-picks')) build(box);
  draw();
}

function build(box) {
  box.innerHTML = `
    <div class="hc-picks">
      <div class="at-side" data-side="0"></div>
      <button type="button" class="tl-swap" aria-label="Swap the two sides" title="Swap"><i class="ic ic-swap" aria-hidden="true"></i></button>
      <div class="at-side" data-side="1"></div>
    </div>
    <div class="at-quick">
      <div class="hc-pairs at-frames" role="group" aria-label="Seasons to compare"></div>
      <div class="hc-pairs at-pairs" role="group" aria-label="Well-known pairs"></div>
    </div>
    <div id="at-result"></div>`;

  box.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('tl-swap')) sides.reverse();
    else if (b.dataset.pick) {
      const i = Number(b.dataset.pick), driver = await findDriver(careers, sides[i].driver);
      if (!driver) return;
      sides[i] = whole(driver);
      // The same driver twice: the first half of the career against the second
      if (driver === sides[1 - i].driver && driver.years.length > 1) sides = halves(driver);
    } else if (b.dataset.pair) sides = PAIRS[b.dataset.pair].map(name => whole(careers.find(name)));
    else if (b.dataset.frame) sides = frames().find(f => f.id === b.dataset.frame).sides;
    else if (b.dataset.choose) metric = b.dataset.choose;
    else return;
    draw();
    // What was pressed has been drawn again: keep the keyboard where it was
    const again = ['pick', 'pair', 'frame', 'choose'].find(k => b.dataset[k]);
    if (again && !b.isConnected) box.querySelector(`[data-${again}="${b.dataset[again]}"]`)?.focus({ preventScroll: true });
  });
  box.addEventListener('change', e => {
    const { end } = e.target.dataset;
    if (!end) return;
    const i = Number(e.target.closest('[data-side]').dataset.side), side = { ...sides[i], [end]: Number(e.target.value) };
    if (side.from > side.to) side[end === 'from' ? 'to' : 'from'] = side[end];
    sides[i] = side;
    draw();
    box.querySelector(`[data-side="${i}"] [data-end="${end}"]`).focus({ preventScroll: true });
  });

  let spots = null;
  const result = box.querySelector('#at-result');
  const paint = (hover = null) => { const canvas = result.querySelector('canvas'); if (canvas) spots = drawGraph(canvas, hover); };
  const leave = () => { showTip(''); paint(); };
  const point = e => {
    if (e.target.tagName !== 'CANVAS') return;
    const at = spots?.pointAt(e.clientX - e.target.getBoundingClientRect().left);
    if (at == null) return leave();
    paint(at);
    showTip(tipAt(at), e);
  };
  result.addEventListener('pointermove', point);
  result.addEventListener('pointerdown', point);
  result.addEventListener('pointerout', e => { if (e.target.tagName === 'CANVAS') leave(); });
  result.addEventListener('pointercancel', leave);
  box._paint = paint;
}

function halves(driver) {
  const { years } = driver, middle = Math.ceil(years.length / 2);
  return [{ driver, from: years[0], to: years[middle - 1] }, { driver, from: years[middle], to: years.at(-1) }];
}

/** Ready-made choices of seasons for the two drivers on screen */
function frames() {
  const [a, b] = sides.map(s => s.driver);
  if (a === b) return a.years.length > 1 ? [{ id: 'halves', label: 'First and second half', sides: halves(a) }] : [];
  const list = [{ id: 'all', label: 'Whole careers', sides: [whole(a), whole(b)] }];
  const shared = a.years.filter(y => b.years.includes(y));
  if (shared.length) list.push({ id: 'shared', label: 'Same years', sides: [a, b].map(driver => ({ driver, from: shared[0], to: shared.at(-1) })) });
  if (a.years.length >= 3 && b.years.length >= 3) list.push({ id: 'first', label: 'First 3 seasons', sides: [a, b].map(driver => ({ driver, from: driver.years[0], to: driver.years[2] })) });
  const best = [a, b].map(driver => { const year = bestSeasonOf(careers, driver); return { driver, from: year, to: year }; });
  return [...list, { id: 'best', label: 'Best season', sides: best }];
}

function sideHtml(side, i) {
  const { driver, from, to } = side, options = (years, value) => years.map(y => `<option${y === value ? ' selected' : ''}>${y}</option>`).join('');
  return `
    <button type="button" class="at-name" data-pick="${i}" aria-label="${esc(driver.full_name)}. Choose the ${i ? 'second' : 'first'} driver">
      <img alt="" src="${esc(photoAt(now.photos[i], 80))}" data-img-error="hide">
      <span><b>${esc(driver.full_name)}</b><small>${flagOf(driver)}<span>${esc(now.teams[i])}</span></small></span>
      <i class="ic ic-search" aria-hidden="true"></i>
    </button>
    <div class="at-years">
      <label><span>From</span><select data-end="from">${options(driver.years, from)}</select></label>
      <label><span>to</span><select data-end="to">${options(driver.years, to)}</select></label>
      <button type="button" class="text-btn" data-profile="${esc(driver.full_name)}">Full career</button>
    </div>`;
}

/** The team this driver raced for most in these seasons */
function mainTeam(stats) {
  const races = new Map();
  for (const r of stats.list) races.set(r.team, (races.get(r.team) || 0) + 1);
  return careers.teams[[...races].sort((a, b) => b[1] - a[1])[0][0]];
}

function draw() {
  const stats = sides.map(s => statsOf(careers, s.driver, s.from, s.to)), main = stats.map(mainTeam);
  const colors = main.map(t => getTeamColor(t[1]));
  colors[1] = separateColor(colors[0], colors[1], '#e8eaed');
  const [a, b] = sides, same = a.driver === b.driver, family = !same && surname(a.driver) === surname(b.driver);
  const names = sides.map(s => esc(same ? `${surname(s.driver)} ${span(s)}` : family ? s.driver.full_name : surname(s.driver)));
  const photos = sides.map(s => photoOf({ ...s.driver, team_name: careers.teams[s.driver.seasons[s.to].t.at(-1)][0] }, s.to));
  const teams = stats.map(s => [...new Set(s.seasons.flatMap(x => x.teams))].map(t => careers.teams[t][0]));
  now = { stats, colors, names, photos, teams: teams.map(list => (list.length > 3 ? `${list.length} teams` : list.join(', '))) };

  document.querySelectorAll('.at-side').forEach((el, i) => {
    el.style.setProperty('--team', colors[i]);
    el.innerHTML = sideHtml(sides[i], i);
  });
  const isNow = list => list.every((s, i) => s.driver === sides[i].driver && s.from === sides[i].from && s.to === sides[i].to);
  $('.at-frames').innerHTML = `<span>Seasons</span>${frames().map(f => `<button type="button" data-frame="${f.id}" aria-pressed="${isNow(f.sides)}">${f.label}</button>`).join('')}`;
  $('.at-pairs').innerHTML = `<span>Try</span>${PAIRS.map((pair, i) => {
    const both = pair.map(name => careers.find(name));
    return both.every(Boolean) ? `<button type="button" data-pair="${i}" aria-pressed="${both.every((d, k) => d === sides[k].driver)}">${both.map(d => esc(surname(d))).join(' and ')}</button>` : '';
  }).join('')}`;
  $('#at-result').innerHTML = resultHtml(same);
  $('#h2h-alltime')._paint();
}

function resultHtml(same) {
  const { stats, colors, names } = now, [x, y] = stats, duel = same ? { met: 0 } : duelOf(x, y);
  const both = key => [x[key], y[key]];
  const fixed = v => (v === null ? null : v.toFixed(1));
  // [label, values, how to write them, lower is better (null: neither is better)]
  const groups = [
    ['In total', [
      ['Titles', both('titles')], ['Races', both('races'), String, null], ['Wins', both('wins')], ['Podiums', both('podiums')],
      ['Pole positions', both('poles')], ['Points', both('points'), v => v.toLocaleString('en')]
    ]],
    ['Per race', [
      ['Won', both('winShare'), percent], ['On the podium', both('podiumShare'), percent], ['From pole', both('poleShare'), percent],
      ['Points per race', both('pointsPerRace'), fixed], ['Average finish', both('averageFinish'), fixed, true],
      ['Did not finish', both('outShare'), percent, true], ['Best season', both('bestSeason'), v => (v === null ? null : ordinal(v)), true]
    ]],
    duel.met && [`Against each other, ${count(duel.met, 'race')}`, [
      ['Finished ahead', duel.race], ['Qualified ahead', duel.quali]
    ]]
  ].filter(Boolean);
  const row = ([label, values, write = String, low = false]) => {
    const [one, two] = values, text = values.map(v => (v === null ? null : write(v)));
    const win = low === null || one === null || two === null || text[0] === text[1] ? -1 : (one > two) !== low ? 0 : 1;
    return `<tr><td class="${win === 0 ? 'is-ahead' : ''}">${text[0] ?? '–'}</td><th scope="row">${label}</th><td class="${win === 1 ? 'is-ahead' : ''}">${text[1] ?? '–'}</td></tr>`;
  };

  const partial = i => (!same && sides[i].driver.years.length > stats[i].seasons.length ? ` (${span(sides[i])})` : '');
  const told = i => {
    const { wins, races, titles, winShare } = stats[i], who = `<strong>${same ? names[i] : esc(sides[i].driver.full_name)}</strong>${partial(i)}`;
    if (!wins) return `${who} did not win in ${count(races, 'race')}.`;
    return `${who} won ${wins} of ${count(races, 'race')} (${percent(winShare)})${titles ? ` and ${count(titles, 'title')}` : ''}.`;
  };
  const front = duel.race?.[1] > duel.race?.[0] ? 1 : 0;
  const met = same ? '' : !duel.met ? ' They never raced each other in these seasons.'
    : ` In the ${count(duel.met, 'race')} both took part in, ${duel.race[0] === duel.race[1] ? `each finished ahead ${count(duel.race[0], 'time')}` : `${names[front]} finished ahead ${count(duel.race[front], 'time')} and ${names[1 - front]} ${duel.race[1 - front]}`}.`;

  const gone = careers.missing.filter(m => sides.some(s => m > s.driver.years[0] - 2 && m < s.driver.years.at(-1) + 2));
  const credits = now.photos.map(photoCredit).map((c, i) => c && `${names[i]} by ${esc(c.author)}, <a href="${esc(c.page)}" target="_blank" rel="noopener">${esc(c.license)}, Wikimedia Commons</a>`).filter(Boolean);
  return `
    <div class="hc" style="--a:${colors[0]};--b:${colors[1]}">
      <p class="tl-headline">${told(0)} ${told(1)}${met}</p>
      ${gone.length ? `<p class="tl-note">The results of ${gone.join(' and ')} are not in yet, so these careers are not complete.</p>` : ''}
      <div class="hc-body">
        <table class="hc-score">
          <thead><tr><th scope="col">${names[0]}</th><td></td><th scope="col">${names[1]}</th></tr></thead>
          ${groups.map(([title, rows]) => `<tbody><tr class="at-group"><th colspan="3" scope="rowgroup">${title}</th></tr>${rows.map(row).join('')}</tbody>`).join('')}
        </table>
        <div>
          <h4 class="rp-title">Race after race</h4>
          ${choice('What the graph counts', Object.entries(METRICS), metric)}
          <canvas class="at-graph" role="img" aria-label="${METRICS[metric]} after each race, ${names.join(' and ')}"></canvas>
          <p class="rc-note">${METRICS[metric]} added up from each driver's first race in the chosen seasons, so both lines start at zero.</p>
          <h4 class="rp-title">Season by season</h4>
          ${seasonsHtml()}
        </div>
      </div>
      <p class="at-small">Points use today's system in every era: 25 for a win down to 1 for tenth, Grands Prix only. At the time, ${names[0]} scored ${x.scored.toLocaleString('en')} and ${names[1]} ${y.scored.toLocaleString('en')}, sprints included.
        Where no qualifying result is known, as in most races before 2003, the place on the grid counts. Results up to the ${esc(careers.through.join(' '))}.</p>
      ${credits.length ? `<p class="at-small">Photos: ${credits.join('; ')}. Cropped.</p>` : ''}
    </div>`;
}

/** Year next to year when they mostly raced at the same time, otherwise first season next to first season */
function seasonsHtml() {
  const [a, b] = now.stats.map(s => s.seasons), together = a.filter(s => b.some(t => t.year === s.year)).length * 2 >= Math.min(a.length, b.length);
  const rows = together
    ? [...new Set([...a, ...b].map(s => s.year))].sort((x, y) => x - y).map(year => [a, b].map(list => list.find(s => s.year === year)))
    : Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]);
  const cells = (s, other, side) => (!s ? '<td></td><td></td><td></td>' : `
    <th scope="row">${s.year}<small>${s.teams.map(t => esc(careers.teams[t][0].replace(/ (F1 Team|Racing)$/, ''))).join(', ')}</small></th>
    <td class="${s.place && other?.place && s.place < other.place ? `is-ahead is-${side}` : ''}">${s.champion ? '<i class="ic ic-trophy" role="img" aria-label="Champion"></i> ' : ''}${s.place ? ordinal(s.place) : '–'}${s.live ? '<small>so far</small>' : ''}</td>
    <td>${s.wins || '–'}</td>`);
  return `
    <table class="hc-races at-seasons">
      <thead>
        <tr>${now.names.map((n, i) => `<th colspan="3" scope="colgroup" class="is-${i ? 'b' : 'a'}">${n}</th>`).join('')}</tr>
        <tr>${'<th scope="col">Season</th><th scope="col">Place</th><th scope="col">Wins</th>'.repeat(2)}</tr>
      </thead>
      <tbody>${rows.map(([x, y]) => `<tr>${cells(x, y, 'a')}${cells(y, x, 'b')}</tr>`).join('')}</tbody>
    </table>`;
}

// ── Graph ──

const totals = list => { let sum = 0; return [0, ...list.map(r => (sum += COUNTS[metric](r)))]; };
const step = (high, most) => [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].find(n => high / n <= most) || 5000;

function drawGraph(canvas, hover) {
  const data = now.stats.map(s => totals(s.list)), last = Math.max(...data.map(d => d.length)) - 1, high = Math.max(1, ...data.flat());
  const phone = innerWidth < 600, across = step(last, phone ? 4 : 8), up = step(high, 5);
  const xTicks = [[0, 'Start']];
  for (let i = across; i < last; i += across) xTicks.push([i, String(i)]);
  xTicks.push([last, `${last} races`]);
  const code = i => (sides[0].driver === sides[1].driver ? span(sides[i]) : surname(sides[i].driver));
  const spots = drawRaceLines(canvas, {
    lines: data.map((d, i) => ({ dn: i, code: code(i), color: now.colors[i], lit: true, data: d })),
    bands: [], outside: true, from: 0, to: last, low: 0, high: high * 1.05, xTicks, hover,
    yTicks: Array.from({ length: Math.floor((high * 1.05) / up) + 1 }, (_, i) => [i * up, (i * up).toLocaleString('en')]), padLeft: 44, padRight: 18 + 7.2 * Math.max(...[0, 1].map(i => code(i).length))
  });
  canvas._redraw = () => $('#h2h-alltime')._paint();
  return spots;
}

function tipAt(i) {
  if (!i) return '<strong>Before the first race</strong>';
  return `<strong>After ${count(i, 'race')}</strong>${now.stats.map((s, k) => {
    const r = s.list[i - 1], all = totals(s.list);
    return `<span style="--team:${now.colors[k]}">${now.names[k]}<b>${(all[i] ?? all.at(-1)).toLocaleString('en')}</b></span><small class="at-when">${r ? `${r.year} ${esc(careers.races[r.year][r.race])}${r.place ? `, ${ordinal(r.place)}` : ', not classified'}` : `stopped after ${s.list.length}`}</small>`;
  }).join('')}`;
}
