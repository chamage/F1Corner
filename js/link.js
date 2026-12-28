// =============================================
// PITCORNER — Driver link
// Two drivers a day. The visitor gets from one to the other by naming teammates, step by step.
// The rules live in link-engine.js, the page around it in games.js.
// =============================================

import { ask } from './ask.js';
import { loadCareers } from './career-stats.js';
import { dayNumber, loadResults, saveResults, summary } from './daily-engine.js';
import { findDriver, flagOf, span, stretches } from './driver-finder.js';
import { announce, countsHtml, dateOf, loadDays, nextHtml, noPuzzle, redraw, shareCard, shareHtml, statsHtml } from './game-parts.js';
import { LINK_TRIES, areMates, countWays, sharedBy, shortestWay, stepsFrom, teamsOfDriver } from './link-engine.js';
import { count, esc, surname } from './profile-modal.js';
import { linkChain } from './share-card.js';
import { driverPath, linkTo } from './links.js';

// { day: { g: [[driver, 'yes' closer | 'near' a teammate, but no closer | 'no', whose teammate], ...], way: [drivers named so far], end: 'won' | 'lost' } }
const STORE = 'pitcorner_link';

let careers = null;
let schedule = null;

const driverOf = key => careers.drivers.find(d => d.key === key);
const todayOf = (results, day) => results[day] || { g: [], way: [] };
const leftOf = today => LINK_TRIES - today.g.length;
const run = (results, day) => summary(results, day, { total: LINK_TRIES });
const between = n => `${count(n, 'driver')} in between`;

async function load() {
  [careers, schedule] = await Promise.all([loadCareers({ all: true }), loadDays('links')]);
}

function puzzleOf(day) {
  const pair = day > 0 ? schedule.days[day - 1]?.map(driverOf) : null;
  return pair?.every(Boolean) ? { from: pair[0], to: pair[1], least: stepsFrom(careers, pair[1]).get(pair[0]) - 1 } : null;
}

const years = d => span({ from: d.years[0], to: d.years.at(-1) });
const together = (a, b) => sharedBy(careers, a, b).map(s => `${esc(s.team)} ${stretches(s.years)}`).join(', ');
const teamsHtml = d => `<p class="dl-teams">${teamsOfDriver(careers, d).map(s => `<span><b>${esc(s.team)}</b> ${stretches(s.years)}</span>`).join('')}</p>`;

/** One driver in the chain. teams: also where they raced, for the two ends that have to meet */
function cardHtml(d, { teams = false, kind = '', side = '' } = {}) {
  return `<div class="dl-card ${kind}">${flagOf(d)}<div><h3>${esc(d.full_name)}</h3>${teams ? teamsHtml(d) : `<p>${years(d)}</p>`}</div>${side}</div>`;
}

/** A finished chain, with the team that joins each pair and links to the careers */
const wayHtml = way => `<ol class="dl-way">${way.map((d, i) => `<li>${i ? `<p class="dl-join">${together(way[i - 1], d)}</p>` : ''}
  <div class="dl-card ${i && i < way.length - 1 ? '' : 'is-end'}">${flagOf(d)}<div><h3>${linkTo(driverPath(d.full_name), esc(d.full_name), 'pf-link-btn')}</h3><p>${years(d)}</p></div></div></li>`).join('')}</ol>`;

/** Why a name was wrong */
function missOf(driver, last) {
  const own = teamsOfDriver(careers, driver), other = teamsOfDriver(careers, last);
  const both = own.find(s => other.some(o => o.team === s.team));
  return both ? `${driver.full_name} raced for ${both.team} too, but never in the same race as ${last.full_name}` : `${driver.full_name} and ${last.full_name} were never teammates`;
}

function saidOf(today, to) {
  const [key, hit, from] = today.g.at(-1), driver = driverOf(key);
  if (hit === 'no') return `${missOf(driver, driverOf(from))}.`;
  return `Right, ${hit === 'yes' ? `and one step closer to ${to.full_name}` : `but that is no closer to ${to.full_name}`}.`;
}

