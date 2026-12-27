// =============================================
// PITCORNER — Race page, Strategy tab
// Everyone's tyres on one line per driver, then the quickest stops and how each tyre did.
// Races before 2023 have pit stops but no tyres, so those show the stops alone.
// =============================================

import { formatLapTime, getCompoundClass } from './utils.js';
import { count } from './profile-modal.js';
import { bindDrivers, driverOf, facts, favorite, nameOf, nothing, showTip, teamColorOf } from './race-parts.js';

const TYRES = [['SOFT', 'Soft'], ['MEDIUM', 'Medium'], ['HARD', 'Hard'], ['INTERMEDIATE', 'Intermediate'], ['WET', 'Wet']];
const tyreOf = raw => TYRES.find(([key]) => String(raw || '').toUpperCase().startsWith(key.slice(0, 4))) || (/RAIN/i.test(raw) ? TYRES[4] : ['UNKNOWN', 'Unknown']);
const dot = ([key, name]) => `<i class="rs-tyre ${getCompoundClass(key)}" title="${name}">${name[0]}</i>`;
const outOf = o => (!o ? '' : ['DNS', 'DSQ'].includes(o.status) ? '–' : o.position);
const scaleOf = last => [1, ...[10, 20, 30, 40, 50, 60, 70].filter(n => n < last - 4), last]
  .map(n => `<span style="left:${((n - 0.5) / last) * 100}%">${n === 1 ? 'Lap 1' : n}</span>`).join('');

/** A stop is timed standing still when we have it, otherwise the whole way through the pit lane */
function stopTime(p) {
  const still = Number(p.stop_duration), lane = Number(p.lane_duration ?? p.pit_duration);
  if (still > 1.2 && still < 60) return { seconds: still, still: true };
  return lane > 8 && lane < 120 ? { seconds: lane, still: false } : null;
}

