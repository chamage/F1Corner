// =============================================
// PITCORNER — Race page, Lap times and Positions tabs
// Both are one chart with one way to choose who is on it: the names below it, or a ready-made group.
// =============================================

import { drawLineChart } from './charts.js';
import { formatLapTime, ordinal } from './utils.js';
import { count } from './profile-modal.js';
import { bindDrivers, codeOf, driverOf, favorite, leadStory, moved, nameOf, nothing, placesByLap, showTip, teamColorOf } from './race-parts.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';

const DASHES = [null, [7, 5], [2, 4]];

/** Session order first, then anyone the results leave out */
function everyone(cache) {
  const driven = new Set(cache.laps.map(l => l.driver_number));
  return [...new Set([...(cache.order || []).map(o => o.driver_number).filter(dn => driven.has(dn)), ...driven])];
}

/** Teammates share a colour, so the second one always gets a dashed line */
function lineStyles(cache, drivers) {
  const seen = new Map();
  return new Map(drivers.map(dn => {
    const color = teamColorOf(cache, dn), n = seen.get(color) || 0;
    seen.set(color, n + 1);
    return [dn, { color, dash: DASHES[Math.min(n, 2)] }];
  }));
}

/**
 * The chart and everything that controls it.
 * @param o { key, groups: [[name, drivers]], start: drivers, first: number of the first point,
 *   lines(state) -> Map driver -> values, format, chart(datasets) -> options, slow: offers the slow laps, label }
 */
