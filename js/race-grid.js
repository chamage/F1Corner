// =============================================
// PITCORNER — Race page, Grid tab
// The starting grid the way it stands on the track: two by two, pole at the front.
// A note appears only where something changed: a penalty, a pit lane start, places won or lost.
// =============================================

import { formatLapTime, ordinal } from './utils.js';
import { count, esc } from './profile-modal.js';
import { bindDrivers, driverOf, favorite, moved, nameOf, nothing, teamColorOf } from './race-parts.js';

const OUT = { DNF: 'Retired', DNS: 'Did not start', DSQ: 'Disqualified' };

/**
 * @param view { startingGrid, qualiOrder, raceOrder, qualiDrivers, raceWord }: official grid, both classifications,
 *   the drivers of qualifying (for the order's numbers) and what to call the race
 */
function gridEntries(cache, { startingGrid, qualiOrder, raceOrder, qualiDrivers }) {
  const byCode = new Map([...(cache.driverMap || [])].map(([dn, d]) => [d.name_acronym, Number(dn)]));
  const quali = new Map();
  for (const q of qualiOrder) {
    if (q?.driver_number == null) continue;
    quali.set(Number(q.driver_number), q);
    // A driver may have had another number that day
    const code = qualiDrivers.find(d => Number(d.driver_number) === Number(q.driver_number))?.name_acronym;
    if (byCode.has(code) && !quali.has(byCode.get(code))) quali.set(byCode.get(code), q);
  }
  const race = new Map(raceOrder.filter(r => r?.driver_number != null).map(r => [Number(r.driver_number), r]));

  const entry = (dn, grid, time) => {
    const q = quali.get(dn), r = race.get(dn);
    const qualified = q && q.status !== 'DNS' && typeof q.position === 'number' ? q.position : null;
    return {
      dn, grid, qualified,
      time: time || q?.bestLap || q?.q3 || q?.q2 || q?.q1 || null,
      finish: r?.status === 'FINISHED' && typeof r.position === 'number' ? r.position : null,
      status: r?.status || null
    };
  };
  if (startingGrid.length) {
    const list = startingGrid.map(g => entry(Number(g.driver_number), g.position > 0 && !g.is_pit_lane ? g.position : null, g.lap_duration));
    const seen = new Set(list.map(e => e.dn));
    for (const dn of race.keys()) if (!seen.has(dn)) list.push(entry(dn, null));
    return list;
  }
  return qualiOrder.map(q => entry(Number(q.driver_number), q.status !== 'DNS' && typeof q.position === 'number' ? q.position : null));
}

export function renderGrid(container, { cache, open }, view) {
  const list = gridEntries(cache, view);
  if (!list.length) {
    container.innerHTML = nothing(`No starting grid for this ${view.raceWord} yet`);
    return;
  }
  const official = view.startingGrid.length > 0;
  const onGrid = list.filter(e => e.grid).sort((a, b) => a.grid - b.grid);
  const offGrid = list.filter(e => !e.grid).sort((a, b) => (a.qualified || 99) - (b.qualified || 99));
  const raced = list.some(e => e.finish);
  const penalised = onGrid.filter(e => e.qualified && e.grid > e.qualified);
  const fromPits = offGrid.filter(e => e.status && e.status !== 'DNS');
  const pole = onGrid.find(e => e.grid === 1);
  const climber = onGrid.filter(e => e.finish && e.grid > e.finish).sort((a, b) => (b.grid - b.finish) - (a.grid - a.finish))[0];

  const headline = [
    pole && `<strong>${nameOf(cache, pole.dn)}</strong> ${raced ? `started from pole and ${pole.finish === 1 ? 'won' : pole.finish ? `finished ${ordinal(pole.finish)}` : pole.status === 'DNF' ? 'retired' : 'was not classified'}` : 'starts from pole'}.`,
    climber && `<strong>${nameOf(cache, climber.dn)}</strong> gained the most places, from ${ordinal(climber.grid)} to ${ordinal(climber.finish)}.`,
    official && view.qualiOrder.length && !penalised.length && !fromPits.length && 'Nobody had a grid penalty.'
  ].filter(Boolean).join(' ');

  const timed = list.some(e => e.time);
  const slot = e => {
    const d = driverOf(cache, e.dn), fav = favorite(d);
    const shift = e.grid && e.qualified ? e.qualified - e.grid : 0;
    const note = !e.grid
      ? (e.status === 'DNS' ? 'Did not start' : `Pit lane${e.qualified ? `, qualified ${ordinal(e.qualified)}` : ''}`)
      : shift < 0 ? `Qualified ${ordinal(e.qualified)}, moved back ${-shift}` : '';
    const end = e.finish
      ? `<span class="rg-end" title="Finished ${ordinal(e.finish)}">P${e.finish} ${e.grid ? moved(e.grid - e.finish) : ''}</span>`
      : raced && e.status && e.status !== 'FINISHED' && e.grid ? `<span class="rg-end is-out">${OUT[e.status] || e.status}</span>` : '';
    return `
      <div class="rg-slot ${fav.cls}" ${e.grid ? `style="--team:${teamColorOf(cache, e.dn)};grid-column:${e.grid % 2 ? 1 : 2};grid-row:${e.grid} / span 2"` : `style="--team:${teamColorOf(cache, e.dn)}"`}
        data-driver-number="${e.dn}" role="button" aria-label="${e.grid ? `${ordinal(e.grid)}: ` : ''}${esc(d.full_name)}${e.finish ? `, finished ${ordinal(e.finish)}` : ''}">
        ${e.grid ? `<b class="rg-pos">${e.grid}</b>` : ''}
        <span class="rg-name">${nameOf(cache, e.dn)}${fav.star}</span>
        ${end}
        ${note || timed ? `<small>${note || (e.time ? formatLapTime(e.time) : 'No time')}</small>` : ''}
      </div>`;
  };

  container.innerHTML = `
    <p class="tl-headline">${headline}</p>
    ${official ? '' : `<p class="tl-note rg-provisional">The final grid isn't out yet. This is the order from ${view.qualiWord}.</p>`}
    <div class="rg-track">${onGrid.map(slot).join('')}</div>
    ${offGrid.length ? `<h4 class="rp-title">Not on the grid</h4><div class="rg-off">${offGrid.map(slot).join('')}</div>` : ''}
    <p class="tl-note">${raced ? `${timed ? `Times are from ${view.qualiWord}. ` : ''}On the right: where each driver finished, and places gained or lost.` : timed ? `Times are from ${view.qualiWord}.` : ''}${penalised.length ? ` ${count(penalised.length, 'driver')} moved back because of penalties.` : ''}</p>`;
  bindDrivers(container, open);
}
