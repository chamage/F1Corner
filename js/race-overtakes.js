// =============================================
// PITCORNER — Race page, Overtakes tab
// Who made and lost the most places on track, when it happened, then every pass lap by lap.
// =============================================

import { ordinal } from './utils.js';
import { count } from './profile-modal.js';
import { choice, codeOf, driverOf, favorite, nameOf, nothing, teamColorOf } from './race-parts.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';

const FIRST = 60; // a race can have 300 passes or more, so the list starts short

const WHICH = { all: () => true, points: o => o.position <= 10, podium: o => o.position <= 3 };

export function renderOvertakes(container, { cache }) {
  const all = [...(cache.overtakes || [])].sort((a, b) => new Date(a.date) - new Date(b.date));
  if (!all.length) {
    container.innerHTML = nothing('No overtakes were recorded for this race');
    return;
  }
  const state = cache.ui.overtakes ||= { which: 'all', driver: null, lap: null, all: false };

  const tally = new Map();
  const of = dn => tally.get(dn) || tally.set(dn, { dn, made: 0, lost: 0 }).get(dn);
  const perLap = new Map();
  for (const o of all) {
    of(o.overtaking_driver_number).made++;
    of(o.overtaken_driver_number).lost++;
    if (o.lap_number) perLap.set(o.lap_number, (perLap.get(o.lap_number) || 0) + 1);
  }
  const rows = [...tally.values()].sort((a, b) => b.made - a.made || a.lost - b.lost);
  const widest = Math.max(...rows.flatMap(r => [r.made, r.lost]));
  const mostLost = [...rows].sort((a, b) => b.lost - a.lost)[0];
  const laps = Math.max(...perLap.keys(), ...(cache.laps || []).map(l => l.lap_number || 0), 1);
  const [busyLap, busiest] = [...perLap].sort((a, b) => b[1] - a[1])[0] || [];
  const ticks = [1, ...[10, 20, 30, 40, 50, 60, 70].filter(n => n < laps - 4), laps];

  container.innerHTML = `<div class="ro">
    <p class="tl-headline"><strong>${nameOf(cache, rows[0].dn)}</strong> made the most passes, ${rows[0].made}. ${mostLost === rows[0] ? 'They were' : `<strong>${nameOf(cache, mostLost.dn)}</strong> was`}${mostLost === rows[0] ? ' also' : ''} passed most often, ${count(mostLost.lost, 'time')}.${busyLap ? ` The busiest lap was lap ${busyLap}, with ${busiest}.` : ''}</p>
    <div class="ro-top">
      <section>
        <h4 class="rp-title">Passes per driver</h4>
        <div class="ro-duel ro-head" aria-hidden="true"><span></span><span>Lost</span><span>Made</span></div>
        <div class="ro-duels">${rows.map(r => `
          <button type="button" class="ro-duel ${favorite(driverOf(cache, r.dn)).cls}" data-pick="${r.dn}" style="--team:${teamColorOf(cache, r.dn)}" aria-label="${nameOf(cache, r.dn)}: ${r.made} made, ${r.lost} lost">
            <b>${nameOf(cache, r.dn)}</b>
            <span class="is-lost"><i style="width:${(r.lost / widest) * 100}%"></i><em>${r.lost}</em></span>
            <span class="is-made"><i style="width:${(r.made / widest) * 100}%"></i><em>${r.made}</em></span>
          </button>`).join('')}</div>
      </section>
      <section>
        <h4 class="rp-title">Passes per lap</h4>
        <div class="ro-laps">${Array.from({ length: laps }, (_, i) => i + 1).map(n =>
          `<button type="button" data-lap="${n}" title="Lap ${n}: ${perLap.get(n) || 0}" aria-label="Lap ${n}: ${count(perLap.get(n) || 0, 'pass', 'passes')}" ${perLap.get(n) ? '' : 'disabled'}><i style="height:${((perLap.get(n) || 0) / (busiest || 1)) * 100}%"></i></button>`).join('')}</div>
        <div class="ri-laps">${ticks.map(n => `<span style="left:${((n - 0.5) / laps) * 100}%">${n === 1 ? 'Lap 1' : n}</span>`).join('')}</div>
        <p class="tl-note">Passes while others are in the pits count too. Pick a driver or a lap to see just those passes.</p>
      </section>
    </div>
    <section class="ro-list" id="ro-list"></section></div>`;

  const list = container.querySelector('#ro-list');
  const draw = () => {
    container.querySelectorAll('[data-pick]').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.pick) === state.driver));
    container.querySelectorAll('[data-lap]').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.lap) === state.lap));
    const shown = all.filter(o => WHICH[state.which](o) && (!state.lap || o.lap_number === state.lap)
      && (!state.driver || o.overtaking_driver_number === state.driver || o.overtaken_driver_number === state.driver));
    const byLap = new Map();
    const listed = state.all || shown.length <= FIRST * 1.25 ? shown : shown.slice(0, FIRST);
    for (const o of listed) byLap.set(o.lap_number || 0, [...(byLap.get(o.lap_number || 0) || []), o]);
    const mine = dn => { const d = driverOf(cache, dn); return isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name); };
    const about = [state.driver && `with ${nameOf(cache, state.driver)}`, state.lap && `on lap ${state.lap}`].filter(Boolean).join(' ');
    list.innerHTML = `
      <div class="ro-bar">
        <h4 class="rp-title">${count(shown.length, 'pass', 'passes')}${about ? ` ${about}` : ''}</h4>
        ${about ? '<button type="button" class="text-btn" data-reset>Show everyone</button>' : ''}
        ${choice('Which places', [['all', 'All places'], ['points', 'Top 10'], ['podium', 'Top 3']], state.which)}
      </div>
      ${shown.length ? `<ol>${[...byLap].map(([lap, passes]) => `
        <li><span>${lap ? `Lap ${lap}` : ''}</span><div>${passes.map(o => `
          <p class="${mine(o.overtaking_driver_number) || mine(o.overtaken_driver_number) ? 'is-fav' : ''}" style="--team:${teamColorOf(cache, o.overtaking_driver_number)}"><b title="${nameOf(cache, o.overtaking_driver_number)}">${codeOf(cache, o.overtaking_driver_number)}</b> past <span title="${nameOf(cache, o.overtaken_driver_number)}">${codeOf(cache, o.overtaken_driver_number)}</span> <small>${o.position === 1 ? 'for the lead' : ordinal(o.position)}</small></p>`).join('')}</div></li>`).join('')}</ol>${listed.length < shown.length ? `<button type="button" class="text-btn" data-all>Show all ${shown.length}</button>` : ''}`
        : '<p class="tl-note">No passes here.</p>'}`;
  };
  container.firstElementChild.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pick) state.driver = state.driver === Number(b.dataset.pick) ? null : Number(b.dataset.pick);
    else if (b.dataset.lap) state.lap = state.lap === Number(b.dataset.lap) ? null : Number(b.dataset.lap);
    else if (b.dataset.choose) state.which = b.dataset.choose;
    else if ('all' in b.dataset) state.all = true;
    else if ('reset' in b.dataset) state.driver = state.lap = null;
    else return;
    draw();
  });
  draw();
}