export function renderStrategy(container, { cache, open }) {
  const { stints, pits, order, laps } = cache;
  if (!stints?.length) {
    container.innerHTML = nothing('No tyre data for this session');
    return;
  }
  const last = Math.max(1, ...(laps || []).map(l => l.lap_number || 0), ...stints.map(s => s.lap_end || 0));
  const timed = (laps || []).filter(l => l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1);
  const limit = Math.min(...timed.map(l => l.lap_duration), Infinity) * 1.12;
  const normal = timed.filter(l => l.lap_duration <= limit);

  const drivers = order?.length ? order.map(o => o.driver_number) : [...new Set(stints.map(s => s.driver_number))];
  const tyres = new Map();
  const sets = new Map();
  for (const dn of drivers) {
    const own = stints.filter(s => s.driver_number === dn).sort((a, b) => (a.stint_number || 0) - (b.stint_number || 0));
    if (!own.length) continue;
    const driven = Math.max(0, ...(laps || []).filter(l => l.driver_number === dn).map(l => l.lap_number || 0)) || last;
    sets.set(dn, own.map((s, i) => {
      // The end of a stint is sometimes missing: it ran until the next one began, or as far as the driver got
      const from = Math.max(1, s.lap_start || 1), end = s.lap_end || (own[i + 1]?.lap_start ? own[i + 1].lap_start - 1 : driven);
      const to = Math.max(from, end), tyre = tyreOf(s.compound);
      const times = normal.filter(l => l.driver_number === dn && l.lap_number >= from && l.lap_number <= to).map(l => l.lap_duration);
      const set = {
        dn, tyre, from, to, laps: to - from + 1, age: s.tyre_age_at_start || 0, used: s.tyre_age_at_start > 0 || s.tyre_new === false,
        average: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null, best: times.length ? Math.min(...times) : null
      };
      const all = tyres.get(tyre[0]) || tyres.set(tyre[0], { tyre, laps: 0, longest: null, best: null }).get(tyre[0]);
      all.laps += set.laps;
      if (!all.longest || set.laps > all.longest.laps) all.longest = set;
      if (set.best && !(all.best?.best <= set.best)) all.best = set;
      return set;
    }));
  }
  const used = [...tyres.values()].sort((a, b) => b.laps - a.laps), total = used.reduce((s, t) => s + t.laps, 0);
  const stops = (pits || []).map(p => ({ ...p, ...stopTime(p) })).filter(p => p.seconds);
  const still = stops.filter(p => p.still);
  const quick = (still.length ? still : stops).sort((a, b) => a.seconds - b.seconds).slice(0, 5);
  const stopsOf = dn => (pits || []).filter(p => p.driver_number === dn).length || Math.max(0, sets.get(dn).length - 1);

  const bar = s => `<i class="${getCompoundClass(s.tyre[0])}${s.used ? ' is-used' : ''}" style="flex:${s.laps}" data-set="${s.dn}|${s.from}">${s.laps > last * 0.06 ? s.laps : ''}</i>`;
  container.innerHTML = `
    <div class="rs-key">${used.map(t => `<span>${dot(t.tyre)}${t.tyre[1]}</span>`).join('')}${[...sets.values()].flat().some(s => s.used) ? `<span><i class="rs-tyre is-used"></i>${/^(Race|Sprint)$/.test(cache.currentSessionType) ? 'Used before the race' : 'Used tyres'}</span>` : ''}</div>
    <div class="rs">
      <div class="rs-row rs-scale" aria-hidden="true"><span></span><span></span><div class="ri-laps">${scaleOf(last)}</div><small>Stops</small></div>
      ${[...sets].map(([dn, own]) => { const fav = favorite(driverOf(cache, dn)), end = own.at(-1).to; return `
        <div class="rs-row ${fav.cls}" data-driver-number="${dn}" role="button" style="--team:${teamColorOf(cache, dn)}" aria-label="${nameOf(cache, dn)}: ${own.map(s => `${s.tyre[1]} for ${count(s.laps, 'lap')}`).join(', ')}">
          <span>${outOf(order?.find(o => o.driver_number === dn))}</span><b>${nameOf(cache, dn)}</b>
          <div class="rs-bar">${own.map(bar).join('')}${end < last ? `<i class="rs-rest" style="flex:${last - end}"></i>` : ''}</div><small>${stopsOf(dn)}</small>
        </div>`; }).join('')}
    </div>
    <div class="rs-lists">
      ${quick.length ? `<section>
        <h4 class="rp-title">Quickest stops</h4>
        <table class="rt"><tbody>${quick.map((p, i) => `
          <tr style="--team:${teamColorOf(cache, p.driver_number)}"><td class="rt-pos">${i + 1}</td><td class="rt-name"><span>${nameOf(cache, p.driver_number)}</span></td><td class="num">Lap ${p.lap_number}</td><td class="num"><b>${p.seconds.toFixed(quick[0].still ? 2 : 1)}s</b></td></tr>`).join('')}</tbody></table>
        <p class="tl-note">${quick[0].still ? 'How long the car stood still.' : 'The whole way through the pit lane.'}</p>
      </section>` : ''}
      <section>
        <h4 class="rp-title">How each tyre did</h4>
        <table class="rt">
          <thead><tr><th>Tyre</th><th class="num">Used for</th><th class="num">Longest run</th><th class="num">Best lap</th></tr></thead>
          <tbody>${used.map(t => `
            <tr><td class="rs-name">${dot(t.tyre)}<span>${t.tyre[1]}</span></td><td class="num"><b>${Math.round((t.laps / total) * 100)}%</b></td>
              <td class="num">${count(t.longest.laps, 'lap')}<small>${nameOf(cache, t.longest.dn)}</small></td>
              <td class="num">${t.best ? `${formatLapTime(t.best.best)}<small>${nameOf(cache, t.best.dn)}</small>` : ''}</td></tr>`).join('')}</tbody>
        </table>
        <p class="tl-note">“Used for” is the share of all laps in this race.</p>
      </section>
    </div>`;

  const chart = container.querySelector('.rs');
  chart.addEventListener('pointermove', e => {
    const at = e.target.closest?.('[data-set]')?.dataset.set.split('|').map(Number);
    if (!at) return showTip('');
    const s = sets.get(at[0]).find(x => x.from === at[1]);
    showTip(`<strong>${nameOf(cache, s.dn)}, ${s.tyre[1].toLowerCase()} tyres</strong>
      <span>Laps<b>${s.from} to ${s.to}</b></span><span>Tyres<b>${s.age ? `${count(s.age, 'lap')} old` : s.used ? 'used' : 'new'}</b></span>
      ${s.average ? `<span>Average lap<b>${formatLapTime(s.average)}</b></span><span>Best lap<b>${formatLapTime(s.best)}</b></span>` : ''}`, e);
  });
  chart.addEventListener('pointerleave', () => showTip(''));
  bindDrivers(container, dn => { showTip(''); open(dn); });
}

