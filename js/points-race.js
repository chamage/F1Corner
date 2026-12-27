// =============================================
// PITCORNER — Home, "Points race by race"
// Everyone is on the graph, a few in colour. It opens on how far each one was behind the leader, because in
// running totals the whole field climbs together and the fight at the top is hard to see.
// =============================================

import { drawRaceLines } from './race-lines.js';
import { count, esc, round2, surname } from './profile-modal.js';
import { choice, showTip } from './race-parts.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';
import { getTeamColor, textOn } from './utils.js';

const DASHES = [null, [9, 6], [3, 6]];
const state = { year: null, type: 'drivers', view: 'behind', picked: { drivers: null, teams: null }, top: '5' };
let now = null; // what is on screen: { standings, races, rows, leaders }

/** "Red Bull Racing" -> "Red Bull": the graph has little room beside it */
const shortTeam = name => name.replace(/ (F1 Team|Formula One Team|Racing)$/i, '');

/** Drivers or teams as lines. The first point is the start of the season, where everyone has nothing. */
function linesOf(standings) {
  const seen = new Map(), teams = state.type === 'teams';
  return (teams ? standings.constructors : standings.drivers).map((item, i) => {
    const color = getTeamColor(item.team_colour), n = seen.get(color) || 0;
    seen.set(color, n + 1);
    return {
      dn: teams ? item.team_name : item.name_acronym, color, dash: DASHES[Math.min(n, 2)], place: i + 1, points: item.points,
      code: teams ? shortTeam(item.team_name) : item.name_acronym, name: teams ? item.team_name : surname(item),
      mine: teams ? isFavoriteTeam(item.team_name) : isFavoriteDriver(item.name_acronym), total: [0, ...(item.pointsHistory || []).map(round2)]
    };
  });
}

/** Who led after each race. On equal points whoever led before stays there. */
function leadersOf(rows, races) {
  const list = [];
  for (let i = 1; i <= races; i++) {
    const most = Math.max(...rows.map(r => r.total[i] || 0)), before = list.at(-1);
    if (!most) continue;
    if (before && (before.row.total[i] || 0) === most) before.to = i;
    else list.push({ row: rows.find(r => r.total[i] === most), from: i, to: i });
  }
  return list;
}

/** In colour: what the visitor chose, otherwise the first few and their favorite */
function inColour() {
  const own = state.picked[state.type];
  if (own) return own;
  const first = state.top === 'all' ? now.rows : now.rows.slice(0, Number(state.top));
  return new Set([...first, ...now.rows.filter(r => r.mine)].map(r => r.dn));
}

const plain = v => String(round2(v));

/** Round gridlines, at most six */
function ticks(high) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250].find(s => high / s <= 6) || 500;
  return Array.from({ length: Math.floor(high / step) + 1 }, (_, i) => i * step);
}

function headline() {
  const { standings, rows, races, leaders } = now, [first, second] = rows;
  if (!first?.points) return '';
  const ahead = second ? round2(first.points - second.points) : 0, name = r => `<strong>${esc(r.name)}</strong>`;
  const top = !second ? '' : standings.isFinished
    ? `${name(first)} won the title${ahead ? ` by ${count(ahead, 'point')} from ${name(second)}` : `, level on points with ${name(second)}`}.`
    : ahead ? `${name(first)} leads ${name(second)} by ${count(ahead, 'point')}.` : `${name(first)} and ${name(second)} are level on points.`;
  // Some old seasons counted only the best results, so the summed points don't tell who led
  if (now.dropped || !leaders.length || races.length < 2) return top;
  const changes = leaders.length - 1, last = races[leaders.at(-1).from - 1];
  return `${top} ${!changes ? (standings.isFinished ? 'The lead never changed.' : 'The lead hasn\'t changed so far.') : `The lead changed ${changes === 1 ? 'once' : count(changes, 'time')}, ${changes === 1 ? '' : 'the last time '}at the ${esc(last)}.`}`;
}

