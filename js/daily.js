// =============================================
// PITCORNER — Guess the driver
// One driver a day, the same for everyone. Eight guesses, each answered with how close it was.
// Also fills the line on Home. The rules live in daily-engine.js.
// =============================================

import { loadCareers } from './career-stats.js';
import { FIRST_DAY, GUESSES, HINT_AFTER, boundsOf, compare, dayNumber, loadResults, poolOf, saveResults, summary, unhide, untilTomorrow } from './daily-engine.js';
import { findDriver, span } from './driver-finder.js';
import { isCutout, loadPhotos, photoAt, photoCredit, photoOf } from './driver-photos.js';
import { count, esc, surname } from './profile-modal.js';
import { drawCard, showCard } from './share-card.js';
import { getTeamColor, $ } from './utils.js';

const LABELS = { country: 'Country', team: 'Team', first: 'First season', titles: 'Titles', wins: 'Wins', podiums: 'Podiums' };
const PAGE = 'https://pitcorner.com/#daily';

let careers = null;
let schedule = null;
let shownDay = null;
let justGuessed = false;

const countryOf = code => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()); } catch { return code; } };
const shortTeam = name => name.replace(/ (F1 Team|Racing)$/, '');
const answerOf = day => careers.drivers.find(d => d.key === unhide(schedule.days[day - 1] || ''));
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return [s / 3600, (s / 60) % 60, s % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':'); };

// ── Home ──

function drawHome() {
  const el = $('#home-daily');
  if (!el) return;
  const day = dayNumber(), results = loadResults(), today = results[day], { streak } = summary(results, day);
  const state = today?.end === 'won' ? `Solved in ${count(today.g.length, 'guess', 'guesses')}. The next driver comes at midnight.`
    : today?.end ? 'Not solved today. The next driver comes at midnight.'
      : today?.g.length ? `${count(GUESSES - today.g.length, 'guess', 'guesses')} left.`
        : streak ? 'Today\'s driver is waiting. Keep your streak going.' : `A new mystery driver every day. You have ${GUESSES} guesses.`;
  el.innerHTML = `
    <i class="ic ic-helmet" aria-hidden="true"></i>
    <span class="hd-text"><b>Guess the driver</b><small>${state}</small></span>
    ${streak ? `<span class="hd-streak"><b>${streak}</b> day${streak === 1 ? '' : 's'} in a row</span>` : ''}
    <span class="hd-go">${today?.end ? 'See result' : today?.g.length ? 'Continue' : 'Play'}<i class="ic ic-next" aria-hidden="true"></i></span>`;
}

// ── The page ──

async function open() {
  const box = $('#daily-game');
  try {
    if (!schedule) {
      const [c, s] = await Promise.all([
        loadCareers(), fetch('./data/daily.json').then(r => (r.ok ? r.json() : Promise.reject(new Error(`daily.json: ${r.status}`)))), loadPhotos()
      ]);
      [careers, schedule] = [c, s];
    }
  } catch (err) {
    console.error('[Daily] Loading failed:', err);
    box.innerHTML = '<div class="no-data"><div class="no-data-text">The game could not be loaded. Check your connection.</div><button type="button" class="text-btn">Try again</button></div>';
    box.querySelector('button').onclick = open;
    return;
  }
  draw();
}

function draw() {
  const box = $('#daily-game'), day = dayNumber(), answer = day > 0 ? answerOf(day) : null;
  shownDay = day;
  if (!answer) {
    box.innerHTML = '<div class="no-data"><div class="no-data-text">There is no driver for today. Check the date on your device, or come back later.</div></div>';
    return;
  }
  const results = loadResults(), today = results[day] || { g: [] };
  const guesses = today.g.map(key => careers.drivers.find(d => d.key === key)).filter(Boolean);
  const rows = guesses.map(d => compare(careers, d, answer)), left = GUESSES - today.g.length;

  box.innerHTML = `
    ${today.end ? endHtml(day, today, answer, results) : `
      <p class="tl-headline">${guesses.length ? `<strong>${count(left, 'guess', 'guesses')} left.</strong> ${knownHtml(rows)}` : `Who is today's driver? You have <strong>${GUESSES} guesses</strong>. Each one shows how close you are.`}</p>
      <div class="dg-play">
        <button type="button" class="dg-guess" data-do="guess"><i class="ic ic-search" aria-hidden="true"></i>${guesses.length ? 'Guess again' : 'Make your first guess'}</button>
        ${guesses.length >= HINT_AFTER ? (today.hint ? `<p class="dg-hint"><i class="ic ic-bulb" aria-hidden="true"></i><span>The surname starts with <b>${esc(surname(answer)[0].toUpperCase())}</b>.</span></p>`
          : '<button type="button" class="text-btn" data-do="hint">Show a hint</button>') : ''}
      </div>`}
    ${guesses.length ? boardHtml(guesses, rows) : ''}
    ${today.end ? '' : `
      <div class="dg-how">
        <p><i class="dg-key is-yes"></i><span><b>Green</b> is right.</span></p>
        <p><i class="dg-key is-near"></i><span><b>Yellow</b> is close: up to 5 seasons, 1 title, 5 wins or 10 podiums off. For the team, both drove for it, but it isn't the main team of both.</span></p>
        <p><i class="dg-key"><i class="ic ic-up" aria-hidden="true"></i></i><span><b>Up</b> means today's driver has more, or started later. Down means less, or earlier.</span></p>
        <p class="rc-note">Any of ${poolOf(careers).length} well-known drivers since 1950 can come up. Titles, wins and podiums are career totals so far.</p>
      </div>`}
    ${day > 1 && answerOf(day - 1) ? `<p class="dg-yesterday">Yesterday's driver was <button type="button" class="pf-link-btn" data-profile="${esc(answerOf(day - 1).full_name)}">${esc(answerOf(day - 1).full_name)}</button>.</p>` : ''}`;
  justGuessed = false;
}

