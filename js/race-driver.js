// =============================================
// PITCORNER — One driver in one session (race, sprint, qualifying or practice)
// Works out the numbers from data race-detail.js has already loaded; no API calls.
// The layout lives in profile-modal.js.
// =============================================

import { DRIVER_NATIONALITY, formatLapTime, getDriverFlagImg, getPointsForPosition, getTeamColor, ordinal } from './utils.js';
import { isFavoriteDriver, toggleFavoriteDriver } from './favorites.js';
import { count, esc, fold, numberGroups, openProfile, resultsTable, surname } from './profile-modal.js';

const TYRES = { SOFT: 'Soft', MEDIUM: 'Medium', HARD: 'Hard', INTERMEDIATE: 'Intermediate', WET: 'Wet' };
const seconds = (v, digits = 3) => `${Number(v).toFixed(digits)}s`;
const tyreColor = compound => `var(--tyre-${{ INTERMEDIATE: 'inter' }[compound] || String(compound).toLowerCase()}, #8d949e)`;
const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
const median = arr => {
  const s = [...arr].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Everything around the numbers: same header while loading and after. */
function frame(ctx) {
  const { driver, number, entry } = ctx;
  const status = entry?.status || 'FINISHED';
  const { country, code } = DRIVER_NATIONALITY[driver.name_acronym?.toUpperCase()] || {};
  const known = driver.name_acronym && !driver.name_acronym.startsWith('#');
  return {
    color: getTeamColor(driver.team_colour),
    pos: status === 'FINISHED' ? (entry?.position ?? '–') : status,
    name: driver.full_name || driver.name_acronym,
    subHtml: [esc(driver.team_name), `No. ${number}`, country ? `${getDriverFlagImg(driver.name_acronym, 'width:18px;')} ${esc(country)}` : '']
      .filter(Boolean).map(s => `<span>${s}</span>`).join(''),
    photo: driver.headshot_url,
    flag: code ? `https://flagcdn.com/w640/${code}.png` : '',
    prev: ctx.prev, next: ctx.next,
    pin: known ? { active: isFavoriteDriver(driver.name_acronym), toggle: () => toggleFavoriteDriver(driver.name_acronym) } : null
  };
}

const sessionWords = type => ({ Race: 'the race', Sprint: 'the sprint', Qualifying: 'qualifying' }[type] || type);

export function openRaceDriverLoading(ctx) {
  return openProfile({ ...frame(ctx), summary: `Loading ${sessionWords(ctx.sessionType)} at ${ctx.circuit}…`, stats: [], sections: '' });
}

export function openRaceDriverError(ctx) {
  return openProfile({ ...frame(ctx), summary: 'Couldn’t load this driver. Check your connection, then open the driver again.', stats: [], sections: '' });
}

/**
 * @param {object} ctx
 *   driver, number, entry (row of the result), order, driverMap, sessionType, circuit, year,
 *   isRace, isQuali, prev/next { label, open }, grid (number, 'pit' or null),
 *   laps, stints, pits, positions (this driver only), sessionLaps (everyone, may be empty),
 *   overtakes, incidents, intervals, stage (how far they got in qualifying), partOf(lapNumber) -> 'Q1'
 */
export function openRaceDriver(ctx) {
  const { number, entry, order, driverMap, isRace, isQuali } = ctx;
  const status = entry?.status || 'FINISHED';
  const place = entry?.position;
  const laps = [...ctx.laps].sort((a, b) => a.lap_number - b.lap_number);
  const pits = [...ctx.pits].sort((a, b) => a.lap_number - b.lap_number);
  // Older seasons only have one row per driver, holding the fastest lap and the laps completed
  const onlySummary = laps.length < 2;
  const lapCount = Math.max(0, ...laps.map(l => l.lap_number || 0));
  const nameOf = dn => surname(driverMap.get(dn) || { name_acronym: `#${dn}` });

  // ── Best times, own and of the whole session ──
  const counts = l => !l.is_pit_out_lap && (!isRace || onlySummary || l.lap_number > 1);
  const own = { lap: null, s1: null, s2: null, s3: null, speed: null };
  const session = { lap: null, s1: null, s2: null, s3: null };
  const better = (best, key, value, l) => { if (value > 0 && (!best[key] || value < best[key].value)) best[key] = { value, lap: l.lap_number, by: l.driver_number }; };
  const read = (best, l, valid) => {
    if (valid) better(best, 'lap', l.lap_duration, l);
    for (const i of [1, 2, 3]) better(best, `s${i}`, l[`duration_sector_${i}`], l);
  };
  const speedOf = l => l.st_speed || l.i2_speed || l.i1_speed || 0;
  for (const l of laps) {
    read(own, l, counts(l));
    if (speedOf(l) > (own.speed?.value || 0)) own.speed = { value: speedOf(l), lap: l.lap_number };
  }
  for (const l of ctx.sessionLaps) read(session, l, !l.is_pit_out_lap && (!isRace || l.lap_number > 1));
  if (!own.lap && isQuali) {
    const best = Math.min(...[entry?.q1, entry?.q2, entry?.q3].filter(t => t > 0));
    if (Number.isFinite(best)) own.lap = { value: best, lap: null };
  }
  const isBest = key => Boolean(own[key] && session[key]) && own[key].value - session[key].value < 0.0005;
  const fastestLap = isRace && isBest('lap');

  // ── Normal laps: no pit laps, no first lap, nothing far off the pace (safety car, traffic) ──
  const pitLaps = new Set(pits.map(p => p.lap_number));
  const limit = own.lap ? own.lap.value * (isRace ? 1.085 : 1.07) : 0;
  const clean = onlySummary ? [] : laps.filter(l => l.lap_duration > 0 && counts(l) && !pitLaps.has(l.lap_number) && l.lap_duration <= limit);

  // ── Tyres ──
  const stints = [...ctx.stints].sort((a, b) => (a.stint_number || 0) - (b.stint_number || 0)).map(s => {
    const from = s.lap_start || 1;
    const to = Math.max(from, s.lap_end || lapCount || from);
    const inStint = clean.filter(l => l.lap_number >= from && l.lap_number <= to);
    const avg = inStint.length ? mean(inStint.map(l => l.lap_duration)) : null;
    let trend = null;
    if (inStint.length >= 4) {
      const mx = mean(inStint.map(l => l.lap_number));
      const spread = inStint.reduce((sum, l) => sum + (l.lap_number - mx) ** 2, 0);
      trend = spread > 0 ? inStint.reduce((sum, l) => sum + (l.lap_number - mx) * (l.lap_duration - avg), 0) / spread : null;
    }
    const compound = String(s.compound || '').toUpperCase();
    return {
      from, to, avg, trend, compound, name: TYRES[compound] || 'Unknown tyre', age: Number(s.tyre_age_at_start) || 0,
      best: inStint.length ? Math.min(...inStint.map(l => l.lap_duration)) : null,
      pit: pits.find(p => Math.abs(p.lap_number - to) <= 1) || null
    };
  });
  const stintAt = lap => stints.find(s => lap >= s.from && lap <= s.to);

  // ── Place on every lap: the last change before the lap ended ──
  const changes = ctx.positions.map(p => ({ at: Date.parse(p.date), pos: p.position })).filter(p => p.at && p.pos).sort((a, b) => a.at - b.at);
  const placeAfter = new Map();
  if (isRace && !onlySummary) {
    laps.forEach((l, i) => {
      if (l.position) { placeAfter.set(l.lap_number, l.position); return; }
      const start = Date.parse(l.date_start);
      const end = start && l.lap_duration ? start + l.lap_duration * 1000 : Date.parse(laps[i + 1]?.date_start);
      const last = end ? changes.filter(c => c.at <= end + 2000).pop() : null;
      if (last) placeAfter.set(l.lap_number, last.pos);
    });
  }

  // ── Overtakes and messages ──
  const passes = isRace ? ctx.overtakes
    .filter(o => o.overtaking_driver_number === number || o.overtaken_driver_number === number)
    .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0))
    .map(o => {
      const made = o.overtaking_driver_number === number;
      return { lap: o.lap_number, made, text: `${made ? 'Passed' : 'Passed by'} ${esc(nameOf(made ? o.overtaken_driver_number : o.overtaking_driver_number))}`, forPlace: made && o.position ? ` for ${ordinal(o.position)}` : '' };
    }) : [];
  const madeCount = passes.filter(p => p.made).length;
  const messages = messagesAbout(ctx);

  // ── The sentence and the four numbers ──
  const stats = isRace
    ? raceStats({ ctx, status, place, own, fastestLap, onlySummary, pits, lapCount, hasTyres: stints.length > 0 || pits.length > 0 })
    : [
        own.lap ? [formatLapTime(own.lap.value), 'Best lap', own.lap.lap ? `lap ${own.lap.lap}` : ''] : ['–', 'Best lap', 'no time set'],
        ...gapStat({ order, number, place, isQuali, own, session }),
        ...(lapCount ? [[laps.length, 'Laps']] : []),
        ...(own.speed ? [[Math.round(own.speed.value), 'Top speed', 'km/h']] : [])
      ];

  // ── Lists ──
  const listOf = (rows, shown = 6) => `
    <ul class="pf-events">${rows.map(([lap, html], i) => `<li${i >= shown ? ' hidden' : ''}>${lap ? `<span>Lap ${lap}</span>` : ''}<div>${html}</div></li>`).join('')}</ul>
    ${rows.length > shown ? `<button type="button" class="text-btn pf-more">Show ${rows.length - shown} more</button>` : ''}`;

  const tyreSection = stints.length ? `
    <section class="pf-section">
      <h3>${isRace ? 'Tyres and pit stops' : 'Tyres'}</h3>
      <ol class="pf-stints">${stints.map((s, i) => `
        <li>
          <i class="pf-tyre" style="border-color:${tyreColor(s.compound)}"></i>
          <div>
            <strong>${s.name}, ${s.from === s.to ? `lap ${s.from}` : `laps ${s.from} to ${s.to}`}</strong>
            <span>${[
              s.age > 0 ? `Already used for ${count(s.age, 'lap')}` : 'New',
              s.avg ? (isRace ? `average ${formatLapTime(s.avg)}` : `best lap ${formatLapTime(s.best)}`) : ''
            ].filter(Boolean).join(', ')}</span>
            ${isRace && s.trend !== null ? `<span>${Math.abs(s.trend) < 0.005 ? 'Lap times stayed level' : `Lap times got ${seconds(Math.abs(s.trend), 2)} ${s.trend > 0 ? 'slower' : 'faster'} per lap`}</span>` : ''}
            ${isRace && s.pit && i < stints.length - 1 ? `<span class="pf-pit">${pitWords(s.pit)}</span>` : ''}
          </div>
        </li>`).join('')}</ol>
    </section>` : '';

  const timeRows = [['Best lap', 'lap'], ['Sector 1', 's1'], ['Sector 2', 's2'], ['Sector 3', 's3']].filter(([, k]) => own[k]);
  const hasSession = Boolean(session.lap) && ctx.sessionLaps.length > laps.length;
  const timesSection = !onlySummary && timeRows.length > 1 ? `
    <section class="pf-section">
      <h3>Best times</h3>
      <table class="pf-table pf-times">
        <thead><tr><td></td><th scope="col" class="pf-num">Time</th><th scope="col" class="pf-num">Lap</th>${hasSession ? '<th scope="col" class="pf-num">Behind the fastest</th>' : ''}</tr></thead>
        <tbody>${timeRows.map(([label, k]) => `
          <tr><th scope="row">${label}</th>
            <td class="pf-num"><b class="${hasSession && isBest(k) ? 'is-best' : ''}">${k === 'lap' ? formatLapTime(own[k].value) : own[k].value.toFixed(3)}</b></td>
            <td class="pf-num">${own[k].lap ?? ''}</td>
            ${hasSession ? `<td class="pf-num">${isBest(k) ? '<span class="is-best">Fastest of all</span>' : session[k] ? seconds(own[k].value - session[k].value) : ''}</td>` : ''}
          </tr>`).join('')}</tbody>
      </table>
    </section>` : '';

  const passSection = passes.length ? `
    <section class="pf-section">
      <h3>Overtakes</h3>
      <p class="pf-lead">Passed another car ${times(madeCount)}, was passed ${times(passes.length - madeCount)}. Places changed during pit stops count too.</p>
      ${listOf(passes.map(p => [p.lap, `${p.made ? `<strong>${p.text}</strong>` : p.text}${p.forPlace}`]))}
    </section>` : '';

  const messageSection = messages.length ? `
    <section class="pf-section">
      <h3>Race control messages</h3>
      ${listOf(messages.map(m => [m.lap_number, esc(m.message)]), 4)}
    </section>` : '';

  const partsSection = isQuali ? qualifyingParts(ctx) : '';
  const possible = own.s1 && own.s2 && own.s3 ? own.s1.value + own.s2.value + own.s3.value : null;
  const cleanTimes = clean.map(l => l.lap_duration);
  const pitTotal = pits.reduce((sum, p) => sum + (Number(p.lane_duration ?? p.pit_duration) || 0), 0);
  const numbers = onlySummary ? '' : numberGroups([
    ['Lap times', [
      ['Three best sectors together', possible ? formatLapTime(possible) : null],
      ['Typical lap', cleanTimes.length >= 3 ? formatLapTime(median(cleanTimes)) : null],
      ['Usual spread between laps', cleanTimes.length >= 3 ? `±${seconds(Math.sqrt(mean(cleanTimes.map(t => (t - mean(cleanTimes)) ** 2))), 2)}` : null]
    ]],
    [isRace ? 'Race' : 'Session', [
      ['Laps', laps.length],
      ['Laps at normal pace', clean.length || null],
      ['Top speed', own.speed ? `${Math.round(own.speed.value)} km/h, lap ${own.speed.lap}` : null],
      ['Time in the pit lane', isRace && pitTotal > 0 ? seconds(pitTotal, 1) : null]
    ]]
  ]);

  const left = [partsSection, tyreSection, messageSection].join('');
  const right = [timesSection, passSection].join('');
  const chart = lapChart({ laps, clean, stints, pits, own, placeAfter, passes, isRace, partOf: ctx.partOf, grid: typeof ctx.grid === 'number' ? ctx.grid : null, field: order.length });

  return openProfile({
    ...frame(ctx),
    summary: sentence({ ctx, status, place, lapCount, own, session, fastestLap, nameOf }),
    stats, timed: true,
    sections: `
      ${chart.html}
      <div class="pf-cols"><div>${left}</div><div>${right}</div></div>
      ${onlySummary ? '' : fold('All laps', lapTable({ laps, own, session, isBest, stintAt, pitLaps, placeAfter, partOf: ctx.partOf, speedOf }))}
      ${onlySummary ? '' : fold('More numbers', numbers)}`,
    onReady: chart.bind
  });
}