function chartBlock(container, cache, o) {
  const drivers = everyone(cache), styles = lineStyles(cache, drivers);
  const last = Math.max(...cache.laps.map(l => l.lap_number || 0), 1);
  const state = cache.ui[o.key] ||= { picked: new Set(o.start), group: '', from: o.first, to: last, slow: false };
  const point = n => (n === 0 ? 'Grid' : n);
  const options = value => Array.from({ length: last - o.first + 1 }, (_, i) => i + o.first).map(n => `<option value="${n}"${n === value ? ' selected' : ''}>${n === 0 ? 'the start' : `lap ${n}`}</option>`).join('');

  container.innerHTML = `
    <div class="rc">
      <canvas role="img" aria-label="${o.label}"></canvas>
      <div class="rc-picks" role="group" aria-label="Drivers on the chart">${drivers.map(dn => {
        const s = styles.get(dn), fav = favorite(driverOf(cache, dn));
        return `<button type="button" data-on="${dn}" class="${fav.cls} ${s.dash ? 'is-dashed' : ''}" style="--team:${s.color}" title="${nameOf(cache, dn)}">${codeOf(cache, dn)}</button>`;
      }).join('')}</div>
      <div class="rc-options">
        <label>Show <select data-group><option value="">chosen drivers</option>${o.groups.map(([name]) => `<option>${name}</option>`).join('')}</select></label>
        <label>From <select data-from>${options(state.from)}</select></label>
        <label>to <select data-to>${options(state.to)}</select></label>
        ${o.slow ? `<label class="rc-check"><input type="checkbox" data-slow${state.slow ? ' checked' : ''}> Include slow laps</label>` : ''}
        <button type="button" class="text-btn" data-full><i class="ic ic-expand" aria-hidden="true"></i> Full screen</button>
      </div>
    </div>`;
  const root = container.querySelector('.rc'), canvas = root.querySelector('canvas');
  const datasets = () => {
    const lines = o.lines(state);
    return drivers.filter(dn => state.picked.has(dn)).map(dn => ({
      dn, label: codeOf(cache, dn), ...styles.get(dn), alpha: 0.9, data: (lines.get(dn) || []).slice(state.from - o.first, state.to - o.first + 1)
    }));
  };
  let shown = [];
  const draw = hoveredIndex => {
    const phone = innerWidth < 600;
    drawLineChart(canvas, shown, {
      padTop: 12, padBottom: 30, padLeft: o.padLeft, padRight: 42, endLabels: true, fontSize: 12, lineWidth: 2,
      xLabels: Array.from({ length: state.to - state.from + 1 }, (_, i) => point(state.from + i)), xTicks: phone ? 6 : 12,
      hoveredIndex, ...o.chart(shown)
    });
  };
  const refresh = () => {
    shown = datasets();
    root.querySelectorAll('[data-on]').forEach(b => b.setAttribute('aria-pressed', state.picked.has(Number(b.dataset.on))));
    root.querySelector('[data-group]').value = state.group;
    draw();
  };

  const hover = e => {
    const box = canvas.getBoundingClientRect(), wide = box.width - o.padLeft - 42, n = state.to - state.from;
    const i = Math.round(((e.clientX - box.left - o.padLeft) / wide) * n);
    if (i < 0 || i > n) return leave();
    draw(i);
    const values = shown.filter(d => d.data[i] != null).sort((a, b) => a.data[i] - b.data[i]);
    showTip(values.length && `<strong>${state.from + i === 0 ? 'On the grid' : `Lap ${state.from + i}`}</strong>${values.map(d => `<span style="--team:${d.color}">${d.label}<b>${o.format(d.data[i])}</b></span>`).join('')}`, e);
  };
  const leave = () => { showTip(''); draw(); };
  canvas.addEventListener('pointermove', hover);
  canvas.addEventListener('pointerdown', hover);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', leave);

  const escape = e => { if (e.key === 'Escape') full(false); };
  const leavePage = () => full(false);
  const place = document.createComment('chart');
  // Full screen lives outside the page itself, so the site header can't cover it
  const full = on => {
    if (on === root.classList.contains('is-full')) return;
    if (on) { root.before(place); document.body.append(root); } else if (place.isConnected) place.replaceWith(root); else root.remove();
    window[on ? 'addEventListener' : 'removeEventListener']('hashchange', leavePage);
    document[on ? 'addEventListener' : 'removeEventListener']('keydown', escape);
    root.classList.toggle('is-full', on);
    document.documentElement.classList.toggle('rc-open', on);
    root.querySelector('[data-full]').innerHTML = on ? '<i class="ic ic-close" aria-hidden="true"></i> Close' : '<i class="ic ic-expand" aria-hidden="true"></i> Full screen';
    showTip('');
    draw();
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.dataset.on) {
      const dn = Number(b.dataset.on);
      state.picked.has(dn) ? state.picked.size > 1 && state.picked.delete(dn) : state.picked.add(dn);
      state.group = '';
      refresh();
    } else if (b && 'full' in b.dataset) full(!root.classList.contains('is-full'));
  });
  root.addEventListener('change', e => {
    const t = e.target;
    if ('group' in t.dataset) {
      state.group = t.value;
      const group = o.groups.find(([name]) => name === t.value);
      if (group) state.picked = new Set(group[1]);
    } else if ('slow' in t.dataset) state.slow = t.checked;
    else {
      if ('from' in t.dataset) state.from = Math.min(Number(t.value), last - 1);
      else state.to = Math.max(Number(t.value), o.first + 1);
      if (state.from >= state.to) 'from' in t.dataset ? state.to = Math.min(last, state.from + 1) : state.from = state.to - 1;
      root.querySelector('[data-from]').value = state.from;
      root.querySelector('[data-to]').value = state.to;
    }
    refresh();
  });
  refresh();
}

const groupsOf = (cache, drivers, extra = []) => {
  const mine = drivers.filter(dn => { const d = driverOf(cache, dn); return isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name); });
  return [['the top 3', drivers.slice(0, 3)], ['the top 10', drivers.slice(0, 10)], ...extra, ...(mine.length ? [['my favorites', mine]] : []), ['everyone', drivers]];
};

// ── Lap times ──

const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Laps driven at speed. Pit stops, safety cars and trouble take a lap well above the best one, unless it rained for part of the race. */
function normalLaps(laps) {
  const timed = laps.filter(l => l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1);
  const sorted = timed.map(l => l.lap_duration).sort((a, b) => a - b);
  const limit = Math.max((sorted[0] || 0) * 1.07, sorted[Math.floor(sorted.length * 0.85)] || 0);
  return { timed, normal: timed.filter(l => l.lap_duration <= limit) };
}

const isRaceName = name => name === 'Race' || name === 'Sprint';