let isNew = false; // a driver was added just now

function draw(box, day) {
  const puzzle = puzzleOf(day);
  if (!puzzle) return noPuzzle(box);
  const { from, to, least } = puzzle, results = loadResults(STORE), today = todayOf(results, day), way = today.way.map(driverOf).filter(Boolean), fresh = isNew;
  isNew = false;
  if (today.end) return drawEnd(box, day, results, puzzle);
  const last = way.at(-1) || from;
  const steps = [from, ...way].map((d, i, all) => `<li class="${fresh && d === last ? 'is-new' : ''}">
    ${i ? `<p class="dl-join">${together(all[i - 1], d)}</p>` : ''}
    ${cardHtml(d, { teams: d === last, kind: i ? '' : 'is-end', side: d === last ? '' : `<button type="button" class="text-btn" data-do="back" data-to="${i}" aria-label="Go back to ${esc(d.full_name)}">Back to here</button>` })}</li>`).join('');
  box.innerHTML = `
    <p class="tl-headline">${today.g.length ? `<strong>${count(leftOf(today), 'name')} left.</strong> ${esc(saidOf(today, to))}`
      : `Get from <strong>${esc(from.full_name)}</strong> to <strong>${esc(to.full_name)}</strong>. Name a teammate, then a teammate of that driver, and so on. You have ${LINK_TRIES} names, and it can be done with <strong>${between(least)}</strong>.`}</p>
    <ol class="dl-way">${steps}
      <li><button type="button" class="dl-next" data-do="pick"><i class="ic ic-plus" aria-hidden="true"></i><span>Name a teammate of ${esc(last.full_name)}</span></button></li>
      <li class="dl-goal">${cardHtml(to, { teams: true, kind: 'is-end' })}</li>
    </ol>
    <div class="dg-how">
      <p class="rc-note">Teammates are drivers who raced for the same team in the same Grand Prix, even once. The chain is finished when you name a teammate of ${esc(to.full_name)}. ${today.g.length ? `The shortest way has ${between(least)}. ` : ''}Going back is free, but names you have used stay used.</p>
      ${today.g.length ? '<button type="button" class="text-btn" data-do="stop">Give up and see a way</button>' : ''}
    </div>`;
}

function drawEnd(box, day, results, { from, to, least }) {
  const today = results[day], way = today.way.map(driverOf).filter(Boolean), won = today.end === 'won', shortest = won && way.length <= least, ways = countWays(careers, from, to), s = run(results, day);
  const best = shortestWay(careers, from, to);
  box.innerHTML = `
    <p class="tl-headline"><strong>${won ? `You linked them with ${between(way.length)}.` : 'Not linked today.'}</strong>
      ${shortest ? `That is ${ways > 1 ? `one of the ${ways} shortest ways` : 'the only shortest way'}.` : won ? `There was a quicker way, with ${least}.` : `It can be done with ${between(least)}.`}</p>
    <div class="dg-actions gg-actions">${shareHtml}${nextHtml('Next pair')}</div>
    <div class="dl-ends">
      ${won ? `<section><h4 class="rp-title">Your way</h4>${wayHtml([from, ...way, to])}</section>` : ''}
      ${shortest ? '' : `<section><h4 class="rp-title">${won ? `A quicker way${ways > 1 ? `, one of ${ways}` : ''}` : ways > 1 ? `One of the ${ways} shortest ways` : 'The shortest way'}</h4>${wayHtml(best)}</section>`}
    </div>
    <div class="dg-end">
      <div class="dg-stats">
        ${statsHtml([[s.played, 'Played'], [`${s.share}%`, 'Linked'], [s.streak, 'Days in a row'], [s.best, 'Best streak']])}
        ${countsHtml('Names needed', [...s.counts.map((n, i) => [i + 1, n]), ['Missed', s.missed]], won ? today.g.length - 1 : LINK_TRIES)}
      </div>
      <p class="rc-note">Your results are kept on this device only.</p>
    </div>`;
}