const times = n => (n === 0 ? 'never' : n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

function pitWords(p) {
  const lane = Number(p.lane_duration ?? p.pit_duration), stop = Number(p.stop_duration);
  return `Pit stop on lap ${p.lap_number}${stop > 0 ? `: stood still for ${seconds(stop, 1)}` : ''}${lane > 0 ? `${stop > 0 ? ', ' : ': '}${seconds(lane, 1)} in the pit lane` : ''}`;
}

/** Last known gap to the leader, in seconds; null when unknown or lapped. */
function gapToLeader(intervals, dn) {
  let last = null;
  for (const i of intervals) if (i.driver_number === dn && i.gap_to_leader != null && (!last || new Date(i.date) > new Date(last.date))) last = i;
  const gap = typeof last?.gap_to_leader === 'number' ? last.gap_to_leader : /^\+?[\d.]+$/.test(last?.gap_to_leader || '') ? parseFloat(last.gap_to_leader) : NaN;
  return gap > 0 ? gap : null;
}

/** The lap that decided a qualifying place */
const decidingTime = e => e?.q3 || e?.q2 || e?.q1 || e?.bestLap || null;

/** Gap to first in a timed session, or for the fastest driver the gap to second. */
function timedGap({ order, number, place, isQuali, own, session }) {
  const rival = order.find(o => o.position === (place === 1 ? 2 : 1));
  if (!rival || !place) return null;
  let mine = isQuali ? decidingTime(order.find(o => o.driver_number === number)) : null;
  let theirs = isQuali ? decidingTime(rival) : null;
  if (!(mine && theirs) && place !== 1) { mine = own.lap?.value; theirs = session.lap?.value; }
  const gap = mine && theirs ? Math.abs(mine - theirs) : 0;
  return gap > 0 ? { gap, rival } : null;
}

function gapStat(p) {
  const g = timedGap(p);
  return g ? [[g.gap.toFixed(3), p.place === 1 ? 'Seconds ahead of second' : 'Seconds behind first']] : [];
}

function sentence({ ctx, status, place, lapCount, own, session, fastestLap, nameOf }) {
  const { isRace, isQuali, sessionType, circuit, order, number, intervals, stage } = ctx;
  const what = sessionWords(sessionType);
  const from = typeof ctx.grid === 'number' ? ` after starting ${ordinal(ctx.grid)}` : ctx.grid === 'pit' ? ' after starting from the pit lane' : '';
  if (status === 'DNS') return `Did not start ${what} at ${circuit}.`;
  if (status === 'DSQ') return `Was disqualified from ${what} at ${circuit}.`;
  if (!place) return `Took part in ${what} at ${circuit}.`;
  if (isRace) {
    const extra = fastestLap ? ' Set the fastest lap.' : '';
    if (status !== 'FINISHED') return `Retired from ${what} at ${circuit}${lapCount ? ` on lap ${lapCount}` : ''}${from}.${extra}`;
    const total = Math.max(lapCount, ...ctx.sessionLaps.map(l => l.lap_number || 0));
    const down = lapCount ? total - lapCount : 0;
    const winner = order.find(o => o.position === 1), second = order.find(o => o.position === 2);
    if (place === 1) {
      const gap = second ? gapToLeader(intervals, second.driver_number) : null;
      return `Won ${what} at ${circuit}${gap ? `, ${gap.toFixed(3)} seconds ahead of ${nameOf(second.driver_number)}` : ''}.${extra}`;
    }
    const gap = gapToLeader(intervals, number);
    const behind = down > 0 && down < 15 ? `, ${count(down, 'lap')} down` : gap && winner ? `, ${gap.toFixed(3)} seconds behind ${nameOf(winner.driver_number)}` : '';
    return `Finished ${ordinal(place)} in ${what} at ${circuit}${behind}.${extra}`;
  }
  const g = timedGap({ order, number, place, isQuali, own, session });
  const versus = g ? `, ${g.gap.toFixed(3)} seconds ${place === 1 ? 'ahead of' : 'behind'} ${nameOf(g.rival.driver_number)}` : '';
  if (isQuali) {
    const out = !stage || stage.reachedQ3 ? (stage && !stage.hasStageTime ? ' Reached the last part but set no time in it.' : '')
      : ` Went out in the ${stage.reachedQ2 ? 'second' : 'first'} part${stage.reachedQ2 && !stage.hasStageTime ? ' without setting a time in it' : ''}.`;
    return `${place === 1 ? 'Fastest' : ordinal(place)} in ${what} at ${circuit}${versus}.${out}`;
  }
  return `${place === 1 ? 'Fastest' : `${ordinal(place)} fastest`} in ${what} at ${circuit}${versus}.`;
}

function raceStats({ ctx, status, place, own, fastestLap, onlySummary, pits, lapCount, hasTyres }) {
  const { grid, entry, sessionType, year } = ctx;
  const isSprint = sessionType === 'Sprint';
  let points = entry?.points;
  if (points === undefined) {
    points = place && status !== 'DNS' && status !== 'DSQ' ? getPointsForPosition(place, isSprint) : 0;
    if (!isSprint && year < 2025 && fastestLap && place <= 10 && status === 'FINISHED') points += 1;
  }
  const moved = typeof grid === 'number' && status === 'FINISHED' && place ? grid - place : null;
  const lane = pits.reduce((sum, p) => sum + (Number(p.lane_duration ?? p.pit_duration) || 0), 0);
  return [
    [grid === 'pit' ? 'Pits' : grid ? ordinal(grid) : '–', 'Starting place', moved === null ? '' : moved === 0 ? 'finished in the same place' : `${moved > 0 ? 'gained' : 'lost'} ${count(Math.abs(moved), 'place')}`],
    [points, 'Points'],
    hasTyres ? [pits.length, 'Pit stops', lane > 0 ? `${lane.toFixed(1)}s in the pit lane` : ''] : lapCount ? [lapCount, 'Laps'] : null,
    own.lap ? [formatLapTime(own.lap.value), 'Best lap', fastestLap ? 'fastest of the race' : own.lap.lap && !onlySummary ? `lap ${own.lap.lap}` : ''] : null
  ].filter(Boolean);
}

/** Time and place in each part of qualifying */
function qualifyingParts({ entry, order, stage, sessionType }) {
  if (!entry || !order.some(o => o.q1)) return '';
  const prefix = sessionType === 'Qualifying' ? 'Q' : 'SQ';
  const reached = { q1: true, q2: stage?.reachedQ2, q3: stage?.reachedQ3 };
  const rows = ['q1', 'q2', 'q3'].filter(k => reached[k]).map(k => {
    const time = entry[k];
    const rank = time > 0 ? order.filter(o => o[k] > 0 && o[k] < time).length + 1 : null;
    const best = Math.min(...order.map(o => (o[k] > 0 ? o[k] : Infinity)));
    return `<tr><th scope="row">${prefix}${k[1]}</th><td class="pf-num"><b class="${rank === 1 ? 'is-best' : ''}">${time > 0 ? formatLapTime(time) : 'No time'}</b></td><td class="pf-num">${rank ? ordinal(rank) : ''}</td><td class="pf-num">${rank > 1 ? seconds(time - best) : ''}</td></tr>`;
  });
  return `
    <section class="pf-section">
      <h3>Part by part</h3>
      <table class="pf-table pf-times">
        <thead><tr><td></td><th scope="col" class="pf-num">Best lap</th><th scope="col" class="pf-num">Place</th><th scope="col" class="pf-num">Behind first</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </section>`;
}

/** Race control messages that name this driver */
function messagesAbout({ incidents, driver, number }) {
  const acronym = String(driver.name_acronym || '').toUpperCase();
  const last = String(driver.full_name || '').split(' ').pop().toUpperCase();
  const word = text => new RegExp(`(^|[^\\p{L}\\d])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\d])`, 'u');
  const tests = [word(`CAR ${number}`), ...(/^[A-Z]{3}$/.test(acronym) ? [word(acronym)] : []), ...(last.length > 2 && !last.startsWith('#') ? [word(last)] : [])];
  return incidents.filter(i => i.driver_number === number || tests.some(t => t.test(String(i.message || '').toUpperCase())));
}

/**
 * The session lap by lap: place on top, lap times below, tyres along the bottom.
 * One pointer position reads all three.
 */
function lapChart({ laps, clean, stints, pits, own, placeAfter, passes, isRace, partOf, grid, field }) {
  if (clean.length < 3) return { html: '' };
  const n = Math.max(...laps.map(l => l.lap_number));
  const x = lap => ((lap - 0.5) / n) * 100;
  const color = lap => tyreColor(stints.find(s => lap >= s.from && lap <= s.to)?.compound);

  // Place: a stepped line, so a change reads as a jump on that lap
  let placePanel = '', placeAxis = '';
  if (isRace && placeAfter.size >= 3) {
    const worst = Math.max(10, field, grid || 0, ...placeAfter.values());
    const y = p => (((p - 1) / (worst - 1)) * 100).toFixed(2);
    let path = grid ? `M0 ${y(grid)}` : '';
    for (let lap = 1; lap <= n; lap++) {
      if (!placeAfter.has(lap)) continue;
      const py = y(placeAfter.get(lap)), px = (((lap - 1) / n) * 100).toFixed(2);
      path += path ? `L${px} ${path.split(' ').pop()}L${px} ${py}` : `M${px} ${py}`;
      path += `L${((lap / n) * 100).toFixed(2)} ${py}`;
    }
    const lines = [1, 10, 20].filter(p => p <= worst);
    placeAxis = `<div class="pf-laps-axis is-place">${lines.map(p => `<span style="top:${y(p)}%">${ordinal(p)}</span>`).join('')}</div>`;
    placePanel = `<div class="pf-laps-place">${lines.map(p => `<i class="pf-rule" style="top:${y(p)}%"></i>`).join('')}<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path}" vector-effect="non-scaling-stroke"/></svg></div>`;
  }

  // Lap times: fastest at the top. Laps far off the pace sit on the bottom line.
  const all = clean.map(l => l.lap_duration);
  const min = Math.min(...all);
  const cap = Math.max(min + 0.5, Math.min(Math.max(...all), min + 2.5 * (median(all) - min)));
  const normal = new Set(clean);
  const ty = t => (((t - min) / (cap - min)) * 100).toFixed(2);
  const dots = laps.filter(l => l.lap_duration > 0).map(l => (normal.has(l) && l.lap_duration <= cap
    ? `<b style="left:${x(l.lap_number).toFixed(2)}%;top:${ty(l.lap_duration)}%;background:${color(l.lap_number)}"></b>`
    : `<b class="is-slow" style="left:${x(l.lap_number).toFixed(2)}%"></b>`)).join('');

  const step = n > 40 ? 10 : n > 15 ? 5 : 1;
  const ticks = [...new Set([1, ...Array.from({ length: Math.floor(n / step) }, (_, i) => (i + 1) * step)])].filter(t => t === 1 || t % step === 0);

  const byLap = new Map(laps.map(l => [l.lap_number, l]));
  const detail = lap => {
    const l = byLap.get(lap), s = stints.find(t => lap >= t.from && lap <= t.to);
    const part = partOf?.(lap);
    const bits = [];
    if (placeAfter.has(lap)) bits.push(ordinal(placeAfter.get(lap)));
    if (l?.lap_duration) bits.push(`${formatLapTime(l.lap_duration)}${own.lap?.lap === lap ? ', their best lap' : ''}`);
    if (s) {
      const age = s.age + lap - s.from + 1;
      bits.push(`${s.name.toLowerCase()} tyres on their ${ordinal(age)} lap`);
    }
    const pit = pits.find(p => p.lap_number === lap);
    const events = [...passes.filter(p => p.lap === lap).map(p => `${p.text}${p.forPlace}.`), ...(pit && isRace ? [`${pitWords(pit)}.`] : [])];
    return `<strong>Lap ${lap}${part ? `, ${part}` : ''}</strong> ${bits.length ? `${bits.join(', ')}. ` : l ? 'No time. ' : ''}${events.join(' ')}`;
  };
  const startAt = own.lap?.lap || n;

  const html = `
    <section class="pf-section">
      <div class="pf-section-head"><h3>Lap by lap</h3><div class="pf-legend">${placePanel ? '<span><i class="pf-key-line"></i>Place</span>' : ''}<span><b class="pf-key-dot"></b>Lap time, faster is higher</span></div></div>
      <div class="pf-laps" role="img" aria-label="Place, lap time and tyres on each lap. The full list is under All laps.">
        <div class="pf-laps-axes">${placeAxis}<div class="pf-laps-axis is-time"><span style="top:0">${formatLapTime(min).slice(0, -2)}</span><span style="top:100%">${formatLapTime(cap).slice(0, -2)}</span></div></div>
        <div class="pf-laps-plot">
          <i class="pf-laps-cursor" style="width:${100 / n}%"></i>
          ${stints.slice(1).map(s => `<i class="pf-laps-cut" style="left:${((s.from - 1) / n) * 100}%"></i>`).join('')}
          ${placePanel}
          <div class="pf-laps-time"><i class="pf-rule" style="top:0"></i><i class="pf-rule" style="top:100%"></i>${dots}</div>
          ${stints.length ? `<div class="pf-laps-tyres">${stints.map(s => `<span style="left:${((s.from - 1) / n) * 100}%;width:${((s.to - s.from + 1) / n) * 100}%;background:${tyreColor(s.compound)}"${/SOFT|WET/.test(s.compound) ? ' class="is-dark"' : ''}>${(s.to - s.from + 1) / n > 0.13 ? s.name : s.name[0]}</span>`).join('')}</div>` : ''}
          <div class="pf-laps-ticks">${ticks.map(t => `<span style="left:${x(t).toFixed(2)}%">${t}</span>`).join('')}</div>
        </div>
      </div>
      <p class="pf-detail"></p>
    </section>`;

  const bind = modal => {
    const plot = modal.querySelector('.pf-laps-plot'), cursor = modal.querySelector('.pf-laps-cursor'), out = modal.querySelector('.pf-detail');
    let shown = 0;
    const show = lap => {
      if (lap === shown) return;
      shown = lap;
      cursor.style.left = `${((lap - 1) / n) * 100}%`;
      out.innerHTML = detail(lap);
    };
    const pick = e => {
      const box = plot.getBoundingClientRect();
      show(Math.min(n, Math.max(1, Math.floor(((e.clientX - box.left) / box.width) * n) + 1)));
    };
    plot.addEventListener('pointermove', pick);
    plot.addEventListener('pointerdown', pick);
    show(startAt);
  };
  return { html, bind };
}

function lapTable({ laps, own, session, isBest, stintAt, pitLaps, placeAfter, partOf, speedOf }) {
  const has = { place: placeAfter.size > 0, sectors: laps.some(l => l.duration_sector_1), speed: laps.some(speedOf), tyre: laps.some(l => stintAt(l.lap_number)) };
  const time = (value, key, text) => {
    if (!(value > 0)) return '–';
    const cls = session[key] && value - session[key].value < 0.0005 && isBest(key) ? 'is-best' : own[key]?.value === value ? 'is-own' : '';
    return cls ? `<b class="${cls}">${text}</b>` : text;
  };
  const table = resultsTable(
    [['Lap'], ['Time'], ...(has.place ? [['Place', true]] : []), ...(has.sectors ? [['Sector 1', true], ['Sector 2', true], ['Sector 3', true]] : []), ...(has.speed ? [['km/h', true]] : []), ...(has.tyre ? [['Tyre', true]] : [])],
    laps.map(l => {
      const tyre = stintAt(l.lap_number);
      const note = [partOf?.(l.lap_number), l.is_pit_out_lap ? 'out of the pits' : pitLaps.has(l.lap_number) ? 'into the pits' : ''].filter(Boolean).join(', ');
      return [
        l.lap_number,
        `${time(l.lap_duration, 'lap', formatLapTime(l.lap_duration))}${note ? `<small>${note}</small>` : ''}`,
        ...(has.place ? [placeAfter.get(l.lap_number) ?? '–'] : []),
        ...(has.sectors ? [1, 2, 3].map(i => time(l[`duration_sector_${i}`], `s${i}`, l[`duration_sector_${i}`]?.toFixed(3))) : []),
        ...(has.speed ? [speedOf(l) ? Math.round(speedOf(l)) : '–'] : []),
        ...(has.tyre ? [tyre ? `<i class="pf-tyre is-small" style="border-color:${tyreColor(tyre.compound)}" role="img" aria-label="${tyre.name}" title="${tyre.name}"></i>` : '–'] : [])
      ];
    })
  );
  return `<p class="pf-note"><b class="is-best">Purple</b> is the fastest of everyone, <b class="is-own">green</b> is this driver’s best.</p>${table}`;
}
