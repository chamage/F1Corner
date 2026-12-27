// =============================================
// PITCORNER — Race page, Results and Quali gaps tabs
// One table for every kind of session. On a phone it keeps place, name, time and points.
// =============================================

import { getHistoricalDetail } from './api.js';
import { photoAt } from './driver-photos.js';
import { formatLapTime, getPointsForPosition } from './utils.js';
import { count, esc } from './profile-modal.js';
import { bindDrivers, choice, driverOf, facts, favorite, leadStory, moved, nameOf, nothing, placesByLap, teamColorOf } from './race-parts.js';

const PURPLE = '<span class="best-dot" role="img" aria-label="Fastest" title="Fastest"></span>';
const head = cols => `<thead><tr>${cols.filter(Boolean).map(([label, cls = '']) => `<th scope="col" class="${cls}">${label}</th>`).join('')}</tr></thead>`;

/** Place, photo, name and team: the start of every row */
function rowStart(cache, dn, place) {
  const d = driverOf(cache, dn), fav = favorite(d);
  return {
    open: `<tr class="${fav.cls}" data-driver-number="${dn}" style="--team:${teamColorOf(cache, dn)}">`,
    cells: `
      <td class="rt-pos">${place}</td>
      <td class="rt-name"><img src="${photoAt(d.headshot_url, 38)}" alt="" loading="lazy" data-img-error="hide"><span>${esc(d.full_name || d.name_acronym).replace(/^.*?\s(?=\p{Lu}[\p{Lu}'’-])/u, '<span class="rt-first">$&</span>')}${fav.star}</span></td>
      <td class="rt-wide rt-team">${esc(d.team_name)}</td>`
  };
}

// ── Race and sprint ──

/** Laps each driver completed. The official count wins; otherwise nobody can have done fewer laps than someone placed behind them. */
function lapsDone(cache) {
  const official = new Map((cache.intervals || []).filter(r => typeof r.laps === 'number').map(r => [r.driver_number, r.laps]));
  if (official.size) return official;
  const done = new Map();
  if (!cache.laps?.length) return done;
  for (const l of cache.laps) done.set(l.driver_number, Math.max(done.get(l.driver_number) || 0, l.lap_number || 0));
  const classified = cache.order.filter(o => o.status !== 'DNS' && o.status !== 'DSQ');
  for (let i = classified.length - 2; i >= 0; i--) {
    const own = classified[i].driver_number;
    done.set(own, Math.max(done.get(own) || 0, done.get(classified[i + 1].driver_number) || 0));
  }
  return done;
}