function wire(card) {
  const find = s => card.querySelector(s), canvas = find('canvas');
  let spots = null, peek = null;

  const draw = (hover = null) => {
    if (!now?.rows.length) return;
    const { rows, races } = now, picked = inColour(), phone = innerWidth < 600, teams = state.type === 'teams', behind = state.view === 'behind';
    const best = Array.from({ length: races.length + 1 }, (_, i) => Math.max(...rows.map(r => r.total[i] || 0)));
    const lines = rows.map(r => ({ ...r, lit: picked.has(r.dn) || r.dn === peek, data: behind ? r.total.map((v, i) => best[i] - v) : r.total }));
    const values = lines.filter(l => picked.has(l.dn)).flatMap(l => l.data), high = Math.max(10, ...values) * 1.04;
    const every = [1, 2, 5, 10].find(n => races.length / n <= (phone ? 6 : 12)) || 10;
    const xTicks = [[0, 'Start']];
    for (let i = every; i < races.length; i += every) xTicks.push([i, String(i)]);
    xTicks.push([races.length, String(races.length)]);
    spots = drawRaceLines(canvas, {
      lines, bands: [], from: 0, to: races.length, xTicks, join: true, hover, low: Math.min(0, ...values), high, down: behind,
      yTicks: ticks(high).map(t => [t, behind ? (t ? `−${t}` : 'Leader') : String(t)]),
      padLeft: behind ? 52 : 40, padRight: teams ? (phone ? 92 : 110) : 46
    });
    canvas._redraw = () => draw(); // a turned phone has room for other labels
  };

  const tip = i => {
    if (!i) return '<strong>Start of the season</strong>';
    const { rows, races } = now, picked = inColour(), best = Math.max(...rows.map(r => r.total[i] || 0));
    const order = [...rows].sort((a, b) => (b.total[i] || 0) - (a.total[i] || 0) || a.place - b.place);
    const shown = order.filter(r => picked.has(r.dn) || r.dn === peek), long = shown.length > 12;
    return `<strong>${esc(races[i - 1])}<small>Race ${i} of ${now.standings.totalGPs || races.length}</small></strong>
      <table><thead><tr><th></th><th></th><th>Scored</th><th>Total</th><th>Behind</th></tr></thead><tbody>${shown.map(r => {
        const total = r.total[i] || 0, won = round2(total - (r.total[i - 1] || 0));
        return `<tr class="${r.dn === peek ? 'is-near' : ''}" style="--team:${r.color}"><td>${order.indexOf(r) + 1}</td><td>${esc(long ? r.code : r.name)}</td>
          <td>${won > 0 ? `+${plain(won)}` : won < 0 ? `−${plain(-won)}` : '0'}</td><td><b>${plain(total)}</b></td><td>${best - total ? plain(best - total) : ''}</td></tr>`;
      }).join('')}</tbody></table>`;
  };

  const refresh = () => {
    showTip('');
    const { standings, rows, races, leaders } = now, picked = inColour(), empty = !rows.length || !races.length;
    find('.pr-body').hidden = empty;
    find('.pr-headline').innerHTML = empty ? 'No points yet this season.' : headline();
    find('[data-type="teams"]').hidden = !standings.hasConstructorsTitle;
    card.querySelectorAll('[data-type]').forEach(b => b.setAttribute('aria-pressed', b.dataset.type === state.type));
    if (empty) return;
    card.querySelectorAll('[data-choose]').forEach(b => b.setAttribute('aria-pressed', b.dataset.choose === state.view));
    canvas.setAttribute('aria-label', state.view === 'behind' ? 'Points behind the leader after each race' : 'Total points after each race');
    find('.rc-note').textContent = `${state.view === 'behind' ? 'The leader is at the top. A line going up is catching the leader, a line going down is losing points.' : 'All points added up, race by race.'}${
      now.dropped ? ' Not every result counted for the title that year. The graph adds up all of them.' : ''}`;
    find('.rc-picks').classList.toggle('is-names', state.type === 'teams');
    find('.rc-picks').innerHTML = rows.map(r => `<button type="button" data-on="${esc(r.dn)}" class="${r.mine ? 'is-fav' : ''} ${r.dash ? 'is-dashed' : ''}" style="--team:${r.color}" title="${esc(r.name)}" aria-pressed="${picked.has(r.dn)}">${esc(r.code)}</button>`).join('');
    find('[data-top]').value = state.picked[state.type] ? '' : state.top;
    find('.pr-leaders').innerHTML = leaders.length < 2 ? '' : `
      <h3 class="rp-title">${now.dropped ? 'Who had scored the most' : 'Who led the championship'}</h3>
      <div class="pr-led">${leaders.map(l => {
        const rounds = l.to - l.from + 1, range = rounds === 1 ? `race ${l.from}` : `races ${l.from} to ${l.to}`, wide = rounds / races.length;
        return `<span class="${l.row.dash ? 'is-second' : ''}" style="flex:${rounds};--team:${l.row.color};color:${textOn(l.row.color)}" title="${esc(l.row.name)}, ${range}">${wide > (innerWidth < 600 ? 0.34 : 0.14) ? esc(l.row.name) : ''}</span>`;
      }).join('')}</div>
      <ol class="rc-leaders">${leaders.map(l => `<li style="--team:${l.row.color}">${esc(l.row.name)} <b>${l.from === l.to ? l.from : `${l.from}–${l.to}`}</b></li>`).join('')}</ol>`;
    draw();
  };

  const leave = () => { peek = null; showTip(''); draw(); };
  const hover = e => {
    const box = canvas.getBoundingClientRect(), i = spots?.pointAt(e.clientX - box.left);
    if (i == null) return leave();
    peek = spots.nearest(e.clientX - box.left, e.clientY - box.top);
    draw(i);
    showTip(tip(i), e);
  };
  canvas.addEventListener('pointermove', hover);
  canvas.addEventListener('pointerdown', hover);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('pointercancel', leave);

  const toggle = id => {
    const picked = new Set(inColour());
    picked.has(id) ? picked.size > 1 && picked.delete(id) : picked.add(id);
    state.picked[state.type] = picked;
    refresh();
  };
  // A name lights up its line while the mouse is on it
  for (const [event, on] of [['pointerover', true], ['pointerout', false]]) {
    find('.rc-picks').addEventListener(event, e => {
      const b = e.target.closest('[data-on]');
      if (!b || e.pointerType !== 'mouse') return;
      peek = on ? b.dataset.on : null;
      draw();
    });
  }
  card.addEventListener('click', e => {
    if (e.target === canvas) { if (e.pointerType === 'mouse' && peek) toggle(peek); return; }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.on) {
      toggle(b.dataset.on);
      // The names were drawn again: keep the keyboard where it was
      [...card.querySelectorAll('[data-on]')].find(x => x.dataset.on === b.dataset.on)?.focus({ preventScroll: true });
    } else if (b.dataset.choose) { state.view = b.dataset.choose; refresh(); }
    else if (b.dataset.type && b.dataset.type !== state.type) { state.type = b.dataset.type; peek = null; collect(); refresh(); }
  });
  find('[data-top]').addEventListener('change', e => {
    if (!e.target.value) return;
    state.top = e.target.value;
    state.picked[state.type] = null;
    refresh();
  });
  return refresh;
}