/** 2011 to 2022: when everyone stopped and how long it took */
export function renderPitStops(container, { cache }) {
  const { fullPits: pits, order, laps } = cache;
  if (!pits.length) {
    container.innerHTML = nothing('No pit stops recorded for this race');
    return;
  }
  const done = new Map();
  for (const l of laps || []) done.set(l.driver_number, Math.max(done.get(l.driver_number) || 0, l.lap_number || 0));
  const last = Math.max(...done.values(), ...pits.map(p => p.lap_number), 1);
  const LONG = 60; // a red flag or a long repair, not a normal stop
  const normal = pits.filter(p => p.lane_duration > 0 && p.lane_duration < LONG).sort((a, b) => a.lane_duration - b.lane_duration);
  const seconds = p => !(p.lane_duration > 0) ? '–' : p.lane_duration < LONG ? `${p.lane_duration.toFixed(1)}s` : `${Math.floor(p.lane_duration / 60)}m ${String(Math.floor(p.lane_duration % 60)).padStart(2, '0')}s`;
  const byDriver = new Map();
  for (const p of pits) byDriver.set(p.driver_number, [...(byDriver.get(p.driver_number) || []), p]);
  const busiest = [...byDriver].sort((a, b) => b[1].length - a[1].length)[0];

  container.innerHTML = `
    ${facts([
      ['Pit stops', pits.length, `By ${count(byDriver.size, 'driver')}`],
      normal[0] && ['Quickest', seconds(normal[0]), `${nameOf(cache, normal[0].driver_number)}, lap ${normal[0].lap_number}`],
      normal[0] && ['Average', `${(normal.reduce((s, p) => s + p.lane_duration, 0) / normal.length).toFixed(1)}s`],
      ['Most stops', busiest[1].length, nameOf(cache, busiest[0])]
    ])}
    <div class="op-list">
      ${(order || []).map(o => {
        const stops = (byDriver.get(o.driver_number) || []).sort((a, b) => a.lap_number - b.lap_number);
        const total = Math.min(last, done.get(o.driver_number) || last);
        if (!stops.length && total < 2) return '';
        return `<div class="op-row" style="--team:${teamColorOf(cache, o.driver_number)}">
          <b>${nameOf(cache, o.driver_number)}</b>
          <div class="op-main">
            <div class="op-track" aria-hidden="true"><span style="width:${(total / last) * 100}%"></span>${stops.map(p => `<i style="left:${(p.lap_number / last) * 100}%"></i>`).join('')}</div>
            <div class="op-stops">${stops.length ? stops.map(p => `<span>Lap ${p.lap_number} <b>${seconds(p)}</b></span>`).join('') : '<span>No stops</span>'}</div>
          </div>
        </div>`;
      }).join('')}
    </div>
    <p class="tl-note">Times cover the whole trip through the pit lane, not just the tyre change. Long ones are usually red flags or repairs. Tyre types aren't recorded for seasons before 2023.</p>`;
}
