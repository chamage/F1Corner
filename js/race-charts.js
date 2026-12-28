// =============================================
// PITCORNER — Race page, Lap times and Positions tabs
// Both are one graph with everyone on it and a few drivers in colour: tap the names below it, or take a ready-made group.
// =============================================

import { drawRaceLines } from './race-lines.js';
import { slowedLaps } from './race-incidents.js';
import { formatLapTime, ordinal } from './utils.js';
import { count } from './profile-modal.js';
import { bindDrivers, choice, codeOf, driverOf, favorite, leadStory, lineTimes, moved, nameOf, nothing, placesByLap, showTip, teamColorOf } from './race-parts.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';

const DASHES = [null, [9, 6], [3, 6]];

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

/** Laps on which someone stopped for tyres. Everyone in the pit lane at once is a red flag, or a safety car leading them through it. */
function pitLaps(cache) {
  const red = slowedLaps(cache).filter(e => e.kind === 'red'), laps = new Map();
  const stops = cache.fullPits || cache.pits || [], onLap = (list, n) => new Set(list.filter(x => x.lap_number === n).map(x => x.driver_number)).size;
  const together = new Set([...new Set(stops.map(p => p.lap_number))].filter(n => onLap(stops, n) > onLap(cache.laps, n) * 0.75));
  for (const p of stops) {
    // Older seasons don't say when the race was stopped, but a stop of minutes gives it away
    if (!p.lap_number || p.lane_duration > 180 || together.has(p.lap_number) || red.some(r => p.lap_number >= r.lap && p.lap_number <= r.until)) continue;
    laps.set(p.driver_number, [...(laps.get(p.driver_number) || []), p.lap_number]);
  }
  return laps;
}

/**
 * The chart and everything that controls it.
 * @param o { key, start: drivers in colour at first, groups: [[name, drivers]], marks() -> promise once safety cars and pit stops are known,
 *   views: [{ id, name, label, note, first, last: points, pointName(i), slow: offers the slow laps, padLeft, padRight, names, join,
 *     lines(state) -> Map driver -> { data, dots, exact }, by point; format, scale(shown, state) -> { low, high, down, yTicks }, bands(state) }] }
 */