export function renderRaceResults(container, { cache, open, grid, showStandings }) {
  const { order, laps, overtakes, pits, currentSessionType, meetingInfo } = cache;
  const old = getHistoricalDetail(cache.sessionKey);
  const sprint = currentSessionType === 'Sprint';
  const done = lapsDone(cache), total = Math.max(0, ...done.values());
  const gaps = new Map((cache.intervals || []).filter(r => typeof r.gap_to_leader === 'number').map(r => [r.driver_number, r.gap_to_leader]));

  const best = new Map();
  let fastest = null;
  for (const l of laps || []) {
    if (!(l.lap_duration > 0) || l.is_pit_out_lap || l.lap_number <= 2) continue;
    if (!best.has(l.driver_number) || l.lap_duration < best.get(l.driver_number)) best.set(l.driver_number, l.lap_duration);
    if (!fastest || l.lap_duration < fastest.lap_duration) fastest = l;
  }
  const started = order.filter(o => o.status !== 'DNS').length, finished = order.filter(o => o.status === 'FINISHED').length;
  const climber = order.filter(o => o.status === 'FINISHED' && grid.get(o.driver_number) > o.position)
    .sort((a, b) => (grid.get(b.driver_number) - b.position) - (grid.get(a.driver_number) - a.position))[0];
  // An empty list means nobody recorded it, not that it didn't happen. Only a sprint can go without a stop.
  const lead = laps?.length && (!old || cache.fullLaps) ? leadStory(placesByLap(laps, cache.intervals || [])).changes : null;
  const stops = pits?.length || (sprint && !old && pits ? 0 : null);

  const time = o => {
    if (o.status === 'DNS' || o.status === 'DSQ') return `<span class="rt-out">${o.status}</span>`;
    if (o.status === 'DNF') return '<span class="rt-out">Retired</span>';
    if (o.position === 1) return '<b>Winner</b>';
    const down = total - (done.get(o.driver_number) ?? total);
    if (down > 0) return `+${count(down, 'lap')}`;
    return gaps.has(o.driver_number) ? `+${gaps.get(o.driver_number).toFixed(3)}s` : cache.resultsLoaded ? (old ? 'Same lap' : '') : '…';
  };
  // One extra point for the fastest lap, in Grands Prix from 2019 to 2024
  const bonus = !sprint && meetingInfo.year >= 2019 && meetingInfo.year < 2025;
  const points = o => {
    if (o.points !== undefined) return o.points;
    if (o.status === 'DSQ' || o.status === 'DNS') return 0;
    return getPointsForPosition(o.position, sprint) + (bonus && fastest?.driver_number === o.driver_number && o.position <= 10 && o.status === 'FINISHED' ? 1 : 0);
  };

  container.innerHTML = `
    <div class="rr">
      ${facts([
        ['Laps', total || '…', `${finished} of ${started} finished`],
        ['Fastest lap', fastest ? formatLapTime(fastest.lap_duration) : laps ? null : '…', fastest ? `${nameOf(cache, fastest.driver_number)}${old && !cache.fullLaps ? '' : `, lap ${fastest.lap_number}`}` : ''],
        climber && ['Most places gained', `+${grid.get(climber.driver_number) - climber.position}`, nameOf(cache, climber.driver_number)],
        lead !== null && ['Lead changes', String(lead), overtakes?.length ? count(overtakes.length, 'overtake') : ''],
        stops !== null && ['Pit stops', String(stops)]
      ])}
      <table class="rt">
        ${head([['Pos', 'rt-pos'], ['Driver'], ['Team', 'rt-wide'], grid.size && ['Grid', 'num rt-grid'], ['Laps', 'num rt-wide'], ['Best lap', 'num rt-wide'], ['Time', 'num'], ['Pts', 'num']])}
        <tbody>${order.map(o => {
          const dn = o.driver_number, row = rowStart(cache, dn, o.status === 'DNS' || o.status === 'DSQ' ? '–' : o.position);
          const from = grid.get(dn), pts = points(o), quickest = fastest?.driver_number === dn;
          return `${row.open}${row.cells}
            ${grid.size ? `<td class="num rt-grid">${from && o.status !== 'DNS' ? `<span class="rt-from">${from}</span>${o.status === 'FINISHED' ? moved(from - o.position) : ''}` : ''}</td>` : ''}
            <td class="num rt-wide">${done.get(dn) ?? (laps ? '' : '…')}</td>
            <td class="num rt-wide${quickest ? ' is-best' : ''}">${best.has(dn) ? formatLapTime(best.get(dn)) : ''}${quickest ? ` ${PURPLE}` : ''}</td>
            <td class="num">${time(o)}</td>
            <td class="num rt-pts">${pts || ''}</td></tr>`;
        }).join('')}</tbody>
      </table>
      ${showStandings ? '<p class="rr-more"><button type="button" class="text-btn" data-standings>Standings after this race</button></p>' : ''}
    </div>`;
  container.querySelector('[data-standings]')?.addEventListener('click', showStandings);
  bindDrivers(container, open);
}

// ── Qualifying and practice ──

const timeOf = (e, n) => (e[`q${n}`] > 0 ? e[`q${n}`] : null);

/** Quickest time of each part, and what the parts are called this weekend */
function partsOf(cache) {
  const { order, currentSessionType, meetingInfo } = cache;
  const knockout = Number(meetingInfo.year) >= 2006 && order.some(e => timeOf(e, 2)); // before that everyone simply set a time
  const prefix = currentSessionType === 'Qualifying' ? 'Q' : 'SQ';
  const best = n => Math.min(...order.map(e => timeOf(e, n)).filter(Boolean), Infinity);
  return { knockout, name: n => `${prefix}${n}`, best: [null, best(1), best(2), best(3)] };
}

