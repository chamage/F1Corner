// =============================================
// PITCORNER — What If Engine
// Turns a real season plus a list of changes into an alternative season.
// Pure calculation: no DOM, no storage, so it also runs in Node.
//
// Order of work for every session:
//   real result (or your own order) → simulation → season changes → points
// =============================================

import { getSeasonScoringLimits } from './season-data.js';

export const POINTS_PRESETS = {
  modern: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
  classic: [10, 8, 6, 5, 4, 3, 2, 1],
  retro: [10, 6, 4, 3, 2, 1],
  sixties: [9, 6, 4, 3, 2, 1],
  fifties: [8, 6, 4, 3, 2],
  everyone: Array.from({ length: 20 }, (_, i) => 20 - i),
  winner: [1]
};
export const CUSTOM_SLOTS = 12;
const SPRINT_PRESETS = { modern: [8, 7, 6, 5, 4, 3, 2, 1], original: [3, 2, 1], none: [] };

export const STATUSES = ['FINISHED', 'DNF', 'DNS', 'DSQ'];
export const RACE_WEIGHTS = [0.5, 1, 1.5, 2, 3];
export const CHANGE_TYPES = ['out', 'swap', 'ahead', 'shift', 'nodnf', 'grid', 'cancel', 'points'];

// Seasons where only a driver's best N results counted. 1967–1980 split the year in halves; not modelled.
const BEST_RESULTS = {
  1950: 4, 1951: 4, 1952: 4, 1953: 4, 1954: 5, 1955: 5, 1956: 5, 1957: 5, 1958: 6, 1959: 5, 1960: 6,
  1961: 5, 1962: 5, 1963: 6, 1964: 6, 1965: 6, 1966: 5,
  1981: 11, 1982: 11, 1983: 11, 1984: 11, 1985: 11, 1986: 11, 1987: 11, 1988: 11, 1989: 11, 1990: 11
};

const round2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const byDate = (a, b) => new Date(a.date_end) - new Date(b.date_end);
const isScoring = e => e.status === 'FINISHED' || e.classified;

// ── Rules ──

/** The rules the season really used, so an untouched scenario matches reality. */
export function getEraRules(year) {
  const y = Number(year);
  const era = getSeasonScoringLimits(y);
  const preset = Object.keys(POINTS_PRESETS).find(k => POINTS_PRESETS[k].join() === era.gpSlotPoints.join());
  return {
    points: preset || 'modern',
    custom: Array.from({ length: CUSTOM_SLOTS }, (_, i) => era.gpSlotPoints[i] || 0),
    sprint: era.sprintSlotPoints[0] === 3 ? 'original' : (era.sprintSlotPoints.length ? 'modern' : 'none'),
    fastestLap: !era.awardFastestLap ? 'off' : (era.fastestLapTopTenOnly ? 'top10' : 'any'),
    pole: 0,
    doubleFinal: era.doublePointsFinal,
    bestResults: BEST_RESULTS[y] || 0,
    teamCars: y <= 1978 ? 'best' : 'all',
    decidedBy: 'points'
  };
}

export function createScenario(year) {
  return {
    changes: [],            // season-wide changes, applied top to bottom
    races: {},              // session_key -> { order: [{ id, status }], fastest, cancelled, weight }
    rules: getEraRules(year),
    sim: { mode: 'off', from: 1, chaos: 2, seed: 1 }
  };
}

export function rulesDiffer(rules, year) {
  const era = getEraRules(year);
  return Object.keys(era).some(k => (k === 'custom'
    ? rules.points === 'custom' && String(rules.custom) !== String(era.custom)
    : rules[k] !== era[k]));
}

/** Number of separate things the user has altered. */
export function countEdits(scenario, year) {
  return scenario.changes.length + Object.keys(scenario.races).length
    + (rulesDiffer(scenario.rules, year) ? 1 : 0) + (scenario.sim.mode !== 'off' ? 1 : 0);
}

