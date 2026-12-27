// =============================================
// PITCORNER — Race page, Incidents tab
// Race control sends a hundred messages or more. The few that shaped the session come first,
// on a strip of the race and in plain words. The full log is folded below.
// =============================================

import { esc, fold, count } from './profile-modal.js';
import { bindDrivers, codeOf, driverOf, facts, nameOf, nothing, teamColorOf } from './race-parts.js';

const isRaceName = name => name === 'Race' || name === 'Sprint';
const carNumbers = text => [...text.matchAll(/(\d+) \([A-Z]{3}\)/g)].map(m => Number(m[1]));
const isRed = m => m.flag === 'RED' || /^RED FLAG/.test(m.message);

/** "CAUSING A COLLISION (17:04:14)" -> "causing a collision" */
const plainReason = text => text.replace(/\s*\([\d:]+\)\s*$/, '').trim().toLowerCase()
  .replace(/\b(drs|vsc|fia)\b/g, m => m.toUpperCase()).replace(/race directors?( ?'s)?/g, "race director's");

function plainPenalty(text) {
  const m = /^(?:FIA STEWARDS: )?(\d+ SECOND (?:TIME|STOP.{0,5}GO) PENALTY|DRIVE.THROUGH PENALTY|STOP.{0,5}GO PENALTY|\d+ PLACE GRID PENALTY) FOR CARS? .*?\)(?:\s*-\s*(.*))?$/.exec(text);
  if (!m) return null;
  return { what: m[1].toLowerCase().replace('stop/go', 'stop and go').replace('stop-and-go', 'stop and go').replace('drive through', 'drive-through').replace(' second', '-second').replace(' place', '-place'), why: m[2] ? plainReason(m[2]) : '' };
}

/** Safety cars, red flags, retirements and penalties, in the order they happened */
function mainEvents(cache, list) {
  const race = isRaceName(cache.currentSessionType);
  const events = [];
  const begun = race ? list.findIndex(m => /^(RACE START|SPRINT START|SESSION STARTED)/.test(m.message)) : 0;
  const over = list.findIndex(m => m.flag === 'CHEQUERED' && (race || m === list.filter(x => x.flag === 'CHEQUERED').at(-1)));
  let open = null;
  const close = m => {
    if (!open) return;
    open.until = m.lap_number || open.lap;
    open.minutes = Math.round((new Date(m.date) - new Date(open.date)) / 60000);
    open = null;
  };
  const start = (m, kind) => {
    if (open?.kind === kind) return;
    close(m);
    open = { kind, lap: m.lap_number, until: null, date: m.date, phase: m.qualifying_phase };
    events.push(open);
  };

  list.forEach((m, i) => {
    if (i < begun) return;
    const text = m.message || '';
    if (isRed(m)) start(m, 'red');
    else if (/^(VSC|VIRTUAL SAFETY CAR) DEPLOYED/.test(text)) start(m, 'vsc');
    else if (/^SAFETY CAR DEPLOYED/.test(text)) start(m, 'sc');
    else if (open?.kind === 'red' && /^(SESSION STARTED|RACE START|STANDING START|ROLLING START|GREEN LIGHT)/.test(text)) close(m);
    else if (open && open.kind !== 'red' && /(SAFETY CAR|VSC) (ENDING|IN THIS LAP)/.test(text)) close(m);
    else if (m.flag === 'CHEQUERED' || /WILL NOT (BE )?RESUME/.test(text)) close(m);

    const penalty = /PENALTY SERVED|CORRECTION/.test(text) ? null : plainPenalty(text);
    if (penalty) for (const dn of carNumbers(text)) events.push({ kind: 'penalty', lap: m.lap_number, date: m.date, phase: m.qualifying_phase, dn, ...penalty });
  });
  if (open) open.minutes = null;

  // Matters that were still open when the flag fell can change the result afterwards
  if (race && over !== -1) {
    const later = new Map();
    for (const m of list) {
      const found = /WILL BE INVESTIGATED AFTER THE (?:RACE|SPRINT)(?:\s*-\s*(.*))?$/.exec((m.message || '').replace(/\s*\([\d:]+\)\s*$/, ''));
      if (found) for (const dn of carNumbers(m.message)) later.set(`${dn}|${found[1]}`, { kind: 'later', lap: null, dn, why: found[1] ? plainReason(found[1]) : '' });
    }
    events.push(...later.values());
  }

  if (race) {
    for (const o of cache.order || []) {
      if (o.status !== 'DNF') continue;
      const lap = Math.max(0, ...(cache.laps || []).filter(l => l.driver_number === o.driver_number).map(l => l.lap_number || 0));
      events.push({ kind: 'out', lap: lap || 1, dn: o.driver_number });
    }
  }
  const rank = { out: 0, red: 1, sc: 1, vsc: 1, penalty: 2 };
  return race
    ? events.sort((a, b) => (a.lap ?? 999) - (b.lap ?? 999) || (rank[a.kind] ?? 3) - (rank[b.kind] ?? 3))
    : events.sort((a, b) => new Date(a.date) - new Date(b.date));
}

const COVER = { sc: 'Safety car', vsc: 'Virtual safety car', red: 'Red flag' };

/** Laps of a race driven behind a safety car or stopped: [{ kind, lap, until, label }] */
export function slowedLaps(cache) {
  const list = [...(cache.incidents || [])].filter(m => m.message).sort((a, b) => new Date(a.date) - new Date(b.date));
  const last = Math.max(1, ...(cache.laps || []).map(l => l.lap_number || 0));
  return mainEvents(cache, list).filter(e => COVER[e.kind] && e.lap).map(e => ({
    kind: e.kind, lap: e.lap, until: Math.min(last, Math.max(e.lap, e.until || last)), label: COVER[e.kind]
  }));
}

function sentence(cache, e, race) {
  const who = e.dn !== undefined ? `<strong>${nameOf(cache, e.dn)}</strong>` : '';
  if (e.kind === 'out') return `${who} retired`;
  if (e.kind === 'penalty') return `${who} got a ${e.what}${e.why ? ` for ${e.why}` : ''}`;
  if (e.kind === 'later') return `${who} still had to see the stewards${e.why ? ` about ${e.why}` : ''}`;
  if (e.kind === 'red') return `<strong>Red flag</strong>${e.minutes > 0 ? `, stopped for ${count(e.minutes, 'minute')}` : race ? ', race stopped' : ', session stopped'}`;
  const laps = e.until > e.lap ? e.until - e.lap + 1 : 1;
  return `<strong>${COVER[e.kind]}</strong>${e.until ? ` for ${count(laps, 'lap')}` : ''}`;
}

/** The whole race on one line: coloured where it was slowed or stopped, a mark for every retirement and penalty */
function strip(cache, events) {
  const last = Math.max(1, ...(cache.laps || []).map(l => l.lap_number || 0));
  if (last < 5) return '';
  const at = lap => ((Math.min(lap, last) - 0.5) / last) * 100;
  const bands = events.filter(e => COVER[e.kind]).map(e => {
    const to = Math.max(e.until || e.lap, e.lap);
    return `<i class="ri-band is-${e.kind}" style="left:${((e.lap - 1) / last) * 100}%;width:${((to - e.lap + 1) / last) * 100}%"></i>`;
  });
  // Marks that would touch go one row further out. A phone has less room, so they touch sooner.
  const room = innerWidth < 600 ? 12 : 4;
  const taken = { out: [], penalty: [] };
  const marks = events.filter(e => e.kind === 'out' || e.kind === 'penalty').map(e => {
    const spots = taken[e.kind], x = at(e.lap);
    let n = 0;
    while (spots.some(s => s.n === n && Math.abs(s.x - x) < room)) n++;
    spots.push({ x, n });
    return `<b class="ri-mark is-${e.kind}" style="left:${at(e.lap)}%;--n:${n};--team:${teamColorOf(cache, e.dn)}">${codeOf(cache, e.dn)}</b>`;
  });
  const depth = kind => Math.max(0, ...taken[kind].map(s => s.n));
  const ticks = [1, ...[10, 20, 30, 40, 50, 60, 70].filter(n => n < last - 4), last];
  const has = kind => events.some(e => e.kind === kind);
  return `
    <div class="ri-strip" aria-hidden="true" style="--out:${depth('out')};--pen:${depth('penalty')}">
      <div class="ri-track">${bands.join('')}${marks.join('')}</div>
      <div class="ri-laps">${ticks.map(n => `<span style="left:${at(n)}%">${n === 1 ? 'Lap 1' : n}</span>`).join('')}</div>
    </div>
    <p class="ri-key">${[
      has('out') && '<span>Above the line: retired</span>', has('penalty') && '<span>Below: penalty</span>',
      has('sc') && '<span class="is-sc">Safety car</span>', has('vsc') && '<span class="is-vsc">Virtual safety car</span>', has('red') && '<span class="is-red">Red flag</span>'
    ].filter(Boolean).join('')}</p>`;
}

const LOG = [
  ['all', 'Everything', () => true],
  ['stewards', 'Stewards', m => /STEWARDS|INCIDENT|PENALTY|BLACK AND WHITE/.test(m.message)],
  ['cover', 'Safety car and red flags', m => m.category === 'SafetyCar' || isRed(m) || /SAFETY CAR|RESUME|SUSPENDED/.test(m.message)],
  ['limits', 'Deleted lap times', m => /DELETED|REINSTATED/.test(m.message)],
  ['flags', 'Yellow and blue flags', m => /YELLOW|BLUE|CLEAR/.test(m.flag || '')]
];

function logRows(cache, list, race) {
  const { kind = 'all', query = '' } = cache.ui.incidents || {};
  const test = LOG.find(l => l[0] === kind)[2], words = query.trim().toUpperCase();
  const found = list.filter(m => test(m) && (!words || m.message.toUpperCase().includes(words)
    || carNumbers(m.message).some(dn => (driverOf(cache, dn).full_name || '').toUpperCase().includes(words))
    || `LAP ${m.lap_number}` === words));
  if (!found.length) return '<li class="ri-none">Nothing matches.</li>';
  const time = m => new Date(m.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return found.map(m => `<li><span>${race && m.lap_number ? `Lap ${m.lap_number}` : time(m)}</span><p>${esc(m.message)}</p></li>`).join('');
}

export function renderIncidents(container, { cache, open }) {
  const list = [...(cache.incidents || [])].filter(m => m.message).sort((a, b) => new Date(a.date) - new Date(b.date));
  if (!list.length) {
    container.innerHTML = nothing('No race control messages for this session');
    return;
  }
  const race = isRaceName(cache.currentSessionType);
  const events = mainEvents(cache, list);
  const ofKind = kind => events.filter(e => e.kind === kind);
  const deleted = list.filter(m => /DELETED/.test(m.message));
  const perCar = new Map();
  for (const m of deleted) for (const dn of carNumbers(m.message)) perCar.set(dn, (perCar.get(dn) || 0) + 1);
  const worst = [...perCar].sort((a, b) => b[1] - a[1])[0];
  const clock = e => new Date(e.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const when = e => (e.kind === 'later' ? 'After' : race ? `Lap ${e.lap}` : e.phase ? `Part ${e.phase}` : clock(e));
  const state = cache.ui.incidents ||= {};

  container.innerHTML = `
    ${race ? strip(cache, events) : ''}
    ${events.length
      ? `<ol class="ri-story">${events.map(e => `
          <li class="is-${e.kind}"${e.dn !== undefined ? ` data-driver-number="${e.dn}" style="--team:${teamColorOf(cache, e.dn)}"` : ''}><span>${when(e)}</span><p>${sentence(cache, e, race)}</p></li>`).join('')}</ol>`
      : `<p class="tl-headline">${race ? 'A clean one: no safety car, no retirements and no penalties.' : 'A calm session: no red flags and no penalties.'}</p>`}
    ${facts([
      race && ['Safety cars', ofKind('sc').length + ofKind('vsc').length || '0', ofKind('vsc').length ? `${ofKind('vsc').length} virtual` : ''],
      ['Red flags', String(ofKind('red').length)],
      race && ['Penalties', String(ofKind('penalty').length)],
      ['Lap times deleted', String(deleted.length), worst ? `Most: ${nameOf(cache, worst[0])}, ${worst[1]}` : 'For leaving the track']
    ])}
    ${fold(`All ${list.length} messages from race control`, `
      <div class="ri-tools">
        <select aria-label="Which messages">${LOG.map(([v, label]) => `<option value="${v}"${v === (state.kind || 'all') ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <input type="search" placeholder="Driver or word" aria-label="Search the messages" value="${esc(state.query || '')}">
      </div>
      <ul class="ri-log">${logRows(cache, list, race)}</ul>`)}`;

  const details = container.querySelector('details');
  details.open = Boolean(state.open);
  details.addEventListener('toggle', () => { state.open = details.open; });
  const refresh = () => { container.querySelector('.ri-log').innerHTML = logRows(cache, list, race); };
  container.querySelector('.ri-tools select').addEventListener('change', e => { state.kind = e.target.value; refresh(); });
  container.querySelector('.ri-tools input').addEventListener('input', e => { state.query = e.target.value; refresh(); });
  bindDrivers(container, open);
}
