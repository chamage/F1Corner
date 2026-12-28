// =============================================
// PITCORNER — Predict the podium
// The visitor names the top three before a Grand Prix and gets points once it is over. Picks open when the race before
// it has finished (the first of a season: a month ahead) and close at the start, by our server's clock.
// Picks stay on the device. The page around it is in games.js, the ways in are next to the race on Home and above those on Races.
// =============================================

import { getDrivers, getMeetings, getRaceSessions, getSessions } from './api.js';
import { personKey } from './career-stats.js';
import { loadResults, saveResults } from './daily-engine.js';
import { findDriver } from './driver-finder.js';
import { announce, clockHtml, redraw, shareCard, shareHtml, statsHtml } from './game-parts.js';
import { count, esc, surname } from './profile-modal.js';
import { getSeasonData } from './season-data.js';
import { isHidden } from './spoilers.js';
import { podiumSteps } from './share-card.js';
import { getTeamColor } from './utils.js';

// { meeting: { y: year, n: name, c: circuit, at: start, p: [driver or null, x3], on: when they were saved, res: [driver, x3], off: cancelled } }, driver: { n: name, t: team, c: colour }
const STORE = 'pitcorner_podium';
const EXACT = 5, ON_PODIUM = 2, MOST = EXACT * 3;
const PLACE = ['Winner', 'Second', 'Third'];
const DAY = 86400000, FIRST_RACE_OPENS = 30 * DAY;

let next = null;       // the race to predict: { key, y, n, c, at, opens, flag }
let drivers = [];
let oldLineUp = null;  // the year the drivers are from, when that isn't the year of the race

let time = null;       // { server, page }: our server's clock and the page's own at the same moment

// The clock of the device can be changed, so it only counts for what is shown while the server's isn't known
const now = () => (time ? time.server + performance.now() - time.page : Date.now());
const past = date => new Date(date).getTime() <= now();
/** A moment in ms for a countdown that runs on the device's clock */
const onDevice = ms => ms + Date.now() - now();