function chartBlock(container, cache, o) {
  const drivers = everyone(cache), styles = lineStyles(cache, drivers);
  const state = cache.ui[o.key] ||= { picked: new Set(o.start), group: '', view: o.views[0].id, range: {}, slow: false };
  // The session's order can come in after the first drawing, so the start is only kept once the visitor changes it
  if (!state.touched) state.picked = new Set(o.start);
  const viewNow = () => o.views.find(v => v.id === state.view) || o.views[0];
  const range = () => state.range[state.view] ||= { from: viewNow().first, to: viewNow().last };

  container.innerHTML = `
    <div class="rc">
      ${o.views.length > 1 ? choice('What the graph shows', o.views.map(v => [v.id, v.name]), state.view) : ''}
      <canvas role="img" tabindex="-1"></canvas>
      <p class="rc-note"></p>
      <div class="rc-picks" role="group" aria-label="Drivers in colour">${drivers.map(dn => {
        const s = styles.get(dn), fav = favorite(driverOf(cache, dn));
        return `<button type="button" data-on="${dn}" class="${fav.cls} ${s.dash ? 'is-dashed' : ''}" style="--team:${s.color}" title="${nameOf(cache, dn)}">${codeOf(cache, dn)}</button>`;
      }).join('')}</div>
      <div class="rc-options">
        <label>In colour <select data-group><option value="">chosen drivers</option>${o.groups.map(([name]) => `<option>${name}</option>`).join('')}</select></label>
        <label>From <select data-from></select></label>
        <label>to <select data-to></select></label>
        <label class="rc-check"><input type="checkbox" data-slow${state.slow ? ' checked' : ''}> Include slow laps</label>
        <button type="button" class="text-btn" data-full><i class="ic ic-expand" aria-hidden="true"></i> Full screen</button>
      </div>
    </div>`;
  const root = container.querySelector('.rc'), canvas = root.querySelector('canvas'), find = s => root.querySelector(s);

  let lines, bands, pits, spots = null, peek = null;
  const draw = (hover = null) => {
    const v = viewNow(), { from, to } = range(), phone = innerWidth < 600;
    const shown = drivers.filter(dn => lines.has(dn)).map(dn => ({
      dn, code: codeOf(cache, dn), ...styles.get(dn), lit: state.picked.has(dn) || peek === dn, pits: pits.get(dn), ...lines.get(dn)
    }));
    const every = [1, 2, 5, 10, 20].find(n => (to - from) / n <= (phone ? 6 : 12)) || 20;
    const xTicks = [[from, v.pointName(from, true)]];
    for (let i = Math.ceil((from + 1) / every) * every; i < to - every * 0.5; i += every) if (i > from + every * 0.4) xTicks.push([i, v.pointName(i, true)]);
    xTicks.push([to, v.pointName(to, true)]);
    spots = drawRaceLines(canvas, {
      lines: shown, bands, from, to, xTicks, names: v.names, join: v.join, dotted: v.dotted, hover,
      padLeft: v.padLeft, padRight: v.padRight, ...v.scale(shown.filter(l => state.picked.has(l.dn)).map(l => ({ ...l, data: l.data.slice(from, to + 1), dots: l.dots?.slice(from, to + 1) })), state)
    });
    canvas._redraw = () => draw(); // a turned phone has room for other labels
  };
  const refresh = () => {
    showTip('');
    const v = viewNow(), r = range();
    lines = v.lines(state);
    bands = v.bands(state);
    pits = v.pits === false ? new Map() : pitLaps(cache);
    root.dataset.view = v.id;
    canvas.setAttribute('aria-label', v.label);
    find('.rc-note').textContent = `${typeof v.note === 'function' ? v.note(state) : v.note}${[...pits.values()].length ? ' A ring is a pit stop.' : ''}`;
    root.querySelectorAll('[data-on]').forEach(b => b.setAttribute('aria-pressed', state.picked.has(Number(b.dataset.on))));
    root.querySelectorAll('[data-choose]').forEach(b => b.setAttribute('aria-pressed', b.dataset.choose === v.id));
    find('[data-group]').value = state.group;
    find('.rc-check').hidden = !v.slow;
    for (const end of ['from', 'to']) {
      find(`[data-${end}]`).innerHTML = Array.from({ length: v.last - v.first + 1 }, (_, i) => i + v.first)
        .map(n => `<option value="${n}"${n === r[end] ? ' selected' : ''}>${v.pointName(n)}</option>`).join('');
    }
    draw();
  };

  const hover = e => {
    const box = canvas.getBoundingClientRect(), v = viewNow(), i = spots?.pointAt(e.clientX - box.left);
    if (i == null) return leave();
    peek = spots.nearest(e.clientX - box.left, e.clientY - box.top);
    draw(i);
    const value = dn => { const l = lines.get(dn); return (l.exact || l.data)[i]; };
    const listed = drivers.filter(dn => (state.picked.has(dn) || dn === peek) && lines.has(dn) && value(dn) != null).sort((a, b) => value(a) - value(b));
    const slowed = bands.filter(b => i >= b.from && i <= b.to).map(b => b.label)[0];
    showTip(listed.length && `<strong>${v.pointName(i).replace(/^./, c => c.toUpperCase())}${slowed ? `, ${slowed.toLowerCase()}` : ''}</strong>${listed.map(dn =>
      `<span class="${dn === peek ? 'is-near' : ''}" style="--team:${styles.get(dn).color}">${listed.length > 12 ? codeOf(cache, dn) : nameOf(cache, dn)}<b>${v.format(value(dn))}</b></span>`).join('')}`, e);
  };
  const leave = () => { peek = null; showTip(''); draw(); };
  canvas.addEventListener('pointermove', hover);
  canvas.addEventListener('pointerdown', hover);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', leave);

  const toggle = dn => {
    state.picked.has(dn) ? state.picked.size > 1 && state.picked.delete(dn) : state.picked.add(dn);
    state.group = '';
    state.touched = true;
    refresh();
  };
  // A name lights up its line while the mouse is on it
  for (const [event, on] of [['pointerover', true], ['pointerout', false]]) {
    find('.rc-picks').addEventListener(event, e => {
      const b = e.target.closest('[data-on]');
      if (!b || e.pointerType !== 'mouse') return;
      peek = on ? Number(b.dataset.on) : null;
      draw();
    });
  }

  const escape = e => { if (e.key === 'Escape') full(false); };
  const leavePage = () => full(false);
  const place = document.createComment('chart');
  // Full screen lives outside the page itself, so the site header can't cover it
  const full = on => {
    if (on === root.classList.contains('is-full')) return;
    if (on) { root.before(place); document.body.append(root); } else if (place.isConnected) place.replaceWith(root); else root.remove();
    window[on ? 'addEventListener' : 'removeEventListener']('pitcorner:page', leavePage);
    document[on ? 'addEventListener' : 'removeEventListener']('keydown', escape);
    root.classList.toggle('is-full', on);
    document.documentElement.classList.toggle('rc-open', on);
    find('[data-full]').innerHTML = on ? '<i class="ic ic-close" aria-hidden="true"></i> Close' : '<i class="ic ic-expand" aria-hidden="true"></i> Full screen';
    showTip('');
    draw();
  };
  root.addEventListener('click', e => {
    if (e.target === canvas) { if (e.pointerType === 'mouse' && peek) toggle(peek); return; }
    const b = e.target.closest('button');
    if (b?.dataset.on) toggle(Number(b.dataset.on));
    else if (b?.dataset.choose) { state.view = b.dataset.choose; refresh(); }
    else if (b && 'full' in b.dataset) full(!root.classList.contains('is-full'));
  });
  root.addEventListener('change', e => {
    const t = e.target, v = viewNow(), r = range();
    if ('group' in t.dataset) {
      state.group = t.value;
      state.touched = true;
      const group = o.groups.find(([name]) => name === t.value);
      if (group) state.picked = new Set(group[1]);
    } else if ('slow' in t.dataset) state.slow = t.checked;
    else if ('from' in t.dataset) {
      r.from = Math.min(Number(t.value), v.last - 1);
      r.to = Math.max(r.to, r.from + 1);
    } else {
      r.to = Math.max(Number(t.value), v.first + 1);
      r.from = Math.min(r.from, r.to - 1);
    }
    refresh();
  });
  refresh();
  o.marks?.().then(() => { if (root.isConnected) refresh(); });
}