/** Work out the lines for drivers or teams */
function collect() {
  now.rows = linesOf(now.standings);
  // Some results didn't count for the title: best results only, or points taken away
  now.dropped = now.rows.some(r => (r.total.at(-1) || 0) > r.points + 0.01);
  now.leaders = leadersOf(now.rows, now.races.length);
}

/** @param meetings the season's Grands Prix, for their names */
export function renderPointsRace(card, standings, meetings) {
  if (!card) return;
  if (state.year !== standings.year) Object.assign(state, { year: standings.year, picked: { drivers: null, teams: null } });
  if (!standings.hasConstructorsTitle) state.type = 'drivers';
  const names = new Map((meetings || []).map(m => [String(m.meeting_key), m.meeting_name.replace(' Grand Prix', ' GP')]));
  now = { standings, races: standings.availableRounds.map(r => names.get(String(r.meeting_key)) || `${r.circuit_short_name} GP`) };
  collect();
  if (!card._refresh) {
    card.innerHTML = `
      <div class="pr-head">
        <h2><i class="ic ic-laps" aria-hidden="true"></i>Points race by race</h2>
        <div class="tk-switch rp-switch" role="group" aria-label="Drivers or teams">
          <button type="button" data-type="drivers">Drivers</button><button type="button" data-type="teams">Teams</button>
        </div>
      </div>
      <p class="tl-headline pr-headline"></p>
      <div class="rc pr-body">
        ${choice('What the graph shows', [['behind', 'Behind the leader'], ['total', 'Total points']], state.view)}
        <canvas role="img"></canvas>
        <p class="rc-note"></p>
        <div class="rc-picks" role="group" aria-label="Lines in colour"></div>
        <div class="rc-options"><label>In colour <select data-top><option value="" hidden>your choice</option><option value="3">the top 3</option><option value="5">the top 5</option><option value="10">the top 10</option><option value="all">everyone</option></select></label></div>
        <div class="pr-leaders"></div>
      </div>`;
    card._refresh = wire(card);
  }
  card._refresh();
}