/** Asks our server what time it is. False when it can't say. */
async function checkTime() {
  try {
    const answer = await fetch(`./manifest.json?now=${Math.random()}`, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const server = Date.parse(answer.headers.get('date'));
    if (!server) throw new Error('no date in the answer');
    time = { server, page: performance.now() };
    return true;
  } catch (err) {
    console.warn('[Podium] The time could not be checked:', err.message);
    time = null;
    return false;
  }
}

/** What is stored, without the results the visitor doesn't want to see yet */
const seenResults = () => Object.fromEntries(Object.entries(loadResults(STORE)).map(([key, { res, ...r }]) => [key, isHidden(r.at) ? { ...r, hidden: true } : { ...r, ...(res && { res }) }]));

/** 'early', 'open' or 'closed' */
const phaseOf = race => (past(race.at) ? 'closed' : past(race.opens) ? 'open' : 'early');
/** Picks that were saved before the start */
const counts = r => r.on < new Date(r.at).getTime();
const short = name => name.replace(/ Grand Prix$/, ' GP');
const same = (a, b) => Boolean(a && b) && personKey(a.n) === personKey(b.n);
const full = p => Boolean(p?.every(Boolean));
const pointsAt = (pick, i, res) => (!pick ? 0 : same(pick, res[i]) ? EXACT : res.some(r => same(pick, r)) ? ON_PODIUM : 0);
const pointsOf = r => r.p.reduce((sum, d, i) => sum + pointsAt(d, i, r.res), 0);
const dateOf = (iso, options) => new Date(iso).toLocaleString('en', options);

function slim(d) {
  const name = d.first_name && d.last_name ? `${d.first_name} ${d.last_name}` : `${String(d.full_name).split(' ')[0]} ${surname(d)}`;
  return { n: name, t: d.team_name || '', c: d.team_colour || '' };
}

/** The first of each driver, so put the newest line-up first */
function unique(list) {
  const found = new Map();
  for (const d of list) if (d?.full_name && !found.has(personKey(d.full_name))) found.set(personKey(d.full_name), slim(d));
  return [...found.values()];
}

// ── Loading ──

async function load() {
  await checkTime();
  const thisYear = new Date(now()).getFullYear();
  let races = [], year = thisYear;
  for (year of [thisYear, thisYear + 1]) {
    races = (await getRaceSessions(year)).sort((a, b) => new Date(a.date_start) - new Date(b.date_start));
    if (races.some(r => !past(r.date_end))) break;
  }
  const race = races.find(r => !past(r.date_end)), meetings = race ? await getMeetings(year) : [];
  next = race ? raceOf(race, races, meetings, year) : null;
  if (next) {
    moveStart();
    if (phaseOf(next) === 'open') await loadDrivers(year, races.indexOf(race) > 0);
  }
  await settle();
}

function raceOf(race, races, meetings, year) {
  const meeting = meetings.find(m => m.meeting_key === race.meeting_key), before = races[races.indexOf(race) - 1];
  return { key: race.meeting_key, y: year, n: meeting?.meeting_name || `${race.circuit_short_name} Grand Prix`, c: race.circuit_short_name, at: race.date_start, opens: before ? before.date_end : new Date(race.date_start).getTime() - FIRST_RACE_OPENS, flag: meeting?.country_flag };
}

/** The start of a race can still be moved after someone has picked */
function moveStart() {
  const results = loadResults(STORE), current = currentOf(results);
  if (!current || current[1].at === next.at) return;
  current[1].at = next.at;
  saveResults(results, STORE);
}

async function loadDrivers(year, started) {
  oldLineUp = null;
  if (!started) {
    // Before the first race: whoever has already been out in testing or practice
    const done = (await getSessions({ year }).catch(() => [])).filter(s => past(s.date_end)).sort((a, b) => new Date(b.date_end) - new Date(a.date_end)).slice(0, 2);
    const seen = [];
    for (const s of done) seen.push(...await getDrivers({ session_key: s.session_key }).catch(() => []));
    drivers = unique(seen);
    if (drivers.length >= 18) return sortDrivers();
    oldLineUp = year - 1;
  }
  const season = await getSeasonData(oldLineUp || year);
  const last = season.races.filter(r => r.session_name === 'Race' && r.drivers?.length).sort((a, b) => new Date(b.date_end) - new Date(a.date_end));
  drivers = unique(last.slice(0, oldLineUp ? 1 : 3).flatMap(r => r.drivers));
  // Every race so far may be hidden
  if (!drivers.length && !oldLineUp) return loadDrivers(year, false);
  if (!drivers.length) throw new Error('no drivers to choose from');
  sortDrivers();
}

const sortDrivers = () => drivers.sort((a, b) => surname({ full_name: a.n }).localeCompare(surname({ full_name: b.n })));

/** Looks up how the predicted races ended. Also done again later, as stewards may change a result. */
async function settle() {
  const results = loadResults(STORE), entries = Object.entries(results).filter(([, r]) => past(r.at));
  const years = new Set(entries.filter(([, r]) => !r.off && (!r.res || r.y === new Date(now()).getFullYear())).map(([, r]) => r.y));
  let changed = false;
  for (const year of years) {
    for (const m of await getMeetings(year).catch(() => [])) if (m.is_cancelled && results[m.meeting_key] && !results[m.meeting_key].off) changed = results[m.meeting_key].off = true;
    const season = await getSeasonData(year).catch(() => null);
    for (const [key, r] of entries) {
      if (r.y !== year || r.off) continue;
      // The calendar can get new numbers before a season starts, so the circuit and the date will do as well
      const race = season?.races.find(x => x.session_name === 'Race' && !x.is_incomplete
        && (String(x.meeting_key) === key || (x.circuit_short_name === r.c && Math.abs(new Date(x.date_end) - new Date(r.at)) < 4 * 86400000)));
      const top = [1, 2, 3].map(p => race?.results.find(x => x.position === p)).map(x => x && race.drivers?.find(d => d.driver_number === x.driver_number)).map(d => d && slim(d));
      if (!full(top) || (r.res && r.res.every((d, i) => same(d, top[i])))) continue;
      r.res = top;
      changed = true;
    }
  }
  if (!changed) return;
  // Someone may have picked in another tab while this was loading
  const newest = loadResults(STORE);
  for (const [key, r] of Object.entries(results)) if (newest[key]) Object.assign(newest[key], r.res && { res: r.res }, r.off && { off: true });
  saveResults(newest, STORE);
}

// ── The page ──

/** The stored picks for the next race, also when its number in the calendar has changed */
function currentOf(results, race = next) {
  if (!race) return null;
  if (results[race.key]) return [String(race.key), results[race.key]];
  return Object.entries(results).find(([, r]) => r.y === race.y && r.c === race.c && !r.res && Math.abs(new Date(r.at) - new Date(race.at)) < 14 * 86400000) || null;
}

function draw(box) {
  const results = seenResults(), current = currentOf(results), picks = current?.[1].p || [null, null, null];
  const old = Object.entries(results).filter(([key, r]) => key !== current?.[0] && !r.off && counts(r) && r.p.some(Boolean) && past(r.at)).sort((a, b) => new Date(b[1].at) - new Date(a[1].at));
  box.innerHTML = `
    ${next ? nextHtml(picks) : '<p class="tl-headline">We found no race to predict. The next calendar may not be out yet, or our data source is busy. Please try again later.</p>'}
    ${old.length ? pastHtml(old) : ''}
    <div class="dg-how">
      <p><i class="dg-key is-yes">${EXACT}</i><span><b>${EXACT} points</b> for a driver in the right place.</span></p>
      <p><i class="dg-key is-near">${ON_PODIUM}</i><span><b>${ON_PODIUM} points</b> for a driver on the podium in another place.</span></p>
      <p class="rc-note">Only the Grand Prix counts, not the sprint. Points appear when the official result is in, usually a few hours after the race. Picks open when the race before has finished, and a month ahead for the first race of a season. They close at the start. They are kept on this device only.</p>
    </div>`;
}

function nextHtml(picks) {
  const phase = phaseOf(next), locked = !time || phase !== 'open', moment = { weekday: 'long', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const said = phase === 'closed' ? (picks.some(Boolean) ? 'Your picks are locked. Good luck!' : 'Picks closed when the race started. The next race opens once this one is over.')
    : phase === 'early' ? `You can pick your podium from ${dateOf(next.opens, moment)}.`
      : !time ? 'We could not check the time with our server, so picks can\'t be changed right now. Please try again later.'
        : `${full(picks) ? 'Saved.' : 'Who will be on the podium?'} You can change your picks until the race starts.${oldLineUp ? ` The drivers are from the end of ${oldLineUp} until the ${next.y} line-up has been on track.` : ''}`;
  const slot = (d, i) => {
    const inner = `<i>${i + 1}</i><span>${d ? `<b>${esc(d.n)}</b><small>${esc(d.t)}</small>` : `<b>${PLACE[i]}</b><small>${!locked ? 'Choose a driver' : phase === 'early' ? 'Not open yet' : 'Nobody chosen'}</small>`}</span>`;
    const style = d ? `style="--team:${getTeamColor(d.c)}"` : '';
    return locked ? `<li><div class="pp-slot ${d ? 'is-set' : ''}" ${style}>${inner}</div></li>`
      : `<li><button type="button" class="pp-slot ${d ? 'is-set' : ''}" ${style} data-do="pick" data-place="${i}" aria-label="${PLACE[i]}: ${d ? `${esc(d.n)}, change` : 'choose a driver'}">${inner}<em class="ic ic-${d ? 'edit' : 'next'}" aria-hidden="true"></em></button></li>`;
  };
  return `
    <div class="pp-race">
      ${next.flag ? `<img src="${esc(next.flag)}" alt="" data-img-error="hide">` : ''}
      <div><h3>${esc(next.n)}</h3><p>${dateOf(next.at, moment)}, your time</p></div>
      <p class="pp-clock">${phase === 'closed' ? '<b>The race is on</b>' : phase === 'early' ? `Picks open in ${clockHtml(onDevice(new Date(next.opens).getTime()))}` : `Picks close in ${clockHtml(onDevice(new Date(next.at).getTime()))}`}</p>
    </div>
    <ol class="pp-slots">${picks.map(slot).join('')}</ol>
    <div class="dg-actions">
      ${full(picks) ? `<button type="button" class="dg-guess" data-do="sharePicks"><i class="ic ic-send" aria-hidden="true"></i><span>Share my podium</span></button>` : ''}
      <p class="pp-note">${said}</p>
    </div>`;
}

function pastHtml(old) {
  const year = old[0][1].y, season = old.map(x => x[1]).filter(r => r.y === year && r.res), total = season.reduce((sum, r) => sum + pointsOf(r), 0);
  const exact = season.reduce((sum, r) => sum + r.p.filter((d, i) => same(d, r.res[i])).length, 0);
  const cell = (r, i) => {
    const d = r.p[i], points = r.res ? pointsAt(d, i, r.res) : null;
    return `<td class="${points === EXACT ? 'is-yes' : points ? 'is-near' : ''}"><span>${d ? `<b class="is-text">${esc(surname({ full_name: d.n }))}</b>` : '<small>Nobody</small>'}</span></td>`;
  };
  return `
    <section class="pp-past">
      <h3 class="rp-title">Your predictions</h3>
      ${season.length ? statsHtml([[total, `Points in ${year}`], [season.length, 'Races'], [Math.round((total / season.length) * 10) / 10, 'Points per race'], [exact, 'Right places']]) : ''}
      <table class="dg-board pp-board">
        <thead><tr><th scope="col">Race</th>${PLACE.map(p => `<th scope="col">${p}</th>`).join('')}<th scope="col">Points</th></tr></thead>
        <tbody>${old.map(([, r]) => `<tr><th scope="row">${esc(short(r.n))}<small>${r.y}${r.res ? `. Result: ${r.res.map(d => esc(surname({ full_name: d.n }))).join(', ')}` : r.hidden ? '. The result is hidden' : '. Waiting for the result'}</small></th>${[0, 1, 2].map(i => cell(r, i)).join('')}<td class="pp-points"><span><b>${r.res ? pointsOf(r) : '–'}</b></span></td></tr>`).join('')}</tbody>
      </table>
      ${old.find(([, r]) => r.res) ? `<div class="dg-actions">${shareHtml}<p>${esc(short(old.find(([, r]) => r.res)[1].n))}, ${count(pointsOf(old.find(([, r]) => r.res)[1]), 'point')}</p></div>` : ''}
    </section>`;
}

async function pick(day, button) {
  let place = Number(button.dataset.place);
  const race = next;
  // Opened while the page was showing the countdown
  if (!drivers.length) await loadDrivers(race.y, typeof race.opens === 'string');
  for (;;) {
    const list = drivers.map(d => ({ key: personKey(d.n), full_name: d.n, last: surname({ full_name: d.n }), driver: d }));
    const chosen = await findDriver({ drivers: list }, null, { title: `${short(race.n)}: ${['who wins', 'who comes second', 'who comes third'][place]}?`, namesOnly: true, note: d => d.driver.t, none: 'Nobody with that name is racing.', example: 'Name' });
    if (!chosen) return redraw(`[data-place="${place}"]`);
    // Asked again for every pick: the race may have started, or the device's clock been changed
    if (!await checkTime() || phaseOf(race) !== 'open') return redraw();
    const results = loadResults(STORE), before = currentOf(results), p = [...(before?.[1].p || [null, null, null])];
    const other = p.findIndex(d => same(d, chosen.driver));
    if (other >= 0) p[other] = p[place]; // the two change places
    p[place] = chosen.driver;
    if (before) delete results[before[0]];
    results[race.key] = { y: race.y, n: race.n, c: race.c, at: race.at, p, on: Math.round(now()) };
    saveResults(results, STORE);
    redraw(`[data-place="${place}"]`);
    announce(`${PLACE[place]}: ${chosen.full_name}. Saved.`);
    // The first time round, go straight on to the next empty place
    const empty = p.findIndex(d => !d);
    if (empty < 0) return redraw('[data-do="sharePicks"]');
    place = empty;
  }
}

const cardDate = r => dateOf(r.at, { month: 'long', day: 'numeric', year: 'numeric' });

function sharePicks(day, button) {
  const r = currentOf(loadResults(STORE))[1];
  return shareCard(button, `my-podium-${r.y}-${r.c}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), 'podium', {
    title: 'My podium', date: String(r.y), color: 'red', big: dateOf(r.at, { day: 'numeric' }), small: dateOf(r.at, { month: 'long' }), emblem: 'podium',
    lines: [short(r.n), 'My prediction'], cta: 'Who is on yours?',
    body: podiumSteps(r.p.map(d => ({ name: d.n, team: d.t, color: getTeamColor(d.c) })))
  });
}

function share(day, button) {
  const r = Object.values(seenResults()).filter(x => x.res && !x.off && counts(x)).sort((a, b) => new Date(b.at) - new Date(a.at))[0], points = pointsOf(r);
  return shareCard(button, `my-podium-${r.y}-${r.c}-result`.toLowerCase().replace(/[^a-z0-9]+/g, '-'), 'podium', {
    title: 'My podium', date: cardDate(r), color: points >= 9 ? 'yes' : points ? 'near' : 'red', big: points, small: `of ${MOST} points`, emblem: 'podium', lines: [short(r.n), 'My prediction'],
    body: podiumSteps(r.p.map((d, i) => ({ name: d?.n || 'Nobody', team: d?.t || '', color: getTeamColor(d?.c), points: pointsAt(d, i, r.res) })), r.res.map(d => surname({ full_name: d.n })))
  });
}

// ── The way in, on Home and Races ──

const drawnEntries = new WeakMap();
let coming = null; // { year, race } from this year's calendar, race: null when the season is over

/** Looks up the next race in the calendar that Home and Races load as well */
export async function findNextRace() {
  const year = new Date().getFullYear();
  try {
    const [races, meetings] = await Promise.all([getRaceSessions(year), getMeetings(year)]);
    races.sort((a, b) => new Date(a.date_start) - new Date(b.date_start));
    const race = races.find(r => !past(r.date_end));
    coming = races.length ? { year, race: race ? raceOf(race, races, meetings, year) : null } : null;
  } catch (err) {
    console.warn('[Podium] The next race could not be looked up:', err.message);
  }
  drawEntries();
}

export function drawEntries() {
  const results = seenResults(), race = coming?.race, phase = race && phaseOf(race), picks = (race && currentOf(results, race)?.[1].p) || [null, null, null], some = picks.some(Boolean);
  const day = when => dateOf(when, { weekday: 'long', month: 'long', day: 'numeric' }), name = race && esc(short(race.n));
  const last = Object.values(results).filter(r => r.res && !r.off && counts(r)).sort((a, b) => new Date(b.at) - new Date(a.at))[0];
  const words = phase === 'open' ? (full(picks) ? `Your podium for the ${name}. You can change it until the race starts.` : `Who will be in the top three of the ${name}? Open until ${dateOf(race.at, { weekday: 'long', ...(new Date(race.at).getTime() - now() > 6 * DAY && { month: 'long', day: 'numeric' }), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}.`)
    : phase === 'closed' ? (some ? `${name}: your picks are locked. Good luck!` : `Picks for the ${name} are closed.`)
      : phase === 'early' ? `Picks for the ${name} open on ${day(race.opens)}.`
        : coming ? `Picks for the first race of ${coming.year + 1} open a month before it.` : 'Name the top three before the next Grand Prix.';
  const html = `
    <i class="ic ic-podium" aria-hidden="true"></i>
    <span class="pp-entry-what"><b>Predict the podium</b><small>${words}${last && !(phase === 'open' && !full(picks)) ? ` Last time: ${count(pointsOf(last), 'point')}.` : ''}</small></span>
    <em class="ic ic-next" aria-hidden="true"></em>
    ${phase === 'open' || some ? `<span class="pp-entry-picks${some ? ' is-list' : ''}">${picks.map((d, i) => `<span class="${d ? 'is-set' : ''}"${d ? ` style="--team:${getTeamColor(d.c)}"` : ''}><i>${i + 1}</i>${d ? esc(surname({ full_name: d.n })) : 'Choose'}</span>`).join('')}</span>` : ''}`;
  for (const el of document.querySelectorAll('[data-podium-entry]')) {
    if (drawnEntries.get(el) === html) continue;
    el.innerHTML = html;
    drawnEntries.set(el, html);
  }
}

export const podiumGame = {
  id: 'podium', title: 'Predict the podium', icon: 'podium', store: STORE, daily: false, load, draw, act: { pick, share, sharePicks }
};