/** "First season 1994 to 1999, 3 or more wins": only what the arrows prove */
function knownHtml(rows) {
  const bounds = boundsOf(rows), parts = [];
  for (const [id, one, many] of [['first', 'first season', ''], ['titles', 'title', 'titles'], ['wins', 'win', 'wins'], ['podiums', 'podium', 'podiums']]) {
    const [low, high] = bounds[id];
    if (id === 'first') {
      const to = high === Infinity ? null : high;
      if (low || to) parts.push(low === to ? `started in ${low}` : low && to ? `started between ${low} and ${to}` : low ? `started in ${low} or later` : `started in ${to} or earlier`);
    } else {
      const unit = n => (n === 1 ? one : many);
      if (low !== null && low === high) parts.push(low ? `${low} ${unit(low)}` : `no ${many}`);
      else if (low > 0 && high !== null) parts.push(`${low} to ${high} ${many}`);
      else if (low > 0) parts.push(`at least ${low} ${unit(low)}`);
      else if (high === 0) parts.push(`no ${many}`);
      else if (high !== null) parts.push(`at most ${high} ${unit(high)}`);
    }
  }
  return parts.length ? `So far you know: ${parts.join(', ')}.` : '';
}

function boardHtml(guesses, rows) {
  const say = c => (c.way === undefined ? { yes: 'right', near: 'close', no: 'wrong' }[c.hit]
    : !c.way ? 'right' : `${c.hit === 'near' ? 'close, ' : ''}${c.id === 'first' ? (c.way > 0 ? 'later' : 'earlier') : c.way > 0 ? 'more' : 'less'}`);
  const tile = c => {
    const inner = c.id === 'country' ? `<img src="https://flagcdn.com/w80/${esc(c.value)}.png" alt="" data-img-error="hide"><small>${esc(countryOf(c.value))}</small>`
      : c.id === 'team' ? `<b class="is-text">${esc(shortTeam(c.value))}</b>`
        : `<b>${c.value}</b>${c.way ? `<i class="ic ic-${c.way > 0 ? 'up' : 'down'}" aria-hidden="true"></i>` : ''}`;
    return `<td class="is-${c.hit}" aria-label="${LABELS[c.id]}: ${esc(c.id === 'country' ? countryOf(c.value) : c.value)}, ${say(c)}"><span>${inner}</span></td>`;
  };
  // The newest guess comes first, next to the button
  return `
    <table class="dg-board">
      <thead><tr><th scope="col">Driver</th>${Object.values(LABELS).map(l => `<th scope="col">${l}</th>`).join('')}</tr></thead>
      <tbody>${guesses.map((d, i) => `<tr class="${justGuessed && i === guesses.length - 1 ? 'is-new' : ''}"><th scope="row"><small>${i + 1}</small>${esc(d.full_name)}</th>${rows[i].map(tile).join('')}</tr>`).reverse().join('')}</tbody>
    </table>`;
}