function save(day, today) {
  const results = loadResults(STORE);
  results[day] = today;
  saveResults(results, STORE);
}

async function pick(day) {
  const { from, to } = puzzleOf(day), before = todayOf(loadResults(STORE), day), last = driverOf(before.way.at(-1)) || from;
  const used = new Set([from.key, to.key, ...before.way, ...before.g.filter(g => g[2] === last.key).map(g => g[0])]);
  const driver = await findDriver({ drivers: careers.drivers.filter(d => !used.has(d.key)) }, null, { title: `Who was a teammate of ${esc(last.full_name)}?`, namesOnly: true, none: 'No driver with that name, or already used.' });
  if (!driver) return;
  const today = todayOf(loadResults(STORE), day);
  // Midnight passed, or played on in another tab
  if (dayNumber() !== day || today.end || today.g.length !== before.g.length || today.way.at(-1) !== before.way.at(-1)) return redraw();
  const right = areMates(careers, last, driver), steps = stepsFrom(careers, to), hit = !right ? 'no' : steps.get(driver) < steps.get(last) ? 'yes' : 'near';
  today.g.push([driver.key, hit, last.key]);
  if (right) today.way.push(driver.key);
  if (right && areMates(careers, driver, to)) today.end = 'won';
  else if (!leftOf(today)) today.end = 'lost';
  save(day, today);
  isNew = right;
  redraw(today.end ? '[data-do="share"]' : '[data-do="pick"]', Boolean(today.end));
  announce(today.end === 'won' ? `Right. ${driver.full_name} and ${to.full_name} were teammates, so the chain is finished.` : `${saidOf(today, to)} ${today.end ? 'No names left.' : `${count(leftOf(today), 'name')} left.`}`);
}

function back(day, button) {
  const today = todayOf(loadResults(STORE), day), at = Number(button.dataset.to);
  if (dayNumber() !== day || today.end) return redraw();
  today.way.length = Math.min(at, today.way.length);
  save(day, today);
  redraw('[data-do="pick"]');
  announce(`Back to ${(driverOf(today.way.at(-1)) || puzzleOf(day).from).full_name}.`);
}

async function stop(day) {
  const answer = await ask({ title: 'Give up on this pair?', text: 'You will see a way to link them and can\'t go on today.', options: [{ value: 'stop', label: 'Give up' }], no: 'Keep playing' });
  const today = todayOf(loadResults(STORE), day);
  if (answer !== 'stop' || today.end || !today.g.length) return;
  today.end = 'lost';
  save(day, today);
  redraw('[data-do="share"]', true);
}

function share(day, button) {
  const { from, to, least } = puzzleOf(day), results = loadResults(STORE), today = results[day], { streak } = run(results, day), won = today.end === 'won', used = today.way.length;
  return shareCard(button, `driver-link-${day}`, 'link', {
    title: 'Driver link', date: dateOf(day), color: !won ? 'red' : used <= least ? 'yes' : 'near', big: won ? used : 'X', small: won ? 'in between' : 'not linked', emblem: 'link',
    lines: [!won ? 'Not linked today' : used <= least ? 'The shortest way' : 'Linked', won ? `With ${count(today.g.length, 'name')}` : `The shortest way has ${least}`, streak > 1 && `${streak} days in a row`],
    body: linkChain({ from: from.full_name, to: to.full_name, tries: today.g.map(g => g[1]), total: LINK_TRIES, least })
  });
}

export const linkGame = {
  id: 'link', tab: 'Link', title: 'Driver link', icon: 'link', store: STORE, daily: true, load, draw,
  home(day) {
    const results = loadResults(STORE), today = todayOf(results, day);
    return {
      done: Boolean(today.end), streak: run(results, day).streak,
      text: today.end === 'won' ? `Linked with ${between(today.way.length)}` : today.end ? 'Not linked today' : today.g.length ? `${count(leftOf(today), 'name')} left` : 'From one driver to another by teammates'
    };
  },
  act: { pick, back, stop, share }
};