export function renderSessionResults(container, { cache, open, quali, cutoffs, stageOf }) {
  const { order, laps } = cache;
  const bestLap = new Map(), lapCount = new Map();
  for (const l of laps || []) {
    lapCount.set(l.driver_number, (lapCount.get(l.driver_number) || 0) + 1);
    if (l.lap_duration > 0 && !(bestLap.get(l.driver_number) <= l.lap_duration)) bestLap.set(l.driver_number, l.lap_duration);
  }
  const parts = quali ? partsOf(cache) : { knockout: false };
  const ownBest = e => e.bestLap || bestLap.get(e.driver_number) || null;
  const lapsOf = e => e.lapCount || lapCount.get(e.driver_number) || 0;
  const first = order[0], quickest = Math.min(...order.map(ownBest).filter(Boolean), Infinity);
  const busy = [...order].sort((a, b) => lapsOf(b) - lapsOf(a))[0];
  const second = order[1] && ownBest(first) && ownBest(order[1]) ? ownBest(order[1]) - ownBest(first) : null;

  const row = (e, i) => {
    const place = typeof e.position === 'number' ? e.position : i + 1, stage = parts.knockout ? stageOf(e, place) : null;
    const n = stage ? (stage.reachedQ3 ? 3 : stage.reachedQ2 ? 2 : 1) : 0;
    const time = stage ? timeOf(e, n) : ownBest(e);
    const against = stage ? parts.best[n] : quickest;
    const start = rowStart(cache, e.driver_number, e.status === 'DNS' ? '–' : place);
    const part = k => {
      const t = timeOf(e, k), purple = t && t === parts.best[k];
      return `<td class="num rt-wide${purple ? ' is-best' : ''}">${t ? formatLapTime(t) : k <= n && e.status !== 'DNS' ? 'No time' : ''}${purple ? ` ${PURPLE}` : ''}</td>`;
    };
    return `${start.open}${start.cells}
      ${stage ? [1, 2, 3].map(part).join('') : ''}
      <td class="num${stage ? ' rt-phone' : ''}${!stage && time === quickest ? ' is-best' : ''}">${time ? formatLapTime(time) : 'No time'}</td>
      <td class="num">${time && against < Infinity ? (time === against ? (n === 3 ? '<b>Pole</b>' : '') : `+${(time - against).toFixed(3)}`) : ''}</td>
      <td class="num rt-wide">${lapsOf(e) || ''}</td></tr>`;
  };
  const divider = i => {
    if (!parts.knockout) return '';
    const out = i === cutoffs.q3Cutoff ? 2 : i === cutoffs.q2Cutoff ? 1 : 0;
    return out ? `<tr class="rt-split"><td colspan="9">Out in ${parts.name(out)}</td></tr>` : '';
  };

  container.innerHTML = `
    <div class="rr">
      ${facts([
        ownBest(first) && [quali ? 'Pole' : 'Fastest', formatLapTime(ownBest(first)), nameOf(cache, first.driver_number)],
        second !== null && second >= 0 && ['Ahead of second', `${second.toFixed(3)}s`, nameOf(cache, order[1].driver_number)],
        lapsOf(busy) && ['Most laps', String(lapsOf(busy)), nameOf(cache, busy.driver_number)]
      ])}
      <table class="rt">
        ${head([['Pos', 'rt-pos'], ['Driver'], ['Team', 'rt-wide'], ...(parts.knockout ? [1, 2, 3].map(n => [parts.name(n), 'num rt-wide']) : []), ['Time', `num${parts.knockout ? ' rt-phone' : ''}`], ['Gap', 'num'], ['Laps', 'num rt-wide']])}
        <tbody>${order.map((e, i) => divider(i) + row(e, i)).join('')}</tbody>
      </table>
      ${parts.knockout ? '<p class="tl-note">Gaps are to the fastest time in the part each driver went out in.</p>' : ''}
    </div>`;
  bindDrivers(container, open);
}

// ── Quali gaps ──

