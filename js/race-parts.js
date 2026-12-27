// =============================================
// PITCORNER — Shared pieces of the race page tabs
// Every tab gets { cache, open }: the data of the open session, and how to open one driver.
// What a visitor picked on a tab lives in cache.ui and is dropped when another session opens.
// =============================================

import { getTeamColor } from './utils.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';
import { esc, surname } from './profile-modal.js';

export const driverOf = (cache, dn) => cache.driverMap?.get(Number(dn))
  || { driver_number: dn, name_acronym: `#${dn}`, full_name: `Driver #${dn}`, team_name: '', team_colour: '666666', headshot_url: '' };
export const nameOf = (cache, dn) => esc(surname(driverOf(cache, dn)));
export const codeOf = (cache, dn) => esc(driverOf(cache, dn).name_acronym || `#${dn}`);
export const teamColorOf = (cache, dn) => getTeamColor(driverOf(cache, dn).team_colour);

/** Class and star for the visitor's own driver or team */
export function favorite(driver) {
  const mine = isFavoriteDriver(driver?.name_acronym);
  return {
    cls: mine ? 'is-fav' : isFavoriteTeam(driver?.team_name) ? 'is-fav-team' : '',
    star: mine ? '<i class="ic ic-starred fav-inline-star" role="img" aria-label="Your favorite"></i>' : ''
  };
}

/** Moved up or down so many places */
export function moved(places) {
  if (!places) return '';
  return places > 0
    ? `<span class="mv is-up" aria-label="up ${places}">▲${places}</span>`
    : `<span class="mv is-down" aria-label="down ${-places}">▼${-places}</span>`;
}

/** A row of figures. @param items [label, value, note]; empty ones are left out */
export function facts(items) {
  const filled = items.filter(i => i && i[1] !== null && i[1] !== undefined && i[1] !== '');
  return filled.length ? `<dl class="facts">${filled.map(([label, value, note]) =>
    `<div><dt>${label}</dt><dd>${value}${note ? `<small>${note}</small>` : ''}</dd></div>`).join('')}</dl>` : '';
}

export const nothing = text => `<div class="no-data"><div class="no-data-text">${text}</div></div>`;

/** Rows with data-driver-number open that driver, by mouse or keyboard */
export function bindDrivers(container, open) {
  container.querySelectorAll('[data-driver-number]').forEach(row => {
    const go = () => open(Number(row.dataset.driverNumber));
    row.addEventListener('click', go);
    if (row.tagName === 'BUTTON') return;
    row.tabIndex = 0;
    row.addEventListener('keydown', e => {
      if (e.target !== row || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      go();
    });
  });
}

/** One switch out of a few. @param options [value, label] */
export const choice = (name, options, value) => `<div class="tk-switch rp-switch" role="group" aria-label="${name}">${options.map(([v, label]) =>
  `<button type="button" data-choose="${v}" aria-pressed="${v === value}">${label}</button>`).join('')}</div>`;

let tip = null;
/** Small box next to the pointer; no html hides it */
export function showTip(html, event) {
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'rp-tip';
    document.body.append(tip);
  }
  tip.hidden = !html;
  if (!html) return;
  tip.innerHTML = html;
  const { width, height } = tip.getBoundingClientRect();
  const x = event.clientX + 16 + width > innerWidth ? event.clientX - width - 16 : event.clientX + 16;
  const y = Math.min(event.clientY + 16, innerHeight - height - 8);
  tip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
}

/**
 * When everyone finished each lap, in ms: Map driver -> [lap 1, lap 2, ...], null where unknown.
 * Newer races say when each lap began, so a lap ends when the next one starts. Older ones only have lap times to add up.
 * @param official [{ driver_number, gap_to_leader }]: the last lap is timed less exactly than the result, which matters in a photo finish
 */
export function lineTimes(laps, official = []) {
  const byDriver = new Map();
  for (const l of laps || []) {
    if (!(l.lap_number > 0)) continue;
    if (!byDriver.has(l.driver_number)) byDriver.set(l.driver_number, new Map());
    byDriver.get(l.driver_number).set(l.lap_number, l);
  }
  const last = Math.max(0, ...[...byDriver.values()].flatMap(m => [...m.keys()]));
  const dated = (laps || []).some(l => l.date_start);
  const times = new Map([...byDriver].map(([dn, own]) => {
    let sum = 0;
    return [dn, Array.from({ length: last }, (_, i) => {
      const lap = own.get(i + 1), next = own.get(i + 2);
      if (!dated) { sum = lap?.lap_duration > 0 ? sum + lap.lap_duration * 1000 : NaN; return sum || null; }
      if (!lap && !next) return null;
      if (next?.date_start) return Date.parse(next.date_start);
      return lap?.date_start && lap.lap_duration > 0 ? Date.parse(lap.date_start) + lap.lap_duration * 1000 : null;
    })];
  }));
  // The slow lap back to the pits is sometimes listed too, without a time
  let n = last;
  while (n && [...times.values()].every(own => own[n - 1] == null)) n--;
  for (const own of times.values()) own.length = n;

  const gaps = new Map(official.filter(r => typeof r.gap_to_leader === 'number').map(r => [r.driver_number, r.gap_to_leader * 1000]));
  const winner = [...gaps].find(([, gap]) => gap === 0)?.[0], flag = times.get(winner)?.[n - 1];
  if (flag) for (const [dn, own] of times) if (gaps.has(dn) && Math.abs(flag + gaps.get(dn) - own[n - 1]) < 500) own[n - 1] = flag + gaps.get(dn);
  return times;
}

/** Everyone's place at the end of each lap: Map driver -> [place on lap 1, lap 2, ...], null once they stop. */
export function placesByLap(laps, official) {
  const times = lineTimes(laps, official), listed = new Map();
  for (const l of laps || []) if (l.position) listed.set(`${l.driver_number}|${l.lap_number}`, l.position);
  const last = [...times.values()][0]?.length || 0;
  const places = new Map([...times.keys()].map(dn => [dn, new Array(last).fill(null)]));
  for (let n = 1; n <= last; n++) {
    const over = [...times].map(([dn, own]) => [dn, listed.get(`${dn}|${n}`) || own[n - 1]]).filter(([, at]) => at);
    over.sort((a, b) => a[1] - b[1]).forEach(([dn], i) => { places.get(dn)[n - 1] = i + 1; });
  }
  return places;
}

/** Who led how many laps, and how often the lead changed, counted at the line at the end of each lap */
export function leadStory(places) {
  const laps = Math.max(0, ...[...places.values()].map(p => p.length));
  const led = new Map();
  let changes = 0, before = null;
  for (let i = 0; i < laps; i++) {
    const leader = [...places].find(([, p]) => p[i] === 1)?.[0];
    if (leader === undefined) continue;
    led.set(leader, (led.get(leader) || 0) + 1);
    if (before !== null && before !== leader) changes++;
    before = leader;
  }
  return { changes, led: [...led].sort((a, b) => b[1] - a[1]) };
}