/** Saved scenarios may be old or damaged; keep only what the engine understands. */
export function normalizeScenario(raw, year) {
  const clean = createScenario(year);
  if (!raw || typeof raw !== 'object') return clean;
  const int = (v, min, max, fallback) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : fallback);
  const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);

  clean.changes = (Array.isArray(raw.changes) ? raw.changes : [])
    .filter(c => c && CHANGE_TYPES.includes(c.type))
    .map(c => ({
      type: c.type,
      target: String(c.target ?? ''),
      other: String(c.other ?? ''),
      keep: oneOf(c.keep, ['car', 'driver'], 'car'),
      amount: int(c.amount, -500, 500, 1),
      from: int(c.from, 1, 99, 1),
      to: int(c.to, 1, 99, 99),
      off: Boolean(c.off)
    }));

  for (const [key, edit] of Object.entries(raw.races || {})) {
    if (!edit || typeof edit !== 'object') continue;
    const order = Array.isArray(edit.order)
      ? edit.order.filter(e => e?.id).map(e => ({
        id: String(e.id),
        status: oneOf(e.status, STATUSES, 'FINISHED'),
        ...(e.classified ? { classified: true } : {})
      }))
      : null;
    clean.races[key] = {
      order: order?.length ? order : null,
      fastest: edit.fastest === undefined ? undefined : (edit.fastest ? String(edit.fastest) : null),
      cancelled: Boolean(edit.cancelled),
      weight: oneOf(Number(edit.weight), RACE_WEIGHTS, 1)
    };
  }

  const r = raw.rules || {};
  const era = clean.rules;
  clean.rules = {
    points: oneOf(r.points, [...Object.keys(POINTS_PRESETS), 'custom'], era.points),
    custom: era.custom.map((v, i) => (Array.isArray(r.custom) ? int(r.custom[i], 0, 1000, 0) : v)),
    sprint: oneOf(r.sprint, ['modern', 'original', 'none', 'gp'], era.sprint),
    fastestLap: oneOf(r.fastestLap, ['off', 'top10', 'any'], era.fastestLap),
    pole: int(r.pole, 0, 10, 0),
    doubleFinal: r.doubleFinal === undefined ? era.doubleFinal : Boolean(r.doubleFinal),
    bestResults: int(r.bestResults, 0, 40, era.bestResults),
    teamCars: oneOf(r.teamCars, ['all', 'best'], era.teamCars),
    decidedBy: oneOf(r.decidedBy, ['points', 'wins'], 'points')
  };
  const s = raw.sim || {};
  clean.sim = {
    mode: oneOf(s.mode, ['off', 'form', 'random', 'repeat'], 'off'),
    from: int(s.from, 1, 99, 1),
    chaos: int(s.chaos, 1, 3, 2),
    seed: int(s.seed, 1, 2 ** 31, 1)
  };
  return clean;
}

/** Bring over edits made with the first version of the sandbox. */
export function migrateOldScenario(base, year, oldMods, oldSettings) {
  const raw = { races: {}, rules: {} };
  for (const [key, mod] of Object.entries(oldMods || {})) {
    if (!mod?.results?.length) continue;
    const session = base.sessions.find(s => String(s.key) === key);
    if (!session) continue;
    const idOf = res => (base.drivers.has(res.name_acronym) ? res.name_acronym : base.idByNumber.get(res.driver_number));
    // The old version left empty places behind retired cars; here they drop to the bottom
    const order = mod.results.map(res => ({ id: idOf(res), status: res.status })).filter(e => e.id);
    const edit = { order: sortByStatus(order), fastest: base.idByNumber.get(Number(mod.fastest_lap_driver)) || null };
    if (!isSameAsReal(session, edit)) raw.races[key] = edit;
  }
  if (oldSettings) {
    raw.rules = {
      points: oldSettings.pointsSystem,
      custom: oldSettings.customPoints,
      sprint: oldSettings.sprintPointsSystem,
      fastestLap: { on: 'top10', off: 'off' }[oldSettings.fastestLapPoint],
      doubleFinal: oldSettings.doublePointsFinal
    };
  }
  return normalizeScenario(raw, year);
}

// ── Real season in a compact form ──