const groupsOf = (cache, drivers, extra = []) => {
  const mine = drivers.filter(dn => { const d = driverOf(cache, dn); return isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name); });
  return [['the top 3', drivers.slice(0, 3)], ['the top 10', drivers.slice(0, 10)], ...extra, ...(mine.length ? [['my favorites', mine]] : []), ['everyone', drivers]];
};

// ── Lap times ──

const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Laps driven at speed. Pit stops, safety cars and trouble take a lap well above the best one, unless it rained for part of the race. */
function normalLaps(laps, race) {
  const timed = laps.filter(l => l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1);
  const sorted = timed.map(l => l.lap_duration).sort((a, b) => a - b);
  // Outside a race most laps are slow on purpose, on the way in or out
  const limit = Math.max((sorted[0] || 0) * 1.07, race && sorted[Math.floor(sorted.length * 0.85)] || 0);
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

/** The start of the list, plus the visitor's own driver */
const inColour = (cache, drivers, chosen) => [...new Set([...chosen.filter(Boolean), ...drivers.filter(dn => isFavoriteDriver(driverOf(cache, dn).name_acronym))])];

/** Evens out single laps: the average of up to five laps in a row */
const smooth = values => values.map((v, i) => {
  if (v == null) return null;
  let a = i, b = i;
  while (a > i - 2 && values[a - 1] != null) a--;
  while (b < i + 2 && values[b + 1] != null) b++;
  const near = values.slice(a, b + 1);
  return near.reduce((x, y) => x + y, 0) / near.length;
});

const share = (sorted, part) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))];

