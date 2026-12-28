// =============================================
// PITCORNER — F1 grid
// Nine squares a day, each for a driver who meets the condition of its row and of its column.
// The rules live in grid-engine.js, the page around it in games.js.
// =============================================

import { loadCareers } from './career-stats.js';
import { dayNumber, loadResults, saveResults, summary } from './daily-engine.js';
import { findDriver, span } from './driver-finder.js';
import { announce, countsHtml, dateOf, loadDays, nextHtml, noPuzzle, redraw, shareCard, shareHtml, statsHtml } from './game-parts.js';
import { GRID_GUESSES, answersFor, conditionsOf, flagOfCondition, labelOf, meets, missOf, sentenceOf } from './grid-engine.js';
import { count, esc, surname } from './profile-modal.js';
import { gridSquares } from './share-card.js';
import { ask } from './ask.js';
import { driverPath, linkTo } from './links.js';

// { day: { g: [[square, driver, right], ...], end: 'won' | 'lost' } }
const STORE = 'pitcorner_grid';
const CELLS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

let careers = null;
let schedule = null;

const driverOf = key => careers.drivers.find(d => d.key === key);
const todayOf = (results, day) => results[day] || { g: [] };
const filledOf = today => new Map(today.g.filter(g => g[2]).map(([cell, key]) => [cell, key]));
const leftOf = today => GRID_GUESSES - today.g.length;
const run = (results, day) => summary(results, day, { total: GRID_GUESSES, keeps: () => true });

async function load() {
  [careers, schedule] = await Promise.all([loadCareers({ all: true }), loadDays('grids')]);
}

const edge = (condition, scope) => {
  const flag = flagOfCondition(condition);
  return `<th scope="${scope}">${flag ? `<img src="https://flagcdn.com/w80/${flag}.png" alt="" data-img-error="hide">` : ''}<span>${esc(labelOf(condition))}</span></th>`;
};

/** told: drivers already named as an answer in another square */
function squareHtml(grid, today, filled, cell, told) {
  const driver = driverOf(filled.get(cell)), what = conditionsOf(grid, cell).map(labelOf).join(', ');
  if (driver) {
    const isNew = today.g.at(-1)[0] === cell && today.fresh;
    return `<td class="is-yes${isNew ? ' is-new' : ''}"><b>${esc(surname(driver))}</b><small>${span({ from: driver.years[0], to: driver.years.at(-1) })}</small></td>`;
  }
  const all = answersFor(careers, grid, cell);
  if (!today.end) {
    const used = new Set(filled.values()), left = all.filter(d => !used.has(d.key)).length, words = left ? count(left, 'driver') : 'None left';
    return `<td><button type="button" data-do="pick" data-cell="${cell}" aria-label="Name a driver: ${esc(what)}. ${left ? `${words} possible` : words}."><i class="ic ic-plus" aria-hidden="true"></i><small>${words}</small></button></td>`;
  }
  const free = all.filter(d => !told.has(d.key)), names = (free.length ? free : all).slice(0, 2);
  for (const d of names) told.add(d.key);
  return `<td class="is-missed"><small>${all.length > names.length ? `${all.length} answers, such as` : 'Could be'}</small>${names.map(d => `${linkTo(driverPath(d.full_name), esc(surname(d)), 'pf-link-btn')}`).join('')}</td>`;
}

let fresh = false; // a square was filled just now

function draw(box, day) {
  const grid = day > 0 ? schedule.days[day - 1] : null;
  if (!grid) return noPuzzle(box);
  const results = loadResults(STORE), today = { ...todayOf(results, day), fresh }, filled = filledOf(today), last = today.g.at(-1);
  const told = new Set(filled.values());
  fresh = false;
  // Why the last name was wrong
  const wrong = last && !last[2] && driverOf(last[1]), misses = wrong ? conditionsOf(grid, last[0]).filter(c => !meets(careers, wrong, c)).map(missOf) : [];
  box.innerHTML = `
    ${today.end ? `
      <p class="tl-headline"><strong>${filled.size === 9 ? `You filled the whole grid with ${count(today.g.length, 'guess', 'guesses')}.` : `You filled ${filled.size} of 9 squares.`}</strong></p>
      <div class="dg-actions gg-actions">${shareHtml}${nextHtml('Next grid')}</div>` : `
      <p class="tl-headline">${today.g.length ? `<strong>${filled.size} of 9 filled, ${count(leftOf(today), 'guess', 'guesses')} left.</strong>
        ${wrong && misses.length ? `<span class="gg-wrong">${esc(wrong.full_name)} ${misses.join(' and ')}.</span>` : ''}`
        : `Name a driver for each square who fits <strong>both its row and its column</strong>. You have ${GRID_GUESSES} guesses for the nine squares.`}</p>`}
    <table class="gg-board">
      <thead><tr><td></td>${grid.c.map(c => edge(c, 'col')).join('')}</tr></thead>
      <tbody>${grid.r.map((r, i) => `<tr>${edge(r, 'row')}${[0, 1, 2].map(c => squareHtml(grid, today, filled, i * 3 + c, told)).join('')}</tr>`).join('')}</tbody>
    </table>
    ${today.end ? endHtml(day, results, filled.size) : `
      <div class="dg-how">
        <p class="rc-note">The number in a square is how many drivers you can still name there. Each driver can be used once. A team counts from one race for it, also years ago or with another engine. Results are those since 1950.</p>
        ${today.g.length ? '<button type="button" class="text-btn" data-do="stop">Give up and see answers</button>' : ''}
      </div>`}`;
}