function sortByStatus(entries) {
  const rank = e => (isScoring(e) ? 0 : 1 + ['DNF', 'DNS', 'DSQ'].indexOf(e.status));
  return entries.map((e, i) => [e, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([e]) => e);
}

/**
 * @param season   result of getSeasonData()
 * @param official result of computeStandingsFromSeason(season); it already worked out who drove for whom
 */
export function buildBase(season, official) {
  const era = getSeasonScoringLimits(season.year);
  const drivers = new Map();
  const idByNumber = new Map();
  const teams = new Map();
  for (const [id, d] of season.drivers) {
    drivers.set(id, { id, name: d.full_name || id, number: d.driver_number, team: d.team_name || 'Unknown', colour: d.team_colour });
  }

  const entriesBySession = new Map();
  for (const d of official.drivers) {
    const id = d.name_acronym;
    drivers.set(id, { id, name: d.full_name || id, number: d.driver_number, team: d.team_name || 'Unknown', colour: d.team_colour });
    for (const r of d.allResults || []) {
      if (r.status === 'ABSENT') continue;
      const key = String(r.session_key);
      if (!entriesBySession.has(key)) entriesBySession.set(key, new Map());
      const session = entriesBySession.get(key);
      const same = session.get(id);
      if (same) { // 1950s: one driver could finish in two shared cars
        same.points = round2(same.points + r.points);
        if (r.position < same.position) Object.assign(same, { position: r.position, status: r.status });
        continue;
      }
      session.set(id, { id, team: r.team_name, position: r.position, status: r.status, points: r.points });
      if (r.team_name !== 'Unknown') teams.set(r.team_name, r.team_colour);
    }
  }

  const numberIn = (session, number) => {
    const d = session?.drivers?.find(x => x.driver_number === number);
    return d && drivers.has(d.name_acronym) ? d.name_acronym : idByNumber.get(number);
  };
  for (const s of [...season.races, ...(season.qualifying || [])]) {
    for (const d of s.drivers || []) {
      if (drivers.has(d.name_acronym) && !idByNumber.has(d.driver_number)) idByNumber.set(d.driver_number, d.name_acronym);
    }
  }
  for (const d of drivers.values()) if (!idByNumber.has(d.number)) idByNumber.set(d.number, d.id);

  // Every planned race and sprint, in order. A meeting (sprint + race) is one round.
  const raceByKey = new Map(season.races.map(r => [String(r.session_key), r]));
  const planned = new Map();
  for (const s of [...(season.totalRaceSessions || []), ...season.races]) {
    if (!s.is_cancelled) planned.set(String(s.session_key), s);
  }
  const ordered = [...planned.values()].sort(byDate);
  const rounds = [];
  const sessions = ordered.map(s => {
    const key = String(s.session_key);
    const isSprint = s.session_name === 'Sprint';
    let roundInfo = rounds.find(r => r.meeting === s.meeting_key);
    if (!roundInfo) {
      roundInfo = { round: rounds.length + 1, meeting: s.meeting_key, name: s.circuit_short_name || 'GP', sprint: null, race: null };
      rounds.push(roundInfo);
    }
    roundInfo[isSprint ? 'sprint' : 'race'] = key;

    const race = raceByKey.get(key);
    const unclassified = new Set((race?.results || []).filter(r => r.unclassified).map(r => numberIn(race, r.driver_number)));
    const raw = [...(entriesBySession.get(key)?.values() || [])].sort((a, b) => a.position - b.position);
    for (const e of raw) {
      // Stopped, but far enough to be classified and score
      if (e.status === 'DNF' && !unclassified.has(e.id) && e.points > 0) e.classified = true;
      if (e.status === 'FINISHED' && unclassified.has(e.id)) e.status = 'DNF';
    }

    const quali = (season.qualifying || []).find(q => q.meeting_key === s.meeting_key
      && /sprint|shootout/i.test(q.session_name || '') === isSprint);
    const grid = quali
      ? [...quali.results].filter(r => r.status !== 'DNS').sort((a, b) => a.position - b.position)
        .map(r => numberIn(quali, r.driver_number)).filter(Boolean)
      : [];

    // Races stopped early paid half points
    const winner = raw.find(e => isScoring(e));
    const slots = isSprint ? era.sprintSlotPoints : era.gpSlotPoints;
    const isHalf = Boolean(season.year >= 1975 && winner && slots[0] && winner.position === 1
      && Math.abs(winner.points - slots[0] / 2) <= (era.awardFastestLap ? 0.5 : 0) && winner.points < slots[0]);

    return {
      key, isSprint, round: roundInfo.round, name: roundInfo.name, date: s.date_end, meeting: s.meeting_key,
      entries: sortByStatus(raw), grid,
      fastest: race?.fastest_lap_driver ? numberIn(race, race.fastest_lap_driver) || null : null,
      scale: isHalf ? 0.5 : 1,
      hasRun: raw.length > 0
    };
  });
  const usable = sessions.filter(s => s.hasRun);
  // Usual finishing place (0 = first), for races without qualifying data
  const places = new Map();
  for (const s of usable) {
    s.entries.forEach((e, i) => { if (isScoring(e)) places.set(e.id, [...(places.get(e.id) || []), i]); });
  }
  const usualPlace = new Map([...places].map(([id, list]) => [id, Math.round(list.reduce((a, b) => a + b, 0) / list.length)]));
  return {
    year: Number(season.year), drivers, teams, idByNumber, sessions, rounds, usualPlace,
    hasGrids: sessions.some(s => s.grid.length),
    lastRun: usable.length ? Math.max(...usable.map(s => s.round)) : 0,
    isComplete: usable.length > 0 && usable.length === sessions.length
  };
}

/** Real order of a session as an editable list. */
export function realOrder(session) {
  return session.entries.map(e => ({ id: e.id, status: e.status, ...(e.classified ? { classified: true } : {}) }));
}

const orderText = list => list.map(e => `${e.id}:${e.status}`).join();

export function isSameAsReal(session, edit) {
  return !edit.cancelled && (edit.weight ?? 1) === 1 && session.hasRun
    && (!edit.order || orderText(edit.order) === orderText(session.entries))
    && (edit.fastest === undefined || (edit.fastest || null) === (session.fastest || null));
}

// ── Simulation ──

/** Small seeded generator, so the same seed always gives the same season. */
function createRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bell = random => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/** Average finish per driver, recent races weighing more, plus how often the car stops. */
function measureForm(sessions) {
  const form = new Map();
  sessions.forEach((s, i) => {
    const weight = (s.isSprint ? 0.4 : 1) * 0.88 ** (sessions.length - 1 - i);
    s.entries.forEach((e, idx) => {
      if (!form.has(e.id)) form.set(e.id, { sum: 0, weight: 0, starts: 0, stops: 0 });
      const f = form.get(e.id);
      if (e.status !== 'DNS') f.starts++;
      if (isScoring(e)) { f.sum += (idx + 1) * weight; f.weight += weight; }
      else if (e.status === 'DNF') f.stops++;
    });
  });
  const pace = new Map();
  for (const [id, f] of form) {
    // One imaginary P14 finish and a 6% base rate keep small samples sensible
    pace.set(id, { finish: (f.sum + 14 * 0.3) / (f.weight + 0.3), stop: (f.stops + 0.06 * 8) / (f.starts + 8) });
  }
  return pace;
}

/** Predict sessions from round `from` on. Hand-edited sessions keep the user's order. */
function simulate(sessions, sim, lastRunLineup, random) {
  // Judge form on what happened before the simulated part; a re-run from round 1 uses the whole season
  const known = sessions.filter(s => s.entries.length && s.round < sim.from);
  const source = known.some(s => !s.isSprint) ? known : sessions.filter(s => s.entries.length);
  const pace = measureForm(source);
  const lastRace = [...source].reverse().find(s => !s.isSprint) || source[source.length - 1];
  const spread = [0, 1.8, 3.4, 6][sim.chaos];
  // Nobody knows exactly how good a car will be from here on: every season played for the odds draws its own form
  if (sim.drift) for (const p of pace.values()) p.finish += bell(random) * sim.drift;

  return sessions.map(s => {
    // Races still to come are always played, also when only their sprint has been run
    if (s.isManual || s.cancelled || (s.hasRun && s.round < sim.from)) return s;
    const lineup = s.entries.length ? s.entries : lastRunLineup;
    if (!lineup.length) return s;
    const expected = id => pace.get(id)?.finish ?? 15;
    const cars = lineup.map(e => ({ id: e.id, team: e.team }));

    if (sim.mode === 'repeat' && lastRace) {
      const rank = new Map(lastRace.entries.map((e, i) => [e.id, i]));
      const state = new Map(lastRace.entries.map(e => [e.id, e]));
      cars.sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
      const entries = cars.map(c => ({ ...c, status: state.get(c.id)?.status || 'FINISHED', classified: state.get(c.id)?.classified }));
      return { ...s, entries: sortByStatus(entries), grid: lastRace.grid, fastest: lastRace.fastest, scale: 1, isSimulated: true };
    }

    const isRandom = sim.mode === 'random';
    const draw = noise => cars
      .map(c => ({ ...c, score: expected(c.id) + (isRandom ? bell(random) * noise : 0) }))
      .sort((a, b) => a.score - b.score);
    const grid = draw(spread * 0.7).map(c => c.id);
    const entries = draw(spread).map(({ id, team }) => ({
      id, team,
      status: isRandom && random() < (pace.get(id)?.stop ?? 0.08) * [0, 0.7, 1, 1.8][sim.chaos] * (s.isSprint ? 0.4 : 1) ? 'DNF' : 'FINISHED'
    }));
    const result = sortByStatus(entries);
    const contenders = result.filter(isScoring).slice(0, 8);
    const fastest = contenders[isRandom ? Math.floor(random() ** 2 * contenders.length) : 0]?.id || null;
    return { ...s, entries: result, grid, fastest, scale: 1, isSimulated: true };
  });
}

// ── Season changes ──

const hits = (change, e) => change.target === `d:${e.id}` || change.target === `t:${e.team}` || change.target === 'all';
const driverId = target => (target.startsWith('d:') ? target.slice(2) : '');

function applyChange(change, s, base) {
  if (change.off || s.round < change.from || s.round > change.to || !s.entries.length) return;
  const a = driverId(change.target);
  const b = driverId(change.other);

  if (change.type === 'cancel') {
    s.cancelled = true;
  } else if (change.type === 'out') {
    const gone = new Set(s.entries.filter(e => hits(change, e)).map(e => e.id));
    if (!gone.size) return;
    s.entries = s.entries.filter(e => !gone.has(e.id));
    s.grid = s.grid.filter(id => !gone.has(id));
    // Nobody knows who would have been next fastest, so that point is simply not given
    if (gone.has(s.fastest)) s.fastest = null;
  } else if (change.type === 'swap') {
    const ea = s.entries.find(e => e.id === a);
    const eb = s.entries.find(e => e.id === b);
    if (!ea || !eb || a === b) return;
    if (change.keep === 'driver') {
      [ea.team, eb.team] = [eb.team, ea.team];
    } else {
      // The result belongs to the car: exchange who sat in it
      const other = id => (id === a ? b : id === b ? a : id);
      s.entries.forEach(e => { e.id = other(e.id); });
      s.grid = s.grid.map(other);
      s.fastest = s.fastest && other(s.fastest);
    }
  } else if (change.type === 'ahead') {
    const ia = s.entries.findIndex(e => e.id === a);
    const ib = s.entries.findIndex(e => e.id === b);
    // Swap places only when both cars finished; a broken car can't be waved through
    if (ia > ib && ib >= 0 && isScoring(s.entries[ia]) && isScoring(s.entries[ib])) {
      [s.entries[ia], s.entries[ib]] = [s.entries[ib], s.entries[ia]];
    }
  } else if (change.type === 'shift') {
    const finishers = s.entries.filter(isScoring);
    const rest = s.entries.filter(e => !isScoring(e));
    const slots = new Array(finishers.length).fill(null);
    const moved = finishers.filter(e => hits(change, e));
    const up = change.amount > 0;
    if (!up) moved.reverse(); // the car furthest in the direction of travel picks its place first
    for (const e of moved) {
      let place = Math.max(0, Math.min(slots.length - 1, finishers.indexOf(e) - change.amount));
      while (slots[place]) place += up ? 1 : -1;
      slots[place] = e;
    }
    const others = finishers.filter(e => !hits(change, e));
    s.entries = [...slots.map(e => e || others.shift()), ...rest];
  } else if (change.type === 'nodnf') {
    const back = s.entries.filter(e => (e.status === 'DNF' || e.status === 'DNS') && !e.classified && hits(change, e));
    if (!back.length) return;
    const place = e => { const g = s.grid.indexOf(e.id); return g === -1 ? base.usualPlace.get(e.id) ?? 99 : g; };
    const others = s.entries.filter(e => !back.includes(e));
    back.sort((x, y) => place(x) - place(y));
    for (const e of back) {
      e.status = 'FINISHED';
      const finishers = others.filter(isScoring).length;
      others.splice(Math.min(place(e), finishers), 0, e);
    }
    s.entries = others;
  } else if (change.type === 'grid') {
    if (!s.grid.length) return;
    const place = new Map(s.grid.map((id, i) => [id, i]));
    s.entries.forEach(e => { if (place.has(e.id)) { e.status = 'FINISHED'; delete e.classified; } });
    s.entries = sortByStatus(s.entries.map((e, i) => [e, place.get(e.id) ?? 100 + i]).sort((x, y) => x[1] - y[1]).map(([e]) => e));
  }
}

// ── Points ──

function slotsFor(rules, isSprint) {
  const gp = rules.points === 'custom' ? rules.custom : POINTS_PRESETS[rules.points];
  if (!isSprint) return gp;
  return rules.sprint === 'gp' ? gp : SPRINT_PRESETS[rules.sprint];
}

/** The most one driver can take from a session. */
function maxFor(session, rules, finalKey) {
  const best = Math.max(0, ...slotsFor(rules, session.isSprint));
  const extra = session.isSprint ? 0 : (rules.fastestLap !== 'off' ? 1 : 0) + rules.pole;
  return (best + extra) * session.weight * (rules.doubleFinal && session.key === finalKey ? 2 : 1);
}

function scoreSession(session, original, rules, isEraRules, finalKey) {
  const finishers = session.entries.filter(isScoring);
  const isUntouched = isEraRules && original.hasRun && session.weight === 1 && !session.isSimulated
    && orderText(session.entries) === orderText(original.entries) && session.fastest === original.fastest;
  if (isUntouched) {
    // Nothing changed here, so keep the points that were really given (dead heats, shared drives, ...)
    const real = new Map(original.entries.map(e => [e.id, e]));
    session.entries.forEach((e, i) => { e.points = real.get(e.id).points; e.position = isScoring(e) ? real.get(e.id).position : i + 1; });
    return;
  }
  const slots = slotsFor(rules, session.isSprint);
  const factor = session.weight * session.scale * (rules.doubleFinal && session.key === finalKey ? 2 : 1);
  session.entries.forEach((e, i) => {
    e.position = i + 1;
    let pts = isScoring(e) ? (slots[finishers.indexOf(e)] || 0) : 0;
    if (!session.isSprint) {
      if (session.fastest === e.id && isScoring(e)
        && (rules.fastestLap === 'any' || (rules.fastestLap === 'top10' && e.position <= 10))) pts += 1;
      if (rules.pole && session.grid[0] === e.id) pts += rules.pole;
    }
    e.points = round2(pts * factor);
  });
}

// ── Whole season ──

function compareCounts(a, b) {
  for (let i = 1; i <= 30; i++) {
    const diff = (b.finishes[i] || 0) - (a.finishes[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

function sumBest(results, limit) {
  const pts = results.map(r => r.points);
  if (!limit || pts.length <= limit) return round2(pts.reduce((s, p) => s + p, 0));
  return round2(pts.sort((a, b) => b - a).slice(0, limit).reduce((s, p) => s + p, 0));
}

function buildTables(base, sessions, scenario) {
  const { rules } = scenario;
  const drivers = new Map();
  const teams = new Map();
  const makeRow = extra => ({ ...extra, results: [], finishes: {}, wins: 0, podiums: 0, adjust: 0, history: [], total: 0 });
  const driverRow = id => {
    if (!drivers.has(id)) drivers.set(id, makeRow({ id, name: base.drivers.get(id)?.name || id, team: base.drivers.get(id)?.team || 'Unknown' }));
    return drivers.get(id);
  };
  const teamRow = name => {
    if (!teams.has(name)) teams.set(name, makeRow({ id: name, name, team: name }));
    return teams.get(name);
  };
  for (const c of scenario.changes) {
    if (c.type !== 'points' || c.off) continue;
    const id = c.target.slice(2);
    if (c.target.startsWith('d:') && base.drivers.has(id)) driverRow(id).adjust += c.amount;
    if (c.target.startsWith('t:') && base.teams.has(id)) teamRow(id).adjust += c.amount;
  }

  const held = sessions.filter(s => s.entries.length && !s.cancelled);
  const heldRounds = [...new Set(held.map(s => s.round))].sort((a, b) => a - b);
  const compare = rules.decidedBy === 'wins'
    ? (a, b) => compareCounts(a, b) || b.total - a.total
    : (a, b) => b.total - a.total || compareCounts(a, b);

  const leaders = [];
  for (const round of heldRounds) {
    for (const s of held.filter(x => x.round === round)) {
      const teamPoints = new Map();
      for (const e of s.entries) {
        const row = driverRow(e.id);
        row.team = e.team !== 'Unknown' ? e.team : row.team;
        const result = { session: s.key, round, isSprint: s.isSprint, position: e.position, status: e.classified ? 'FINISHED' : e.status, points: e.points, team: e.team };
        row.results.push(result);
        if (!s.isSprint && isScoring(e)) {
          for (const r of e.team === 'Unknown' ? [row] : [row, teamRow(e.team)]) {
            r.finishes[e.position] = (r.finishes[e.position] || 0) + 1;
            if (e.position === 1) r.wins++;
            if (e.position <= 3) r.podiums++;
          }
        }
        if (e.team !== 'Unknown') {
          const soFar = teamPoints.get(e.team) || 0;
          teamPoints.set(e.team, rules.teamCars === 'best' ? Math.max(soFar, e.points) : round2(soFar + e.points));
        }
      }
      for (const [name, points] of teamPoints) teamRow(name).results.push({ session: s.key, round, points });
    }
    for (const row of drivers.values()) {
      // Sprint and race of one weekend count as one result towards "best N"
      const limit = rules.bestResults;
      let results = row.results;
      if (limit) {
        const perRound = new Map();
        for (const r of row.results) perRound.set(r.round, (perRound.get(r.round) || 0) + r.points);
        results = [...perRound.values()].map(points => ({ points }));
      }
      row.total = round2(sumBest(results, limit) + row.adjust);
    }
    for (const row of teams.values()) row.total = round2(sumBest(row.results, 0) + row.adjust);
    for (const table of [drivers, teams]) {
      for (const row of table.values()) {
        while (row.history.length < heldRounds.indexOf(round)) row.history.push(0);
        row.history.push(row.total);
      }
    }
    leaders.push({
      round,
      driver: [...drivers.values()].sort(compare)[0]?.id || null,
      team: [...teams.values()].sort(compare)[0]?.id || null
    });
  }
  return {
    heldRounds, leaders,
    drivers: [...drivers.values()].filter(r => r.results.length || r.adjust).sort(compare),
    teams: [...teams.values()].sort(compare)
  };
}

/** First round after which nobody could catch the champion. Only meaningful for a plain points title. */
function findDecider(tables, sessions, scenario, finalKey) {
  const { rules } = scenario;
  const rows = tables.drivers;
  if (rules.decidedBy !== 'points' || rules.bestResults || rows.length < 2) return null;
  for (let i = 0; i < tables.heldRounds.length; i++) {
    const round = tables.heldRounds[i];
    const left = sessions.filter(s => s.round > round && !s.cancelled).reduce((sum, s) => sum + maxFor(s, rules, finalKey), 0);
    const rival = Math.max(...rows.slice(1).map(r => r.history[i] || 0));
    if ((rows[0].history[i] || 0) - rival > left) return round;
  }
  return null;
}

/**
 * Play the season with all changes applied.
 * @param quick skip the parts only the screen needs (used by the title odds)
 */
export function runScenario(base, scenario, quick = false) {
  const { rules, sim } = scenario;
  const isEraRules = !rulesDiffer(rules, base.year);
  const originals = new Map(base.sessions.map(s => [s.key, s]));

  // Who drives for whom, for hand-made results of drivers who weren't in that race
  const latestTeam = new Map([...base.drivers.values()].map(d => [d.id, d.team]));
  const lastRace = [...base.sessions].reverse().find(s => s.hasRun && !s.isSprint) || [...base.sessions].reverse().find(s => s.hasRun);

  let sessions = base.sessions.map(s => {
    const edit = scenario.races[s.key];
    const teamOf = new Map(s.entries.map(e => [e.id, e.team]));
    const entries = edit?.order
      ? sortByStatus(edit.order.filter(e => base.drivers.has(e.id)).map(e => ({ ...e, team: teamOf.get(e.id) || latestTeam.get(e.id) || 'Unknown' })))
      : s.entries.map(e => ({ ...e }));
    return {
      ...s, entries, grid: [...s.grid],
      fastest: edit && edit.fastest !== undefined ? edit.fastest : s.fastest,
      cancelled: Boolean(edit?.cancelled), weight: edit?.weight ?? 1,
      isManual: Boolean(edit?.order), isSimulated: false
    };
  });

  if (sim.mode !== 'off') {
    sessions = simulate(sessions, sim, lastRace?.entries || [], createRandom(sim.seed * 7919 + base.year));
  }
  // Changes below edit entries in place, so work on copies. `start` is what the race editor shows.
  for (const s of sessions) {
    s.start = { order: s.entries.map(({ id, status, classified }) => ({ id, status, ...(classified ? { classified } : {}) })), fastest: s.fastest };
    s.entries = s.entries.map(e => ({ ...e }));
  }

  for (const change of scenario.changes) {
    if (change.type === 'points') continue;
    for (const s of sessions) applyChange(change, s, base);
  }

  const isOn = s => !s.cancelled;
  const finalKey = [...sessions].reverse().find(s => !s.isSprint && isOn(s))?.key || '';
  for (const s of sessions) scoreSession(s, originals.get(s.key), rules, isEraRules, finalKey);

  const tables = buildTables(base, sessions, scenario);
  if (quick) return tables;

  const isFinished = sessions.some(isOn) && sessions.every(s => s.cancelled || s.entries.length);
  return {
    ...tables, sessions, isFinished, finalKey,
    byKey: new Map(sessions.map(s => [s.key, s])),
    decidedRound: isFinished || tables.heldRounds.length ? findDecider(tables, sessions, scenario, finalKey) : null
  };
}

// Finishing places a driver's form may differ from what past races say. Of 0 to 3, this came closest to
// the real champions of 2010 to 2026: drivers given more than 80% won the title 98% of the time.
export const FORM_DRIFT = 1;

/**
 * Share of simulated seasons each driver and team wins, and the points most of those seasons give them.
 * Runs a slice at a time to keep the page responsive.
 */
export async function runTitleOdds(base, scenario, { runs = 1000, onProgress, isCancelled } = {}) {
  const drivers = new Map();
  const teams = new Map();
  const totals = { drivers: new Map(), teams: new Map() };
  let done = 0;
  while (done < runs) {
    const until = performance.now() + 40;
    while (done < runs && performance.now() < until) {
      const result = runScenario(base, { ...scenario, sim: { ...scenario.sim, mode: 'random', drift: FORM_DRIFT, seed: done + 1 } }, true);
      const [d, t] = [result.drivers[0]?.id, result.teams[0]?.id];
      if (d) drivers.set(d, (drivers.get(d) || 0) + 1);
      if (t) teams.set(t, (teams.get(t) || 0) + 1);
      for (const kind of ['drivers', 'teams']) for (const r of result[kind]) {
        if (!totals[kind].has(r.id)) totals[kind].set(r.id, []);
        totals[kind].get(r.id).push(r.total);
      }
      done++;
    }
    onProgress?.(done / runs);
    await new Promise(resolve => setTimeout(resolve));
    if (isCancelled?.()) return null;
  }
  const toShare = (map, all) => [...map].map(([id, n]) => {
    const points = all.get(id).sort((a, b) => a - b);
    return { id, share: n / runs, low: points[Math.floor(points.length * 0.1)], high: points[Math.floor(points.length * 0.9)] };
  }).sort((a, b) => b.share - a.share);
  return { runs, drivers: toShare(drivers, totals.drivers), teams: toShare(teams, totals.teams) };
}