/** Seconds behind whoever led at the end of each lap: Map driver -> [null, lap 1, lap 2, ...] */
function gapsByLap(laps, official = []) {
  const times = lineTimes(laps, official), last = [...times.values()][0]?.length || 0;
  const best = Array.from({ length: last }, (_, i) => Math.min(...[...times.values()].map(own => own[i] ?? Infinity)));
  return new Map([...times].map(([dn, own]) => [dn, [null, ...own.map((t, i) => (t == null ? null : (t - best[i]) / 1000))]]));
}

export function renderLapTimes(container, { cache, open, marks }) {
  const race = isRaceName(cache.currentSessionType);
  const { timed, normal } = normalLaps(cache.laps || [], race);
  if (!timed.length) {
    container.innerHTML = nothing('No lap times for this session');
    return;
  }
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
  const gaps = race ? gapsByLap(cache.laps, cache.intervals) : new Map();
  const last = Math.max(...cache.laps.filter(l => l.lap_duration > 0).map(l => l.lap_number || 0), ([...gaps.values()][0]?.length || 0) - 1);
  const asLines = (list, even) => {
    const lines = new Map(drivers.map(dn => [dn, new Array(last + 1).fill(null)]));
    for (const l of list) lines.get(l.driver_number)[l.lap_number] = l.lap_duration;
    return new Map([...lines].map(([dn, exact]) => [dn, { data: even ? smooth(exact) : exact, dots: exact, exact }]));
  };
  const slowed = race ? slowedLaps : () => [];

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

  const lapName = (i, short) => (short && i > 1 ? String(i) : short ? 'Lap 1' : `lap ${i}`);
  // Stretches where hardly anyone drove at speed would look like missing data, so they get a name
  const emptyLaps = () => {
    const covered = slowed(cache), at = n => [normal, timed].map(list => list.filter(l => l.lap_number === n).length);
    const bands = covered.map(e => ({ kind: e.kind, label: e.label, from: e.lap - 0.5, to: e.until + 0.5 }));
    for (let n = 2; race && n <= last; n++) {
      const [quick, all] = at(n);
      if (all && quick > all * 0.3 || covered.some(e => n >= e.lap && n <= e.until)) continue;
      const before = bands.at(-1);
      if (before?.kind === 'slow' && before.to === n - 0.5) before.to = n + 0.5;
      else bands.push({ kind: 'slow', label: 'Slow laps', from: n - 0.5, to: n + 0.5 });
    }
    return bands;
  };
  const times = {
    id: 'times', name: 'Lap times', label: 'Lap times lap by lap', first: 1, last, pointName: lapName, slow: true, pits: race ? undefined : false,
    note: state => race ? `Lower is faster.${state.slow ? '' : ' A line is the average of about five laps, the dots are single laps.'}` : 'Lower is faster. Every dot is a lap, a line joins laps driven one after the other.',
    padLeft: 52, padRight: 46, dotted: !race, format: formatLapTime,
    lines: state => asLines(state.slow ? cache.laps.filter(l => l.lap_duration > 0) : normal, race && !state.slow),
    bands: emptyLaps,
    scale: shown => {
      const values = shown.flatMap(l => l.dots).filter(v => v != null).sort((a, b) => a - b);
      if (!values.length) return { low: 60, high: 61, yTicks: [] };
      const low = values[0], high = Math.max(share(values, 0.985), low + 0.5), room = (high - low) * 0.05, ticks = secondTicks(low, high), digits = ticks.some(t => t % 1) ? 1 : 0;
      return { low: low - room, high: high + room, yTicks: ticks.map(t => [t, `${Math.floor(t / 60)}:${(t % 60).toFixed(digits).padStart(digits ? 4 : 2, '0')}`]) };
    }
  };
  const behind = {
    id: 'gaps', name: 'Gap to the leader', label: 'Seconds behind the leader at the end of each lap', first: 1, last, pointName: lapName,
    note: 'The leader is at the top. A line going up is catching the leader, a line going down is losing time.',
    padLeft: 52, padRight: 46, join: true, format: v => (v < 0.0005 ? 'Leader' : `+${v.toFixed(v < 100 ? 1 : 0)}s`),
    lines: () => new Map([...gaps].map(([dn, data]) => [dn, { data }])),
    bands: () => slowed(cache).map(e => ({ kind: e.kind, label: e.label, from: e.lap - 1, to: e.until })),
    scale: shown => {
      const values = shown.flatMap(l => l.data).filter(v => v != null).sort((a, b) => a - b);
      const high = Math.max(5, (share(values, 0.98) || 0) * 1.08);
      return { low: 0, high, down: true, yTicks: secondTicks(0, high).map(t => [t, t ? `+${t}s` : 'Leader']) };
    }
  };
  // One lap or none on the clock says nothing about gaps
  const useful = [...gaps.values()].filter(g => g.filter(v => v != null).length > 2).length > 2;

  chartBlock(container.querySelector('[data-chart]'), cache, {
    key: 'laptimes', start: inColour(cache, drivers, drivers.slice(0, 3)), groups: groupsOf(cache, drivers), marks: race ? marks : null,
    views: useful ? [behind, times] : [times]
  });
  bindDrivers(container, open);
}