/** Gridlines on round seconds, about six of them */
function secondTicks(low, high) {
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].find(s => (high - low) / s <= 7) || 200;
  const ticks = [];
  for (let t = Math.ceil(low / step) * step; t <= high; t += step) ticks.push(Math.round(t * 10) / 10);
  return ticks;
}

export function renderLapTimes(container, { cache, open }) {
  const { timed, normal } = normalLaps(cache.laps || []);
  if (!timed.length) {
    container.innerHTML = nothing('No lap times for this session');
    return;
  }
  const race = isRaceName(cache.currentSessionType);
  const drivers = everyone(cache);
  const fastest = timed.reduce((a, b) => (b.lap_duration < a.lap_duration ? b : a));
  const pace = drivers.map(dn => {
    const own = normal.filter(l => l.driver_number === dn).map(l => l.lap_duration);
    if (own.length < (race ? 5 : 3)) return null;
    const mean = own.reduce((a, b) => a + b, 0) / own.length;
    return { dn, laps: own.length, best: Math.min(...own), typical: median(own), spread: Math.sqrt(own.reduce((s, v) => s + (v - mean) ** 2, 0) / own.length) };
  }).filter(Boolean).sort((a, b) => a.typical - b.typical);
  // Someone who did only a few laps can look quickest by chance
  const enough = race ? Math.max(...pace.map(p => p.laps), 0) / 2 : 0;
  const [first, second] = pace.filter(p => p.laps >= enough);
  const steady = pace.filter(p => p.laps >= enough).sort((a, b) => a.spread - b.spread)[0];
  const last = Math.max(...cache.laps.map(l => l.lap_number || 0));
  const asLines = list => {
    const lines = new Map(drivers.map(dn => [dn, new Array(last).fill(null)]));
    for (const l of list) lines.get(l.driver_number)[l.lap_number - 1] = l.lap_duration;
    return lines;
  };

  container.innerHTML = `
    <p class="tl-headline"><strong>${nameOf(cache, fastest.driver_number)}</strong> set the fastest lap, ${formatLapTime(fastest.lap_duration)} on lap ${fastest.lap_number}.${
      race && first && second ? ` On a normal lap <strong>${nameOf(cache, first.dn)}</strong> was quickest, ${(second.typical - first.typical).toFixed(3)}s ahead of ${nameOf(cache, second.dn)}.` : ''}${
      race && steady ? ` The steadiest was <strong>${nameOf(cache, steady.dn)}</strong>.` : ''}</p>
    <div data-chart></div>
    ${race && pace.length ? `
      <h4 class="rp-title">Pace on a normal lap</h4>
      <table class="rt rt-pace">
        <thead><tr><th class="rt-pos">#</th><th>Driver</th><th class="num">Normal lap</th><th class="num">Behind</th><th class="num rt-wide">Best lap</th><th class="num rt-wide">Varied by</th><th class="num rt-wide">Laps counted</th></tr></thead>
        <tbody>${pace.map((p, i) => { const fav = favorite(driverOf(cache, p.dn)); return `
          <tr class="${fav.cls}" data-driver-number="${p.dn}" style="--team:${teamColorOf(cache, p.dn)}">
            <td class="rt-pos">${i + 1}</td><td class="rt-name"><span>${nameOf(cache, p.dn)}${fav.star}</span></td>
            <td class="num"><b>${formatLapTime(p.typical)}</b></td><td class="num">${i ? `+${(p.typical - pace[0].typical).toFixed(3)}` : ''}</td>
            <td class="num rt-wide">${formatLapTime(p.best)}</td><td class="num rt-wide">±${p.spread.toFixed(2)}s</td><td class="num rt-wide">${p.laps}</td>
          </tr>`; }).join('')}</tbody>
      </table>
      <p class="tl-note">The middle one of each driver's laps, without pit stops, safety cars and other slow laps.</p>` : ''}`;

  chartBlock(container.querySelector('[data-chart]'), cache, {
    key: 'laptimes', label: 'Lap times lap by lap', first: 1, slow: true, padLeft: 50,
    start: [...drivers.slice(0, 5), ...groupsOf(cache, drivers).find(g => g[0] === 'my favorites')?.[1] || []],
    groups: groupsOf(cache, drivers), format: formatLapTime,
    lines: state => asLines(state.slow ? cache.laps.filter(l => l.lap_duration > 0) : normal),
    chart: shown => {
      const values = shown.flatMap(d => d.data).filter(v => v != null);
      if (!values.length) return {};
      const low = Math.min(...values), high = Math.max(...values), room = (high - low) * 0.04 || 0.5;
      return { yMin: low - room, yMax: high + room, yTicks: secondTicks(low, high), yFormat: t => `${Math.floor(t / 60)}:${(t % 60).toFixed(high - low < 3 ? 1 : 0).padStart(high - low < 3 ? 4 : 2, '0')}` };
    }
  });
  bindDrivers(container, open);
}