function endHtml(day, today, answer, results) {
  const won = today.end === 'won', s = summary(results, day), most = Math.max(1, ...s.counts, s.missed);
  const last = answer.years.at(-1), team = careers.teams[answer.seasons[last].t.at(-1)];
  const photo = photoOf({ ...answer, team_name: team[0] }, last), credit = photoCredit(photo);
  const bar = (label, n, on) => `<li class="${on ? 'is-on' : ''}"><span>${label}</span><i style="width:${(n / most) * 100}%"></i><b>${n}</b></li>`;
  return `
    <div class="dg-end">
      <div class="dg-answer" style="--team:${getTeamColor(team[1])}">
        <img class="${isCutout(photo) ? 'is-cutout' : ''}" src="${esc(photoAt(photo, 150))}" alt="" data-img-error="hide">
        <div>
          <p>${won ? `Solved in ${count(today.g.length, 'guess', 'guesses')}.` : 'Not this time. It was'}</p>
          <h3>${esc(answer.full_name)}</h3>
          <p>${span({ from: answer.years[0], to: last })}, ${[answer.titles && count(answer.titles, 'title'), count(answer.wins, 'win'), count(answer.podiums, 'podium')].filter(Boolean).join(', ')}</p>
        </div>
      </div>
      <div class="dg-actions">
        <button type="button" class="dg-guess" data-do="share"><i class="ic ic-send" aria-hidden="true"></i><span>Share result</span></button>
        <button type="button" class="dg-more" data-profile="${esc(answer.full_name)}">See the full career</button>
        <p>Next driver in <b id="daily-clock">${clock(untilTomorrow())}</b></p>
      </div>
      <div class="dg-stats">
        <dl class="pf-stats">
          ${[[s.played, 'Played'], [`${s.share}%`, 'Solved'], [s.streak, 'Days in a row'], [s.best, 'Best streak']].map(([v, l]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}
        </dl>
        <div>
          <h4 class="rp-title">Guesses needed</h4>
          <ol class="dg-counts">${s.counts.map((n, i) => bar(i + 1, n, won && today.g.length === i + 1)).join('')}${bar('Missed', s.missed, !won)}</ol>
        </div>
      </div>
      <p class="rc-note">Your results are kept on this device only.${credit ? ` Photo: ${esc(credit.author)}, <a href="${esc(credit.page)}" target="_blank" rel="noopener">${esc(credit.license)}, Wikimedia Commons</a>. Cropped.` : ''}</p>
    </div>`;
}

async function guess() {
  const day = dayNumber(), answer = answerOf(day), results = loadResults(), today = results[day] || { g: [] };
  if (today.end) return draw();
  // The answer always belongs to the list, even if the rules for it change one day
  const drivers = careers.drivers.filter(d => (d === answer || poolOf(careers).includes(d)) && !today.g.includes(d.key));
  const driver = await findDriver({ drivers }, null, { title: 'Who is it?', namesOnly: true, none: 'Not one of the drivers in this game, or already guessed.' });
  if (!driver) return;
  if (dayNumber() !== day) return draw(); // midnight passed while choosing
  today.g.push(driver.key);
  if (driver === answer) today.end = 'won';
  else if (today.g.length >= GUESSES) today.end = 'lost';
  results[day] = today;
  saveResults(results);
  justGuessed = true;
  draw();
  drawHome();
  const next = $('#daily-game [data-do]');
  next?.focus({ preventScroll: true });
  if (today.end) window.scrollTo({ top: 0, behavior: 'smooth' });
  const last = compare(careers, driver, answer).filter(c => c.hit === 'yes').length;
  $('#daily-said').textContent = today.end === 'won' ? `Right, it is ${driver.full_name}.` : today.end ? `Out of guesses. It was ${answer.full_name}.` : `${driver.full_name}: ${last} of 6 right.`;
}

async function share(button) {
  const day = shownDay, answer = answerOf(day), results = loadResults(), today = results[day];
  const [y, m, d] = FIRST_DAY.split('-').map(Number);
  button.disabled = true;
  try {
    const blob = await drawCard({
      labels: Object.values(LABELS), total: GUESSES, won: today.end === 'won', hint: today.hint, streak: summary(results, day).streak,
      rows: today.g.map(key => compare(careers, careers.drivers.find(x => x.key === key), answer).map(c => c.hit)),
      date: new Date(y, m - 1, d + day - 1).toLocaleDateString('en', { month: 'long', day: 'numeric' })
    });
    showCard(blob, { name: `pitcorner-guess-the-driver-${day}`, text: PAGE });
  } catch (err) {
    console.error('[Daily] The picture could not be made:', err);
    button.querySelector('span').textContent = 'The picture could not be made';
  }
  button.disabled = false;
}

export function initDaily() {
  const box = $('#daily-game'), here = () => window.location.hash === '#daily';
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-do]');
    if (!b) return;
    if (b.dataset.do === 'guess') guess();
    else if (b.dataset.do === 'share') share(b);
    else if (b.dataset.do === 'hint') {
      const results = loadResults();
      if (!results[shownDay]) return;
      results[shownDay].hint = true;
      saveResults(results);
      draw();
      $('#daily-game [data-do="guess"]')?.focus({ preventScroll: true });
    }
  });
  window.addEventListener('hashchange', () => { if (here()) open(); else drawHome(); });
  // Played in another tab
  window.addEventListener('storage', e => { if (e.key === 'pitcorner_daily') { drawHome(); if (here() && schedule) draw(); } });
  let homeDay = dayNumber();
  setInterval(() => {
    const day = dayNumber(), el = $('#daily-clock');
    if (day !== homeDay) { homeDay = day; drawHome(); }
    if (!here() || !schedule) return;
    if (day !== shownDay) draw();
    else if (el) el.textContent = clock(untilTomorrow());
  }, 1000);
  drawHome();
  if (here()) open();
}
