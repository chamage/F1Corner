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
 * Everyone's place at the end of each lap: Map driver -> [place on lap 1, lap 2, ...], null once they stop.
 * Older races list the places. Newer ones say when each lap began, which gives the order over the line.
 */
export function placesByLap(laps) {
  const byDriver = new Map();
  for (const l of laps || []) {
    if (!(l.lap_number > 0)) continue;
    if (!byDriver.has(l.driver_number)) byDriver.set(l.driver_number, new Map());
    byDriver.get(l.driver_number).set(l.lap_number, l);
  }
  const last = Math.max(0, ...[...byDriver.values()].flatMap(m => [...m.keys()]));
  const places = new Map([...byDriver.keys()].map(dn => [dn, new Array(last).fill(null)]));
  const finishedAt = (own, n) => {
    const lap = own.get(n), next = own.get(n + 1);
    if (!lap && !next) return null;
    if (next?.date_start) return Date.parse(next.date_start);
    return lap?.date_start && lap.lap_duration > 0 ? Date.parse(lap.date_start) + lap.lap_duration * 1000 : null;
  };
  for (let n = 1; n <= last; n++) {
    const over = [];
    for (const [dn, own] of byDriver) {
      const listed = own.get(n)?.position;
      const at = listed || finishedAt(own, n);
      if (at) over.push([dn, at]);
    }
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