// ── Positions ──

export function renderPositions(container, { cache, open, grid }) {
  if (!cache.laps?.length) {
    container.innerHTML = nothing('No positions for this session');
    return;
  }
  const drivers = everyone(cache);
  const places = placesByLap(cache.laps);
  const { changes, led } = leadStory(places);
  const lines = new Map([...places].map(([dn, own]) => [dn, [grid.get(dn) ?? null, ...own]]));
  const movers = (cache.order || []).filter(o => o.status === 'FINISHED' && grid.get(o.driver_number))
    .map(o => ({ dn: o.driver_number, from: grid.get(o.driver_number), to: o.position, places: grid.get(o.driver_number) - o.position }))
    .sort((a, b) => b.places - a.places);
  const up = movers[0]?.places > 0 ? movers[0] : null, down = movers.at(-1)?.places < 0 ? movers.at(-1) : null;
  const total = led.reduce((s, [, n]) => s + n, 0);
  const most = Math.max(...[...lines.values()].flat().filter(Boolean), 1);

  container.innerHTML = `
    <p class="tl-headline">${led.length ? `<strong>${nameOf(cache, led[0][0])}</strong> led ${led.length === 1 ? 'every lap' : `the most laps, ${led[0][1]} of ${total}`}. ${changes ? `The lead changed ${count(changes, 'time')}.` : 'The lead never changed.'}` : ''}${
      up ? ` <strong>${nameOf(cache, up.dn)}</strong> gained the most places, from ${ordinal(up.from)} to ${ordinal(up.to)}.` : ''}${
      down ? ` <strong>${nameOf(cache, down.dn)}</strong> lost the most, from ${ordinal(down.from)} to ${ordinal(down.to)}.` : ''}</p>
    <div data-chart></div>
    ${led.length > 1 ? `
      <h4 class="rp-title">Laps in the lead</h4>
      <div class="rc-led" aria-hidden="true">${led.map(([dn, n]) => `<i style="flex:${n};--team:${teamColorOf(cache, dn)}"></i>`).join('')}</div>
      <ul class="rc-leaders">${led.map(([dn, n]) => `<li style="--team:${teamColorOf(cache, dn)}">${nameOf(cache, dn)} <b>${n}</b></li>`).join('')}</ul>` : ''}
    ${movers.some(m => m.places) ? `
      <h4 class="rp-title">From grid to finish</h4>
      <div class="rc-movers">${movers.filter(m => m.places).map(m => `
        <button type="button" data-driver-number="${m.dn}" style="--team:${teamColorOf(cache, m.dn)}"><b>${nameOf(cache, m.dn)}</b><span>${ordinal(m.from)} to ${ordinal(m.to)}</span>${moved(m.places)}</button>`).join('')}</div>` : ''}
    <p class="tl-note">Places are counted at the finish line at the end of each lap, so the lead can change more often on track.</p>`;

  chartBlock(container.querySelector('[data-chart]'), cache, {
    key: 'positions', label: 'Place of each driver at the end of each lap', first: 0, padLeft: 30, start: drivers.slice(0, 10),
    groups: groupsOf(cache, drivers, [['the biggest movers', [...movers].sort((a, b) => Math.abs(b.places) - Math.abs(a.places)).slice(0, 6).map(m => m.dn)]]),
    lines: () => lines, format: v => `P${v}`,
    chart: () => ({ invertY: true, yMin: 0.5, yMax: most + 0.5, yTicks: [1, 5, 10, 15, 20, 25, 30].filter(n => n <= most), yFormat: String })
  });
  bindDrivers(container, open);
}