// ── Positions ──

export function renderPositions(container, { cache, open, grid, marks }) {
  if (!cache.laps?.length) {
    container.innerHTML = nothing('No positions for this session');
    return;
  }
  const drivers = everyone(cache);
  const places = placesByLap(cache.laps, cache.intervals || []);
  const { changes, led } = leadStory(places);
  // From the grid, over every lap, to the official result. Lapped cars finish early and keep their place until the end.
  const finish = new Map((cache.order || []).filter(o => o.status === 'FINISHED' && o.position).map(o => [o.driver_number, o.position]));
  const laps = [...places.values()][0].length;
  const lines = new Map([...places].map(([dn, own]) => {
    const data = [grid.get(dn) || null, ...own, finish.get(dn) ?? null];
    if (finish.has(dn)) for (let i = laps, k = own.findLastIndex(Boolean) + 1; k > 0 && i > k; i--) data[i] ??= own[k - 1];
    return [dn, { data }];
  }));
  const movers = (cache.order || []).filter(o => o.status === 'FINISHED' && grid.get(o.driver_number))
    .map(o => ({ dn: o.driver_number, from: grid.get(o.driver_number), to: o.position, places: grid.get(o.driver_number) - o.position }))
    .sort((a, b) => b.places - a.places);
  const up = movers[0]?.places > 0 ? movers[0] : null, down = movers.at(-1)?.places < 0 ? movers.at(-1) : null;
  const total = led.reduce((s, [, n]) => s + n, 0);
  const most = Math.max(...[...lines.values()].flatMap(l => l.data).filter(Boolean), 2);

  container.innerHTML = `
    <p class="tl-headline">${led.length ? `<strong>${nameOf(cache, led[0][0])}</strong> led ${led.length === 1 ? 'every lap' : `the most laps, ${led[0][1]} of ${total}`}. ${changes ? `The lead changed ${changes === 1 ? 'once' : count(changes, 'time')}.` : 'The lead never changed.'}` : ''}${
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
    key: 'positions', start: inColour(cache, drivers, up && up.dn !== drivers[0] ? [drivers[0], up.dn, down?.dn] : [...drivers.slice(0, 2), down?.dn]), marks,
    groups: groupsOf(cache, drivers, [['the biggest movers', [...movers].sort((a, b) => Math.abs(b.places) - Math.abs(a.places)).slice(0, 6).map(m => m.dn)]]),
    views: [{
      id: 'places', label: 'Place of each driver from the grid to the finish', first: 0, last: laps + 1, names: true, padLeft: 58, padRight: 58,
      pointName: (i, short) => (i === 0 ? (short ? 'Grid' : 'the grid') : i > laps ? (short ? 'Finish' : 'the finish') : short ? String(i) : `lap ${i}`),
      note: 'Grid on the left, result on the right.', format: v => `P${v}`, lines: () => lines,
      bands: () => slowedLaps(cache).map(e => ({ kind: e.kind, label: e.label, from: e.lap - 1, to: e.until })),
      scale: () => ({ low: 1, high: most, down: true, yTicks: [] })
    }]
  });
  bindDrivers(container, open);
}