function endHtml(day, results, filled) {
  const s = run(results, day), ended = Object.values(results).filter(r => r.end).map(r => r.g.filter(g => g[2]).length);
  const times = n => ended.filter(x => x === n).length, average = ended.reduce((a, b) => a + b, 0) / ended.length;
  return `
    <div class="dg-end">
      <div class="dg-stats">
        ${statsHtml([[s.played, 'Played'], [Math.round(average * 10) / 10, 'Squares on average'], [s.streak, 'Days in a row'], [s.best, 'Best streak']])}
        ${countsHtml('Squares filled', [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map(n => [n, times(n)]), 9 - filled)}
      </div>
      <p class="rc-note">Your results are kept on this device only.</p>
    </div>`;
}

function save(day, today) {
  const results = loadResults(STORE);
  results[day] = today;
  saveResults(results, STORE);
}

async function pick(day, button) {
  const cell = Number(button.dataset.cell), grid = schedule.days[day - 1], both = conditionsOf(grid, cell);
  const used = new Set(filledOf(todayOf(loadResults(STORE), day)).values());
  const drivers = careers.drivers.filter(d => !used.has(d.key));
  const driver = await findDriver({ drivers }, null, { title: `Who ${both.map(sentenceOf).map(esc).join(' and ')}?`, namesOnly: true, none: 'No driver with that name, or already used.' });
  if (!driver) return;
  const today = todayOf(loadResults(STORE), day);
  if (dayNumber() !== day || today.end || filledOf(today).has(cell)) return redraw(); // midnight passed, or played in another tab
  const right = both.every(c => meets(careers, driver, c));
  today.g.push([cell, driver.key, right]);
  if (filledOf(today).size === 9) today.end = 'won';
  else if (!leftOf(today)) today.end = 'lost';
  save(day, today);
  fresh = right;
  redraw(today.end ? '[data-do="share"]' : right ? '[data-do="pick"]' : `[data-cell="${cell}"]`, Boolean(today.end));
  announce(`${driver.full_name}: ${right ? 'right' : both.filter(c => !meets(careers, driver, c)).map(missOf).join(' and ')}. ${filledOf(today).size} of 9 filled.`);
}

async function stop(day) {
  const answer = await ask({ title: 'Finish this grid?', text: 'You will see answers for the empty squares and can\'t go on today.', options: [{ value: 'stop', label: 'Finish' }], no: 'Keep playing' });
  const today = todayOf(loadResults(STORE), day);
  if (answer !== 'stop' || today.end || !today.g.length) return;
  today.end = 'lost';
  save(day, today);
  redraw('[data-do="share"]', true);
}

function share(day, button) {
  const grid = schedule.days[day - 1], results = loadResults(STORE), today = results[day], filled = filledOf(today), { streak } = run(results, day);
  return shareCard(button, `f1-grid-${day}`, 'grid', {
    title: 'F1 grid', date: dateOf(day), color: filled.size === 9 ? 'yes' : filled.size ? 'near' : 'red', big: filled.size, small: 'of 9', emblem: 'grid',
    lines: [filled.size === 9 ? 'The whole grid' : `${count(filled.size, 'square')} filled`, `With ${count(today.g.length, 'guess', 'guesses')}`, streak > 1 && `${streak} days in a row`],
    body: gridSquares({ rows: grid.r.map(labelOf), columns: grid.c.map(labelOf), filled: CELLS.map(c => filled.has(c)) })
  });
}

export const gridGame = {
  id: 'grid', tab: 'Grid', title: 'F1 grid', icon: 'tiles', store: STORE, daily: true, load, draw,
  home(day) {
    const results = loadResults(STORE), today = todayOf(results, day), filled = filledOf(today).size;
    return { done: Boolean(today.end), streak: run(results, day).streak, text: today.end ? `${filled} of 9 squares filled` : today.g.length ? `${filled} of 9 filled, ${leftOf(today)} left` : 'Nine squares, nine drivers' };
  },
  act: { pick, stop, share }
};