export function renderGaps(container, { cache, open, cutoffs, stageOf }) {
  const order = cache.order || [];
  const parts = order.length ? partsOf(cache) : null;
  const finalTime = e => timeOf(e, 3) || timeOf(e, 2) || timeOf(e, 1) || e.bestLap || null;
  if (!order.some(finalTime)) {
    container.innerHTML = nothing('No lap times to compare for this session');
    return;
  }
  const state = cache.ui.gaps ||= { view: 'all' };
  const views = [['all', 'Result'], ...(parts.knockout ? [['3', parts.name(3)], ['2', parts.name(2)], ['1', parts.name(1)]] : []), ['team', 'Teammates']];
  const inPart = n => order.filter(e => timeOf(e, n)).sort((a, b) => timeOf(a, n) - timeOf(b, n));

  const line = (e, place, time, against, widest, note = '') => {
    const gap = time ? time - against : null;
    return `
      <li data-driver-number="${e.driver_number}" class="${favorite(driverOf(cache, e.driver_number)).cls}" style="--team:${teamColorOf(cache, e.driver_number)}">
        <span>${place}</span><b>${nameOf(cache, e.driver_number)}</b>
        <span class="gp-bar">${gap !== null ? `<i style="width:${Math.min(1, gap / widest) * 100}%"></i>` : ''}</span>
        <strong>${gap === null ? note : gap <= 0 ? formatLapTime(time) : `+${gap.toFixed(3)}`}</strong><small>${gap > 0 ? formatLapTime(time) : ''}</small>
      </li>`;
  };
  // One very slow lap would squeeze every other bar
  const scale = gaps => { const s = gaps.filter(g => g > 0).sort((a, b) => a - b); return Math.max(0.3, (s[Math.floor(s.length * 0.9)] || 0) * 1.05); };
  const split = text => `<li class="gp-split">${text}</li>`;

  let body = '';
  if (state.view === 'team') {
    const teams = new Map();
    for (const e of order) {
      const team = driverOf(cache, e.driver_number).team_name;
      if (team) teams.set(team, [...(teams.get(team) || []), e]);
    }
    const pairs = [...teams].filter(([, m]) => m.length > 1).map(([team, [a, b]]) => {
      const n = [3, 2, 1].find(k => timeOf(a, k) && timeOf(b, k));
      const [ta, tb] = n ? [timeOf(a, n), timeOf(b, n)] : [a.bestLap, b.bestLap];
      if (!ta || !tb) return { team, a, b, gap: null };
      return ta <= tb ? { team, a, b, n, gap: tb - ta } : { team, a: b, b: a, n, gap: ta - tb };
    }).sort((x, y) => (x.gap ?? 99) - (y.gap ?? 99));
    const widest = scale(pairs.map(p => p.gap || 0));
    body = pairs.map(p => `
      <li class="gp-team" style="--team:${teamColorOf(cache, p.a.driver_number)}">
        <b>${nameOf(cache, p.a.driver_number)}</b>
        <span class="gp-bar">${p.gap === null ? '' : `<i style="width:${Math.min(1, p.gap / widest) * 100}%"></i>`}</span>
        <strong>${p.gap === null ? 'No time' : `${p.gap.toFixed(3)}s`}</strong>
        <small>${p.gap === null ? `to compare with ${nameOf(cache, p.b.driver_number)}` : `faster than ${nameOf(cache, p.b.driver_number)}${p.n && parts.knockout ? ` in ${parts.name(p.n)}` : ''}`}</small>
      </li>`).join('');
  } else if (state.view === 'all') {
    const pole = finalTime(order[0]), widest = scale(order.map(e => (finalTime(e) || pole) - pole));
    body = order.map((e, i) => {
      const place = typeof e.position === 'number' ? e.position : i + 1, stage = parts.knockout ? stageOf(e, place) : null;
      const n = stage ? (stage.reachedQ3 ? 3 : stage.reachedQ2 ? 2 : 1) : 0, time = stage ? timeOf(e, n) : finalTime(e);
      const cut = !parts.knockout ? '' : i === cutoffs.q3Cutoff ? split(`Out in ${parts.name(2)}`) : i === cutoffs.q2Cutoff ? split(`Out in ${parts.name(1)}`) : '';
      return cut + line(e, place, time, pole, widest, n > 1 ? `No time in ${parts.name(n)}` : 'No time');
    }).join('');
  } else {
    const n = Number(state.view), list = inPart(n), against = timeOf(list[0] || {}, n), widest = scale(list.map(e => timeOf(e, n) - against));
    const through = n === 1 ? cutoffs.q2Cutoff : n === 2 ? cutoffs.q3Cutoff : Infinity;
    body = list.map((e, i) => (i === through ? split('Out from here') : '') + line(e, i + 1, timeOf(e, n), against, widest)).join('');
  }

  // Who just made it into the next part, and who just missed it
  const cut = (n, through) => {
    const list = inPart(n);
    if (!parts.knockout || list.length <= through) return '';
    const [last, missed] = [list[through - 1], list[through]];
    return ` <strong>${nameOf(cache, last.driver_number)}</strong> got into ${parts.name(n + 1)} by ${(timeOf(missed, n) - timeOf(last, n)).toFixed(3)}s, ahead of ${nameOf(cache, missed.driver_number)}.`;
  };
  const [p1, p2] = order, lead = p2 && finalTime(p1) && finalTime(p2) ? finalTime(p2) - finalTime(p1) : null;

  container.innerHTML = `
    <p class="tl-headline"><strong>${nameOf(cache, p1.driver_number)}</strong> took pole${lead >= 0 && lead !== null ? ` by ${lead.toFixed(3)}s from ${nameOf(cache, p2.driver_number)}` : ''}.${cut(2, cutoffs.q3Cutoff)}${cut(1, cutoffs.q2Cutoff)}</p>
    ${choice('What to compare', views, state.view)}
    <ol class="gp">${body}</ol>
    <p class="tl-note">${state.view === 'team' ? 'Compared in the last part both of them set a time in.' : `The longer the bar, the further behind the ${state.view === 'all' ? 'pole time' : 'fastest time in this part'}.`}</p>`;
  container.querySelector('.rp-switch').addEventListener('click', e => {
    const b = e.target.closest('[data-choose]');
    if (!b) return;
    state.view = b.dataset.choose;
    renderGaps(container, { cache, open, cutoffs, stageOf });
  });
  bindDrivers(container, open);
}
