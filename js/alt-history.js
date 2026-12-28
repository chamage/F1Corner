// =============================================
// PITCORNER — What If
// Screen for building an alternative season. The maths lives in whatif-engine.js;
// this file keeps the user's versions, draws them, and handles input.
// Every change applies and saves straight away; Undo replaces a Save button.
// =============================================

import { ask } from './ask.js';
import { dbGet, dbSet } from './db.js';
import { isHidden } from './spoilers.js';
import { getSeasonData, computeStandingsFromSeason } from './season-data.js';
import { renderFinishingHeatmap } from './standings.js';
import { drawLineChart, withTeammateDashes } from './charts.js';
import { getTeamColor, isPast, debounce, $ } from './utils.js';
import { getMeetingSessions, getFinishingOrder, getLaps, getSessionDrivers } from './api.js';
import {
  POINTS_PRESETS, STATUSES, RACE_WEIGHTS, CUSTOM_SLOTS, getEraRules, createScenario, normalizeScenario, migrateOldScenario,
  rulesDiffer, countEdits, buildBase, realOrder, isSameAsReal, runScenario, runTitleOdds
} from './whatif-engine.js';

const CHART_PAD = 44;
const UNDO_LIMIT = 60;
const LAST = 99; // "to the end", also when more rounds are added later

let year = null;
let loadId = 0;
let base = null;       // the real season, compact
let real = null;       // the real season played through the engine: what every comparison uses
let result = null;     // the user's version
let official = null;
let store = null;      // { active, versions: [{ id, name, scenario }] }
let undoStack = [];
let redoStack = [];
let odds = null;       // null | { progress } | result of runTitleOdds
let oddsRun = 0;
let oddsFrom = null;   // { from, chaos } picked in the odds tab; null: as set under Season

const ui = { panel: 'season', view: 'standings', table: 'drivers', chart: 'yours', session: '', picked: null, extraSessions: new Map() };

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const version = () => store.versions.find(v => v.id === store.active) || store.versions[0];
const scenario = () => version().scenario;
const colourOf = team => getTeamColor(base.teams.get(team));
// The live data writes surnames in capitals ("Max VERSTAPPEN")
const tidy = name => String(name).replace(/\p{Lu}{3,}/gu, w => w[0] + w.slice(1).toLowerCase());
const nameOf = id => (base.drivers.has(id) ? tidy(base.drivers.get(id).name) : id);
const shortName = id => nameOf(id).split(' ').slice(1).join(' ') || nameOf(id);
const plural = (n, word) => `${n} ${word}${Math.abs(n) === 1 ? '' : 's'}`;
const signed = n => (n > 0 ? `+${n}` : `${n}`.replace('-', '−'));
const defaultSimStart = () => (base.isComplete ? Math.floor(base.rounds.length / 2) + 1 : Math.min(base.lastRun + 1, LAST));

// ── Loading and saving ──

export async function initAltHistory(newYear) {
  const id = ++loadId;
  const root = $('#whatif');
  if (!root) return;
  bindEvents(root);
  const isSync = newYear === year && store;
  if (!isSync) {
    year = null;
    oddsFrom = null;
    root.classList.add('is-loading');
  }
  try {
    const season = await getSeasonData(newYear);
    const newOfficial = computeStandingsFromSeason(season);
    const newBase = buildBase(season, newOfficial);
    const newStore = isSync ? store : await loadStore(newBase, Number(newYear));
    if (id !== loadId) return;

    base = newBase;
    official = newOfficial;
    real = runScenario(base, createScenario(base.year));
    if (!isSync) {
      store = newStore;
      undoStack = [];
      redoStack = [];
      Object.assign(ui, { session: '', picked: null, extraSessions: new Map() });
    }
    year = newYear;
    root.classList.remove('is-loading');
    refresh();
  } catch (err) {
    if (id !== loadId) return;
    console.error('[What If] Could not load the season:', err);
    $('#wi-verdict').innerHTML = '<p class="wi-headline">This season could not be loaded.</p><p class="wi-detail">Reload the page to try again.</p>';
  }
}

const storeKey = y => `althistory_v2_${y}`; // clearing the cache keeps keys starting with althistory_

async function loadStore(forBase, y) {
  const saved = await dbGet('compiled_races', storeKey(y));
  const versions = (Array.isArray(saved?.versions) ? saved.versions : [])
    .map((v, i) => ({ id: String(v.id || i + 1), name: String(v.name || 'My version').slice(0, 40), scenario: normalizeScenario(v.scenario, y) }));
  if (versions.length) return { active: String(saved.active), versions };

  const [oldMods, oldSettings] = await Promise.all([
    dbGet('compiled_races', `althistory_mods_${y}`), dbGet('compiled_races', `althistory_settings_${y}`)
  ]);
  return { active: '1', versions: [{ id: '1', name: 'My version', scenario: migrateOldScenario(forBase, y, oldMods, oldSettings) }] };
}

const writeStore = debounce((key, data) => dbSet('compiled_races', key, data), 250);
const save = () => writeStore(storeKey(base.year), structuredClone(store));

/** All edits go through here: remember the old state, change, recalculate, save. */
function edit(mutate) {
  const before = structuredClone(scenario());
  mutate(scenario());
  for (const [key, race] of Object.entries(scenario().races)) {
    const session = base.sessions.find(s => s.key === key);
    const isEmpty = !race.order && !race.cancelled && race.weight === 1 && race.fastest === undefined;
    if (isEmpty || (session && isSameAsReal(session, race))) delete scenario().races[key];
  }
  undoStack.push(before);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack = [];
  save();
  refresh();
}

function timeTravel(from, to) {
  if (!from.length) return;
  to.push(structuredClone(scenario()));
  version().scenario = from.pop();
  save();
  refresh();
}

function switchVersion(id) {
  store.active = id;
  undoStack = [];
  redoStack = [];
  save();
  refresh();
}

function addVersion(copy) {
  const id = String(Math.max(0, ...store.versions.map(v => Number(v.id) || 0)) + 1);
  store.versions.push({
    id,
    name: copy ? `${version().name} copy`.slice(0, 40) : `Version ${store.versions.length + 1}`,
    scenario: copy ? structuredClone(scenario()) : createScenario(base.year)
  });
  switchVersion(id);
}

// ── Drawing ──

function refresh() {
  if (!base || !store) return;
  result = runScenario(base, scenario());
  odds = null;
  oddsRun++;
  render();
}

function render() {
  const root = $('#whatif');
  // Panels are redrawn as a whole; put the keyboard focus back where it was
  const focusKey = root.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  renderHead();
  renderVerdict();
  renderStrip();
  renderPanel();
  renderResults();
  if (focusKey) root.querySelector(`[data-f="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

const option = (value, label, selected) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`;
const select = (f, label, options, selected, extra = '') =>
  `<select class="wi-select" data-f="${f}" aria-label="${esc(label)}" ${extra}>${options.map(([v, l]) => option(v, l, selected)).join('')}</select>`;
const button = (act, label, cls = 'wi-btn', extra = '') => `<button type="button" class="${cls}" data-act="${act}" data-f="${act}" ${extra}>${label}</button>`;
const segmented = (act, items, active, label) => `<div class="wi-seg" role="group" aria-label="${label}">${items.map(([v, l]) =>
  `<button type="button" data-act="${act}" data-v="${v}" data-f="${act}-${v}" aria-pressed="${v === active}">${l}</button>`).join('')}</div>`;

function renderHead() {
  const edits = countEdits(scenario(), base.year);
  const many = store.versions.length > 1;
  $('#wi-head').innerHTML = `
    <div class="wi-version">
      <input class="wi-name" data-f="name" value="${esc(version().name)}" maxlength="40" aria-label="Name of this version">
      ${many ? select('version', 'Open another version', [['', `Open (${store.versions.length})`], ...store.versions.filter(v => v !== version()).map(v => [v.id, v.name])], '') : ''}
      ${button('new', 'New')}
      ${button('copy', 'Duplicate')}
      ${many ? button('delete', 'Delete') : ''}
    </div>
    <div class="wi-history">
      ${button('undo', '<i class="ic ic-undo" aria-hidden="true"></i> Undo', 'wi-btn', undoStack.length ? '' : 'disabled')}
      ${button('redo', '<i class="ic ic-redo" aria-hidden="true"></i> Redo', 'wi-btn', redoStack.length ? '' : 'disabled')}
      ${button('reset', 'Start over', 'wi-btn', edits ? '' : 'disabled')}
    </div>`;
}

const gapText = (tables, byWins) => {
  const [a, b] = tables;
  if (!b) return '';
  if (byWins && a.wins !== b.wins) return `${plural(a.wins, 'win')} to ${b.wins}`;
  const gap = Math.round((a.total - b.total) * 100) / 100;
  if (gap === 0) return `level on points with ${a.name === a.team ? b.name : shortName(b.id)}`;
  return `${plural(gap, 'point')} ahead of ${a.name === a.team ? b.name : shortName(b.id)}`;
};

function renderVerdict() {
  const el = $('#wi-verdict');
  const [champ] = result.drivers;
  const [realChamp] = real.drivers;
  const edits = countEdits(scenario(), base.year);
  if (!champ) {
    el.innerHTML = `<p class="wi-headline">${edits ? 'No races left in this version.' : 'No results yet this season.'}</p>
      <p class="wi-detail">${edits ? 'Undo a change to bring some back.' : 'Come back after the first race.'}</p>`;
    $('#wi-ideas').innerHTML = '';
    return;
  }
  const byWins = scenario().rules.decidedBy === 'wins';
  const name = `<strong>${esc(nameOf(champ.id))}</strong>`;
  const isDone = result.isFinished;
  let headline;
  if (!edits) headline = isDone ? `${name} won the ${base.year} title` : `${name} leads the ${base.year} season`;
  else if (champ.id === realChamp?.id) headline = isDone ? `${name} is still champion` : `${name} still leads`;
  else headline = isDone ? `${name} is champion instead of ${esc(nameOf(realChamp?.id))}` : `${name} leads instead of ${esc(nameOf(realChamp?.id))}`;

  const team = result.teams[0];
  const realTeam = real.teams[0];
  const changedWinners = result.sessions.filter(s => !s.isSprint && winnerOf(s) !== winnerOf(real.byKey.get(s.key))).length;
  const facts = [
    ['Drivers', `${esc(gapText(result.drivers, byWins))}`, edits ? gapText(real.drivers, false) : ''],
    team && ['Teams', `${esc(team.name)}, ${esc(gapText(result.teams, byWins))}`, edits && realTeam ? (realTeam.id !== team.id ? realTeam.name : gapText(real.teams, false)) : ''],
    result.decidedRound && ['Title decided', `Round ${result.decidedRound}, ${esc(base.rounds[result.decidedRound - 1]?.name)}`, edits && real.decidedRound && real.decidedRound !== result.decidedRound ? `round ${real.decidedRound}` : ''],
    edits && ['Different winner', plural(changedWinners, 'race'), '']
  ].filter(Boolean).map(([k, v, was]) => [k, v, v.toLowerCase().includes(esc(was).toLowerCase()) ? '' : was]);

  el.style.setProperty('--team', colourOf(champ.team));
  el.innerHTML = `
    <p class="wi-headline">${headline}</p>
    <dl class="wi-facts">${facts.map(([k, v, was]) => `<div><dt>${k}</dt><dd>${v}${was ? `<small>Really: ${esc(was)}</small>` : ''}</dd></div>`).join('')}</dl>`;

  $('#wi-ideas').innerHTML = edits ? '' : `<span>Try one:</span>${ideas().map(([label], i) =>
    `<button type="button" class="wi-chip" data-act="idea" data-v="${i}">${esc(label)}</button>`).join('')}`;
}

/** Ready-made scenarios built from this season's own cast. */
function ideas() {
  const [first, second] = real.drivers;
  const era = getEraRules(base.year);
  const half = Math.floor(base.rounds.length / 2) + 1;
  return [
    second && [`${shortName(first.id)} and ${shortName(second.id)} swap cars`, s => s.changes.push(newChange('swap'))],
    ['Nobody retires', s => s.changes.push(newChange('nodnf'))],
    base.hasGrids && ['Qualifying decides every race', s => s.changes.push(newChange('grid'))],
    [`${shortName(first.id)} misses the first five races`, s => s.changes.push({ ...newChange('out'), to: 5 })],
    ['Most wins takes the title', s => { s.rules.decidedBy = 'wins'; }],
    era.points === 'modern' && ['Points from the 1990s', s => { s.rules.points = 'retro'; }],
    base.isComplete && base.rounds.length > 3 && [`Replay everything from round ${half}`, s => { s.sim = { mode: 'random', from: half, chaos: 2, seed: newSeed() }; }]
  ].filter(Boolean);
}

const newSeed = () => 1 + Math.floor(Math.random() * 1e6);
const winnerOf = s => { const e = s?.entries[0]; return e && !s.cancelled && (e.status === 'FINISHED' || e.classified) ? e.id : null; };

function renderStrip() {
  const open = ui.panel === 'race' ? base.sessions.find(s => s.key === ui.session)?.round : null;
  const strip = $('#wi-strip');
  const scroll = strip.scrollLeft;
  strip.innerHTML = base.rounds.map(r => {
    const key = r.race || r.sprint;
    const s = result.byKey.get(key);
    const winner = winnerOf(s);
    const realWinner = winnerOf(real.byKey.get(key));
    const isEdited = Boolean(scenario().races[r.race] || scenario().races[r.sprint]);
    const isChanged = winner !== realWinner;
    const state = s.cancelled ? 'cancelled' : (winner ? `won by ${nameOf(winner)}${isChanged && realWinner ? `, really ${nameOf(realWinner)}` : ''}` : 'not run yet');
    const team = winner && s.entries[0].team;
    return `<button type="button" class="wi-round${isChanged ? ' is-changed' : ''}${s.cancelled ? ' is-off' : ''}${s.isSimulated ? ' is-sim' : ''}"
      style="--team:${team ? colourOf(team) : 'var(--line)'}" data-act="round" data-v="${r.round}" data-f="round-${r.round}"
      aria-pressed="${open === r.round}" aria-label="Round ${r.round}, ${esc(r.name)}, ${esc(state)}${isEdited ? ', edited by you' : ''}" title="${esc(r.name)}: ${esc(state)}">
      <span class="wi-round-no">${r.round}${isEdited ? '<i class="ic ic-edit" aria-hidden="true"></i>' : ''}</span>
      <span class="wi-round-win">${s.cancelled ? '—' : esc(winner || '·')}</span>
      <span class="wi-round-name">${esc(r.name)}</span>
    </button>`;
  }).join('');
  strip.scrollLeft = scroll;
}

// ── Left: what to change ──

function renderPanel() {
  const { changes, races, rules, sim } = scenario();
  const count = n => (n ? ` <b>${n}</b>` : '');
  $('#wi-panel-tabs').innerHTML = segmented('panel', [
    ['season', `Season${count(changes.length + (sim.mode !== 'off' ? 1 : 0))}`],
    ['race', `Single race${count(Object.keys(races).length)}`],
    ['rules', `Rules${rulesDiffer(rules, base.year) ? ' <b>•</b>' : ''}`]
  ], ui.panel, 'What to change');
  $('#wi-panel').innerHTML = { season: seasonPanel, race: racePanel, rules: rulesPanel }[ui.panel]();
}

const driverOptions = () => [...real.drivers.map(d => d.id), ...[...base.drivers.keys()].filter(id => !real.drivers.some(d => d.id === id))].map(id => [`d:${id}`, nameOf(id)]);
const teamOptions = () => real.teams.map(t => [`t:${t.id}`, t.name]);

function targetSelect(f, change, field, { teams = true, all = false } = {}) {
  const group = (label, list) => `<optgroup label="${label}">${list.map(([v, l]) => option(v, l, change[field])).join('')}</optgroup>`;
  return `<select class="wi-select" data-f="${f}-${field}" aria-label="Who">
    ${all ? option('all', 'Everyone', change[field]) : ''}${group('Drivers', driverOptions())}${teams ? group('Teams', teamOptions()) : ''}</select>`;
}

function newChange(type) {
  const [first, second] = real.drivers;
  const change = { type, target: first ? `d:${first.id}` : '', other: second ? `d:${second.id}` : '', keep: 'car', amount: 1, from: 1, to: LAST, off: false };
  if (type === 'ahead') [change.target, change.other] = [change.other, change.target];
  if (type === 'shift' && second) change.target = `d:${second.id}`;
  if (type === 'nodnf') change.target = 'all';
  if (type === 'points') change.amount = -25;
  if (type === 'cancel') change.from = Math.max(1, base.rounds.length - 2);
  return change;
}

const CHANGE_LABELS = {
  out: ['sitout', 'Miss races', 'A driver or team sits out'],
  swap: ['swap', 'Swap cars', 'Two drivers trade seats'],
  shift: ['updown', 'Faster or slower', 'Gain or lose places each race'],
  ahead: ['compare', 'Team orders', 'One driver always lets another by'],
  nodnf: ['wrench', 'No retirements', 'Broken cars finish after all'],
  grid: ['list', 'Grid order', 'Qualifying decides the race'],
  cancel: ['ban', 'Cancel races', 'Take rounds off the calendar'],
  points: ['gavel', 'Points penalty', 'Add or remove points']
};

function changeCard(c, i) {
  const f = `c${i}`;
  const sentence = {
    out: () => `${targetSelect(f, c, 'target')} <span>does not race</span>`,
    swap: () => `${targetSelect(f, c, 'target', { teams: false })} <span>and</span> ${targetSelect(f, c, 'other', { teams: false })} <span>swap cars. Results follow</span>
      ${select(`${f}-keep`, 'Results follow', [['car', 'the car'], ['driver', 'the driver']], c.keep)}`,
    ahead: () => `${targetSelect(f, c, 'target', { teams: false })} <span>always finishes ahead of</span> ${targetSelect(f, c, 'other', { teams: false })}`,
    shift: () => `${targetSelect(f, c, 'target')} <span>finishes</span> ${select(`${f}-amount`, 'Places', [10, 5, 4, 3, 2, 1, -1, -2, -3, -4, -5, -10].map(n => [n, `${plural(Math.abs(n), 'place')} ${n > 0 ? 'higher' : 'lower'}`]), c.amount)}`,
    nodnf: () => `${targetSelect(f, c, 'target', { all: true })} <span>never retires; stopped cars finish where they ${base.hasGrids ? 'started' : 'usually do'}</span>`,
    grid: () => '<span>Races finish in qualifying order</span>',
    cancel: () => '<span>These rounds are cancelled</span>',
    points: () => `${targetSelect(f, c, 'target')} <span>gets</span> <input class="wi-number" type="number" step="1" min="-500" max="500" data-f="${f}-amount" value="${c.amount}" aria-label="Points, negative to remove"> <span>points</span>`
  }[c.type]();
  const rounds = base.rounds.map(r => [r.round, `${r.round} ${r.name}`]);
  const range = c.type === 'points' ? '' : `<div class="wi-range"><span>Rounds</span>
    ${select(`${f}-from`, 'From round', rounds, Math.min(c.from, base.rounds.length))} <span>to</span>
    ${select(`${f}-to`, 'To round', rounds.map(([v, l], n) => [n === rounds.length - 1 ? LAST : v, l]), c.to >= base.rounds.length ? LAST : c.to)}</div>`;
  return `<li class="wi-change${c.off ? ' is-off' : ''}">
    <div class="wi-sentence">${sentence}</div>${range}
    <div class="wi-change-actions">
      <button type="button" class="wi-link" data-act="toggle-change" data-v="${i}" data-f="${f}-off">${c.off ? 'Turn on' : 'Turn off'}</button>
      <button type="button" class="wi-link" data-act="remove-change" data-v="${i}">Remove</button>
    </div></li>`;
}

function seasonPanel() {
  const { changes, sim } = scenario();
  const isRunning = !base.isComplete;
  return `
    ${changes.length ? `<ol class="wi-changes">${changes.map(changeCard).join('')}</ol>${changes.length > 1 ? '<p class="wi-note">Applied from top to bottom.</p>' : ''}` : ''}
    <h4>${changes.length ? 'Add another change' : 'Add a change'}</h4>
    <div class="wi-add">${Object.entries(CHANGE_LABELS).filter(([type]) => type !== 'grid' || base.hasGrids).map(([type, [icon, title, text]]) =>
    `<button type="button" data-act="add-change" data-v="${type}" data-f="add-${type}"><i class="ic ic-${icon}" aria-hidden="true"></i><span><strong>${title}</strong><small>${text}</small></span></button>`).join('')}</div>
    <h4>${isRunning ? 'Play the remaining races' : 'Replay part of the season'}</h4>
    <div class="wi-field"><label for="wi-sim-mode">How</label>
      ${select('sim-mode', 'How to simulate', [['off', isRunning ? 'Leave them open' : 'Keep the real results'], ['random', 'Random, based on form'], ['form', 'Everyone finishes on form'], ['repeat', 'Repeat the last race']], sim.mode, 'id="wi-sim-mode"')}</div>
    ${sim.mode === 'off' ? '' : `
      <div class="wi-field"><label for="wi-sim-from">From</label>
        ${select('sim-from', 'From round', base.rounds.map(r => [r.round, `Round ${r.round}, ${r.name}`]), Math.min(sim.from, base.rounds.length), 'id="wi-sim-from"')}</div>
      ${sim.mode !== 'random' ? '' : `
        <div class="wi-field"><label for="wi-sim-chaos">Surprises</label>
          ${select('sim-chaos', 'How many surprises', [[1, 'Few'], [2, 'Some'], [3, 'Many']], sim.chaos, 'id="wi-sim-chaos"')}</div>
        ${button('reroll', '<i class="ic ic-dice" aria-hidden="true"></i> Roll again', 'wi-btn wi-primary')}`}
      <p class="wi-note">Form comes from the races before that round${sim.from <= 1 ? ' (here: the whole season)' : ''}. Races you edited yourself stay as they are.</p>`}`;
}

function racePanel() {
  const session = base.sessions.find(s => s.key === ui.session);
  if (!session) return '<p class="wi-empty">Pick a round in the strip above to change its result.</p>';
  const round = base.rounds[session.round - 1];
  const now = result.byKey.get(session.key);
  const own = scenario().races[session.key];
  const order = now.start.order;
  const finalById = new Map(now.entries.map((e, i) => [e.id, { ...e, place: i + 1 }]));
  const isMoved = order.length && order.map(e => e.id).join() !== now.entries.map(e => e.id).join();
  const absent = [...base.drivers.keys()].filter(id => !order.some(e => e.id === id));
  const extra = ui.extraSessions.get(session.meeting) || [];

  const fill = select('race-fill', 'Set the order from', [
    ['', 'Set the order from…'],
    ...(session.hasRun ? [['real', 'Real result']] : []),
    ...(session.grid.length ? [['grid', 'Starting order']] : []),
    ['previous', 'Previous race'],
    ...(order.length ? [['reverse', 'Upside down'], ['shuffle', 'Shuffle']] : []),
    ...extra.map(s => [`s:${s.session_key}`, s.session_name])
  ], '');

  return `
    <div class="wi-race-head">
      <button type="button" class="wi-icon" data-act="step" data-v="-1" data-f="step-prev" aria-label="Previous round" ${session.round === 1 ? 'disabled' : ''}><i class="ic ic-prev" aria-hidden="true"></i></button>
      <h4>Round ${session.round}, ${esc(session.name)}</h4>
      <button type="button" class="wi-icon" data-act="step" data-v="1" data-f="step-next" aria-label="Next round" ${session.round === base.rounds.length ? 'disabled' : ''}><i class="ic ic-next" aria-hidden="true"></i></button>
    </div>
    ${round.sprint && round.race ? segmented('session', [[round.race, 'Grand Prix'], [round.sprint, 'Sprint']], session.key, 'Session') : ''}
    <div class="wi-race-tools">
      ${fill}
      ${select('race-weight', 'Points for this race', RACE_WEIGHTS.map(w => [w, w === 1 ? 'Normal points' : `${w === 0.5 ? 'Half' : `${w}×`} points`]), now.weight)}
      ${session.isSprint || !order.length ? '' : select('race-fastest', 'Fastest lap', [['', 'No fastest lap'], ...order.map(e => [e.id, `Fastest lap: ${shortName(e.id)}`])], now.start.fastest || '')}
      <label class="wi-check"><input type="checkbox" data-f="race-cancelled" ${own?.cancelled ? 'checked' : ''}> Cancelled</label>
    </div>
    ${order.length ? `
      <ol class="wi-order" id="wi-order">${order.map((e, i) => {
    const final = finalById.get(e.id);
    const team = final?.team || base.drivers.get(e.id)?.team;
    return `<li class="wi-car${e.status === 'FINISHED' || e.classified ? '' : ' is-out'}" data-i="${i}" style="--team:${colourOf(team)}">
          <span class="wi-grip" aria-hidden="true"><i class="ic ic-grip" aria-hidden="true"></i></span>
          <span class="wi-pos">${i + 1}</span>
          <span class="wi-who"><span class="wi-first">${esc(nameOf(e.id).slice(0, -shortName(e.id).length))}</span><strong>${esc(shortName(e.id))}</strong></span>
          <span class="wi-pts" title="Points in your version">${now.cancelled || !final ? '–' : final.points}</span>
          <select class="wi-select wi-status" data-f="status-${i}" aria-label="Result of ${esc(nameOf(e.id))}">${STATUSES.map(s => option(s, { FINISHED: 'Finished', DNF: 'Retired', DNS: 'No start', DSQ: 'Disqualified' }[s], e.status)).join('')}</select>
          <span class="wi-steps">
            <button type="button" data-act="up" data-v="${i}" data-f="up-${i}" aria-label="Move ${esc(nameOf(e.id))} up" ${i === 0 ? 'disabled' : ''}><i class="ic ic-chevup" aria-hidden="true"></i></button>
            <button type="button" data-act="down" data-v="${i}" data-f="down-${i}" aria-label="Move ${esc(nameOf(e.id))} down" ${i === order.length - 1 ? 'disabled' : ''}><i class="ic ic-chevdown" aria-hidden="true"></i></button>
          </span></li>`;
  }).join('')}</ol>
      ${isMoved ? '<p class="wi-note">Your season changes alter this order further. The points shown include them.</p>' : ''}
      ${absent.length ? select('race-add', 'Add a driver', [['', 'Add a driver…'], ...absent.map(id => [id, nameOf(id)])], '') : ''}`
    : '<p class="wi-empty">This race has not been run yet. Set the order from another race, or play the remaining races under Season.</p>'}
    ${own ? button('race-reset', 'Undo changes to this session') : ''}`;
}

function rulesPanel() {
  const { rules } = scenario();
  const field = (id, label, control) => `<div class="wi-field"><label for="wi-${id}">${label}</label>${control}</div>`;
  const pick = (id, label, options) => field(id, label, select(id, label, options, rules[id.slice(5)], `id="wi-${id}"`));
  const presetNames = { modern: 'Since 2010', classic: '2003 to 2009', retro: '1991 to 2002', sixties: '1961 to 1990', fifties: '1950s', everyone: 'Top 20 score', winner: 'Only the winner' };
  return `
    ${pick('rule-decidedBy', 'Champion has', [['points', 'Most points'], ['wins', 'Most wins']])}
    ${pick('rule-points', 'Race points', [...Object.entries(POINTS_PRESETS).map(([k, p]) => [k, `${presetNames[k]} (${p.slice(0, 3).join('-')}${p.length > 3 ? '…' : ''})`]), ['custom', 'My own']])}
    ${rules.points === 'custom' ? `<div class="wi-custom">${Array.from({ length: CUSTOM_SLOTS }, (_, i) =>
    `<label>P${i + 1}<input class="wi-number" type="number" min="0" max="1000" data-f="custom-${i}" value="${rules.custom[i] || 0}"></label>`).join('')}</div>` : ''}
    ${pick('rule-sprint', 'Sprint points', [['modern', 'Top 8 (8-7-6…)'], ['original', 'Top 3 (3-2-1)'], ['gp', 'Same as a race'], ['none', 'None']])}
    ${pick('rule-fastestLap', 'Fastest lap', [['off', 'No point'], ['top10', '1 point in the top 10'], ['any', '1 point for any finisher']])}
    ${!base.hasGrids ? '' : pick('rule-pole', 'Pole position', [[0, 'No points'], [1, '1 point'], [2, '2 points'], [3, '3 points'], [5, '5 points']])}
    ${pick('rule-bestResults', 'Results that count', [[0, 'All rounds'], ...Array.from({ length: Math.max(rules.bestResults, base.rounds.length - 1) }, (_, i) => i + 1).reverse().filter(n => n >= 3).map(n => [n, `Best ${n} per driver`])])}
    ${pick('rule-teamCars', 'Teams score with', [['all', 'Every car'], ['best', 'Their best car']])}
    ${field('rule-doubleFinal', 'Last race', select('rule-doubleFinal', 'Last race', [[0, 'Normal points'], [1, 'Double points']], rules.doubleFinal ? 1 : 0, 'id="wi-rule-doubleFinal"'))}
    ${rulesDiffer(rules, base.year) ? button('rules-reset', `Back to the ${base.year} rules`) : `<p class="wi-note">These are the ${base.year} rules.</p>`}`;
}

// ── Right: what happens ──

function renderResults() {
  $('#wi-view-tabs').innerHTML = segmented('view', [['standings', 'Standings'], ['chart', 'Points chart'], ['finishes', 'Finishes'], ['odds', 'Title odds']], ui.view, 'Result view')
    + segmented('table', [['drivers', 'Drivers'], ['teams', 'Teams']], ui.table, 'Drivers or teams');
  const isChart = ui.view === 'chart';
  $('#wi-chart').hidden = !isChart;
  $('#wi-view').hidden = isChart;
  if (isChart) drawChart();
  else if (ui.view === 'finishes') renderFinishes();
  else $('#wi-view').innerHTML = ui.view === 'odds' ? oddsView() : standingsView();
}

function standingsView() {
  const isTeams = ui.table === 'teams';
  const rows = result[ui.table];
  const realRows = new Map(real[ui.table].map((r, i) => [r.id, { ...r, place: i + 1 }]));
  const hasEdits = countEdits(scenario(), base.year) > 0;
  if (!rows.length) return '<p class="wi-empty">Nobody has scored in this version.</p>';
  const move = n => (n > 0 ? `<span class="wi-up" aria-label="up ${n}">▲${n}</span>` : n < 0 ? `<span class="wi-down" aria-label="down ${-n}">▼${-n}</span>` : '');
  const gone = hasEdits ? [...realRows.values()].filter(r => !rows.some(x => x.id === r.id)) : [];
  const theirs = official.drivers[0];
  const isOfficialDifferent = theirs && real.drivers[0] && (theirs.name_acronym !== real.drivers[0].id || Math.abs(theirs.points - real.drivers[0].total) > 0.001);
  return `<table class="wi-table">
    <thead><tr><th>Pos</th>${hasEdits ? '<th><span class="wi-sr">Places gained</span></th>' : ''}<th>${isTeams ? 'Team' : 'Driver'}</th><th class="wi-wide">Wins</th><th class="wi-wide">Podiums</th><th>Points</th>${hasEdits ? '<th>Change</th>' : ''}</tr></thead>
    <tbody>${rows.map((r, i) => {
    const was = realRows.get(r.id);
    const diff = Math.round((r.total - (was?.total || 0)) * 100) / 100;
    return `<tr style="--team:${colourOf(r.team)}">
        <td class="wi-place">${i + 1}</td>${hasEdits ? `<td class="wi-move">${was ? move(was.place - i - 1) : 'New'}</td>` : ''}
        <td class="wi-cell-name"><strong>${esc(isTeams ? r.name : nameOf(r.id))}</strong>${isTeams ? '' : `<small>${esc(r.team)}</small>`}</td>
        <td class="wi-wide">${r.wins}</td><td class="wi-wide">${r.podiums}</td><td class="wi-total">${r.total}</td>
        ${hasEdits ? `<td class="${diff > 0 ? 'wi-up' : diff < 0 ? 'wi-down' : 'wi-same'}">${diff ? signed(diff) : '0'}</td>` : ''}</tr>`;
  }).join('')}</tbody></table>
  ${gone.length ? `<p class="wi-note">Not in this version: ${esc(gone.map(r => (isTeams ? r.name : nameOf(r.id))).join(', '))}.</p>` : ''}
  ${isOfficialDifferent && !isTeams ? `<p class="wi-note">In ${base.year} only part of each driver's results counted, in a way this page does not fully copy. The official champion was ${esc(theirs.full_name)} with ${theirs.points} points; comparisons here use the sum shown without changes.</p>` : ''}`;
}

function renderFinishes() {
  // Reuse the standings heatmap. Its row clicks open real-season profiles, so take only the markup.
  const colour = team => base.teams.get(team);
  const box = document.createElement('div');
  renderFinishingHeatmap({
    drivers: result.drivers.map(d => ({
      name_acronym: d.id, full_name: nameOf(d.id), team_name: d.team, team_colour: colour(d.team),
      allResults: d.results.map(r => ({ position: r.position, status: r.status, isSprint: r.isSprint, team_name: r.team }))
    })),
    constructors: result.teams.map(t => ({ team_name: t.id, team_colour: colour(t.id) }))
  }, box, ui.table === 'teams' ? 'constructors' : 'drivers');
  $('#wi-view').innerHTML = box.innerHTML;
}

function oddsView() {
  const { from, chaos } = oddsSim();
  const intro = `<p class="wi-odds-intro">Plays the rest of the season 1,000 times, with your changes and rules, and counts who wins the title.</p>
    <div class="wi-odds-set">
      <label>Start from ${select('odds-from', 'Play from round', base.rounds.filter(r => r.round <= base.lastRun + 1).map(r => [r.round, `Round ${r.round}, ${r.name}`]), from)}</label>
      <label>Surprises ${select('odds-chaos', 'How many surprises', [[1, 'Few'], [2, 'Some'], [3, 'Many']], chaos)}</label>
    </div>`;
  if (!odds) return `${intro}${button('odds', 'Run 1,000 seasons', 'wi-btn wi-primary', base.lastRun ? '' : 'disabled')}`;
  if (odds.progress !== undefined) return `${intro}<progress class="wi-progress" max="1" value="${odds.progress}">${Math.round(odds.progress * 100)}%</progress>`;
  const rows = odds[ui.table];
  return `${intro}<ul class="wi-odds">${rows.map(({ id, share }) => {
    const team = ui.table === 'teams' ? id : base.drivers.get(id)?.team;
    return `<li style="--team:${colourOf(team)};--share:${share}"><strong>${esc(ui.table === 'teams' ? id : nameOf(id))}</strong><span class="wi-bar"></span><b>${share < 0.01 ? '&lt;1' : Math.round(share * 100)}%</b></li>`;
  }).join('')}</ul><p class="wi-note">Based only on finishing positions and retirements, so treat it as a rough guess.</p>`;
}

/** Where the odds start: what was picked in the tab, or what the version itself simulates */
function oddsSim() {
  const { sim } = scenario();
  const from = oddsFrom?.from ?? (sim.mode === 'off' ? defaultSimStart() : sim.from);
  return { ...sim, from: Math.min(from, base.rounds.length), chaos: oddsFrom?.chaos ?? sim.chaos };
}

async function startOdds() {
  const run = ++oddsRun;
  const playing = scenario();
  const sim = oddsSim();
  odds = { progress: 0 };
  renderResults();
  const outcome = await runTitleOdds(base, { ...structuredClone(playing), sim }, {
    onProgress: p => {
      if (run !== oddsRun) return;
      const bar = $('#wi-view .wi-progress');
      if (bar) bar.value = p;
      odds = { progress: p };
    },
    isCancelled: () => run !== oddsRun
  });
  if (!outcome || run !== oddsRun) return;
  odds = outcome;
  if (ui.view === 'odds') renderResults();
}

// ── Chart ──

function drawChart() {
  const isTeams = ui.table === 'teams';
  const source = ui.chart === 'real' ? real : result;
  const rows = source[ui.table];
  // Until the user picks lines, follow the leaders
  const picked = ui.picked?.table === ui.table ? ui.picked.ids : new Set(result[ui.table].slice(0, 5).map(r => r.id));
  $('#wi-chart-tools').innerHTML = segmented('chart', [['yours', 'Your version'], ['real', 'Real season']], ui.chart, 'Which season');
  $('#wi-legend').innerHTML = result[ui.table].map(r => `<button type="button" class="wi-line" style="--team:${colourOf(r.team)}" data-act="line" data-v="${esc(r.id)}" data-f="line-${esc(r.id)}"
    aria-pressed="${picked.has(r.id)}" title="${esc(isTeams ? r.name : nameOf(r.id))}">${esc(isTeams ? r.name : r.id)}</button>`).join('');

  const canvas = $('#wi-canvas');
  const active = rows.filter(r => picked.has(r.id));
  const datasets = withTeammateDashes(active.map(r => ({
    label: isTeams ? r.name : nameOf(r.id), shortLabel: r.id.slice(0, 3).toUpperCase(), data: r.history, color: colourOf(r.team), alpha: 0.95
  })));
  canvas._whatif = { datasets, rounds: source.heldRounds };
  paintChart(canvas);
}

function paintChart(canvas, hoveredIndex) {
  const { datasets, rounds } = canvas._whatif;
  const highest = Math.max(25, ...datasets.flatMap(d => d.data));
  drawLineChart(canvas, datasets, {
    xLabel: 'Round', xLabels: rounds, lineWidth: 2.5, showDots: true,
    // Point penalties can push a total below zero
    yMin: Math.min(0, ...datasets.flatMap(d => d.data)),
    yMax: Math.ceil(highest / 50) * 50,
    padLeft: CHART_PAD, padRight: CHART_PAD, endLabels: true, hoveredIndex
  });
}

function hoverChart(event) {
  const canvas = $('#wi-canvas');
  const tip = $('#wi-tip');
  const data = canvas._whatif;
  if (!data?.rounds.length) return;
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const ratio = (x - CHART_PAD) / (rect.width - 2 * CHART_PAD);
  if (event.type === 'pointerleave' || ratio < -0.02 || ratio > 1.02) {
    tip.classList.remove('show');
    paintChart(canvas);
    return;
  }
  const i = Math.max(0, Math.min(data.rounds.length - 1, Math.round(ratio * (data.rounds.length - 1))));
  paintChart(canvas, i);
  const round = data.rounds[i];
  tip.innerHTML = `<div class="chart-tooltip-header">Round ${round}: ${esc(base.rounds[round - 1]?.name)}</div>${[...data.datasets]
    .sort((a, b) => (b.data[i] || 0) - (a.data[i] || 0)).map(d => `<div class="chart-tooltip-row"><span class="chart-tooltip-driver">
      <span class="chart-tooltip-color-dot" style="background:${d.color}"></span><span>${esc(d.label)}</span></span><span class="chart-tooltip-value">${d.data[i] || 0}</span></div>`).join('')}`;
  tip.classList.add('show');
  const width = tip.offsetWidth;
  tip.style.left = `${x + 15 + width > rect.width ? Math.max(0, x - width - 15) : x + 15}px`;
  tip.style.top = '10px';
}

// ── Editing one race ──

function raceEdit(s, key = ui.session) {
  s.races[key] ||= { order: null, fastest: undefined, cancelled: false, weight: 1 };
  return s.races[key];
}

/** Start from the order on screen, then let `change` rearrange it. */
function editOrder(change) {
  const { start } = result.byKey.get(ui.session);
  edit(s => {
    const race = raceEdit(s);
    const order = start.order.map(e => ({ ...e }));
    race.order = change(order) || order;
    if (race.fastest === undefined) race.fastest = start.fastest;
    if (race.fastest && !race.order.some(e => e.id === race.fastest)) race.fastest = null;
  });
}

function moveCar(from, to) {
  if (from === to) return;
  editOrder(order => {
    const [car] = order.splice(from, 1);
    order.splice(to, 0, car);
    // Dragging a stopped car in between finishers means: it finished there
    const isIn = e => e && (e.status === 'FINISHED' || e.classified);
    if (!isIn(car) && isIn(order[to + 1])) car.status = 'FINISHED';
    // Finishers always come before the rest
    order.sort((a, b) => Number(!isIn(a)) - Number(!isIn(b)));
  });
}

async function fillRace(source) {
  const session = base.sessions.find(s => s.key === ui.session);
  const toEntries = ids => ids.map(id => ({ id, status: 'FINISHED' }));
  if (source === 'real') {
    edit(s => { Object.assign(raceEdit(s), { order: realOrder(session), fastest: session.fastest }); });
  } else if (source === 'grid') {
    const { start } = result.byKey.get(session.key);
    editOrder(() => [...toEntries(session.grid), ...start.order.filter(e => !session.grid.includes(e.id)).map(e => ({ ...e, status: 'DNS', classified: undefined }))]);
  } else if (source === 'reverse' || source === 'shuffle') {
    editOrder(order => {
      const cars = order.map(e => ({ id: e.id, status: 'FINISHED' })).reverse();
      if (source === 'shuffle') {
        for (let i = cars.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [cars[i], cars[j]] = [cars[j], cars[i]];
        }
      }
      return cars;
    });
  } else if (source === 'previous') {
    const others = result.sessions.filter(s => s.start.order.length && s.key !== session.key && s.isSprint === session.isSprint);
    const from = others.filter(s => s.round < session.round).pop() || others[0]
      || result.sessions.filter(s => s.start.order.length && s.key !== session.key && s.round <= session.round).pop();
    if (from) edit(s => { Object.assign(raceEdit(s), { order: from.start.order.map(e => ({ ...e })), fastest: from.start.fastest }); });
  } else if (source.startsWith('s:')) {
    const key = session.key;
    const other = ui.extraSessions.get(session.meeting)?.find(s => `s:${s.session_key}` === source);
    const wantedYear = year;
    const numbers = other ? await fetchClassification(other) : [];
    if (year !== wantedYear || ui.session !== key) return; // the user moved on
    const ids = numbers.map(n => base.idByNumber.get(n)).filter(id => base.drivers.has(id));
    if (ids.length) editOrder(() => toEntries([...new Set(ids)]));
    else showNote('That session has no usable results.');
  }
}

function showNote(text) {
  const note = document.createElement('p');
  note.className = 'wi-note';
  note.setAttribute('role', 'status');
  note.textContent = text;
  $('#wi-panel').append(note);
}

/** Car numbers of any session, best first. Practice has no result, so use the fastest laps. */
async function fetchClassification(session) {
  if (!/practice/i.test(session.session_name)) {
    const order = await getFinishingOrder(session.session_key).catch(() => []);
    if (order?.length) return order.map(o => o.driver_number);
  }
  const [laps, drivers] = await Promise.all([
    getLaps({ session_key: session.session_key }).catch(() => []),
    getSessionDrivers(session.session_key).catch(() => [])
  ]);
  const best = new Map();
  for (const lap of laps) {
    if (lap.lap_duration > 0 && !(best.get(lap.driver_number) <= lap.lap_duration)) best.set(lap.driver_number, lap.lap_duration);
  }
  if (!best.size) return [];
  const ranked = [...best].sort((a, b) => a[1] - b[1]).map(([n]) => n);
  return [...ranked, ...drivers.map(d => d.driver_number).filter(n => !best.has(n))];
}

/** Practice and qualifying of the weekend can be copied too. Loaded when the race is opened. */
async function loadExtraSessions(session) {
  if (base.year < 2023 || ui.extraSessions.has(session.meeting)) return;
  const map = ui.extraSessions;
  map.set(session.meeting, []);
  const all = await getMeetingSessions(session.meeting).catch(() => []);
  const list = all.filter(s => /practice|qualifying|shootout/i.test(s.session_name || '') && isPast(s.date_end) && !isHidden(s.date_end) && !s.is_cancelled);
  map.set(session.meeting, list);
  if (list.length && ui.extraSessions === map && ui.panel === 'race' && ui.session === session.key && !$('#wi-panel').contains(document.activeElement)) renderPanel();
}

function openRound(round) {
  const r = base.rounds[round - 1];
  if (!r) return;
  ui.panel = 'race';
  ui.session = r.race || r.sprint;
  render();
  loadExtraSessions(base.sessions.find(s => s.key === ui.session));
}

// ── Input ──

const ACTIONS = {
  undo: () => timeTravel(undoStack, redoStack),
  redo: () => timeTravel(redoStack, undoStack),
  reset: () => edit(s => Object.assign(s, createScenario(base.year))),
  new: () => addVersion(false),
  copy: () => addVersion(true),
  delete: async () => {
    const gone = version();
    const yes = await ask({
      title: `Delete “${gone.name}”?`,
      text: 'All changes in this version are lost. This cannot be undone.',
      options: [{ value: true, label: 'Delete', danger: true }]
    });
    if (!yes || version() !== gone) return;
    store.versions = store.versions.filter(v => v !== gone);
    switchVersion(store.versions[0].id);
  },
  idea: v => {
    const apply = ideas()[v]?.[1];
    ui.panel = 'season';
    if (apply) edit(apply);
  },
  round: v => openRound(Number(v)),
  step: v => openRound(base.sessions.find(s => s.key === ui.session).round + Number(v)),
  session: v => { ui.session = v; render(); },
  panel: v => {
    if (v === 'race' && !ui.session) openRound(Math.max(1, base.lastRun));
    else { ui.panel = v; render(); }
  },
  view: v => { ui.view = v; renderResults(); },
  table: v => { ui.table = v; renderResults(); },
  chart: v => { ui.chart = v; drawChart(); },
  line: v => {
    const ids = ui.picked?.table === ui.table ? ui.picked.ids : new Set(result[ui.table].slice(0, 5).map(r => r.id));
    if (!ids.delete(v)) ids.add(v);
    ui.picked = ids.size ? { table: ui.table, ids } : null;
    drawChart();
  },
  odds: () => startOdds(),
  'add-change': v => edit(s => s.changes.push(newChange(v))),
  'remove-change': v => edit(s => s.changes.splice(Number(v), 1)),
  'toggle-change': v => edit(s => { s.changes[v].off = !s.changes[v].off; }),
  reroll: () => edit(s => { s.sim.seed = newSeed(); }),
  up: v => moveCar(Number(v), Number(v) - 1),
  down: v => moveCar(Number(v), Number(v) + 1),
  'race-reset': () => edit(s => { delete s.races[ui.session]; }),
  'rules-reset': () => edit(s => { s.rules = getEraRules(base.year); })
};

function onChange(field, el) {
  const { value } = el;
  const [head, tail] = [field.slice(0, field.indexOf('-')), field.slice(field.indexOf('-') + 1)];
  const number = (min, max) => Math.min(max, Math.max(min, Math.round(Number(value)) || 0));

  if (field === 'name') {
    version().name = value.trim() || 'My version';
    save();
    renderHead();
  } else if (field === 'odds-from' || field === 'odds-chaos') {
    oddsFrom = { ...oddsSim(), [tail]: Number(value) };
    if (odds) startOdds(); // already running or shown: do it again from there
    else renderResults();
  } else if (field === 'version') {
    if (value) switchVersion(value);
  } else if (/^c\d+$/.test(head)) {
    edit(s => {
      const change = s.changes[head.slice(1)];
      change[tail] = tail === 'amount' ? number(-500, 500) : (tail === 'from' || tail === 'to') ? Number(value) : value;
      if (change.from > change.to) change[tail === 'from' ? 'to' : 'from'] = change[tail];
    });
  } else if (field === 'sim-mode') {
    edit(s => {
      if (s.sim.mode === 'off') Object.assign(s.sim, { from: defaultSimStart(), seed: newSeed() });
      s.sim.mode = value;
    });
  } else if (head === 'sim') {
    edit(s => { s.sim[tail] = Number(value); });
  } else if (head === 'custom') {
    edit(s => { s.rules.custom[tail] = number(0, 1000); });
  } else if (head === 'rule') {
    edit(s => {
      // Start "My own" from whatever was in use
      if (tail === 'points' && value === 'custom') s.rules.custom = Array.from({ length: CUSTOM_SLOTS }, (_, i) => POINTS_PRESETS[s.rules.points]?.[i] || 0);
      s.rules[tail] = tail === 'doubleFinal' ? value === '1' : (tail === 'pole' || tail === 'bestResults') ? Number(value) : value;
    });
  } else if (head === 'status') {
    editOrder(order => {
      const [car] = order.splice(Number(tail), 1);
      const isIn = e => e.status === 'FINISHED' || e.classified;
      car.status = value;
      delete car.classified;
      const finishers = order.filter(isIn).length;
      order.splice(value === 'FINISHED' ? Math.min(Number(tail), finishers) : finishers, 0, car);
    });
  } else if (field === 'race-fill') {
    if (value) fillRace(value);
  } else if (field === 'race-weight') {
    edit(s => { raceEdit(s).weight = Number(value); });
  } else if (field === 'race-cancelled') {
    edit(s => { raceEdit(s).cancelled = el.checked; });
  } else if (field === 'race-fastest') {
    const { isSimulated } = result.byKey.get(ui.session);
    if (isSimulated) editOrder(() => null); // pin the simulated race first, or the next roll moves it
    edit(s => { raceEdit(s).fastest = value || null; });
  } else if (field === 'race-add') {
    if (value) editOrder(order => { order.splice(order.filter(e => e.status === 'FINISHED' || e.classified).length, 0, { id: value, status: 'FINISHED' }); });
  }
}

/** Drag a car by its row. Pointer events cover mouse and touch; on touch only the grip drags, so the page still scrolls. */
function startDrag(event) {
  const row = event.target.closest('.wi-car');
  if (!row || event.button || event.target.closest('select, button')) return;
  if (event.pointerType !== 'mouse' && !event.target.closest('.wi-grip')) return;
  event.preventDefault();
  const list = row.parentElement;
  const rows = [...list.children];
  const from = rows.indexOf(row);
  const tops = rows.map(r => r.getBoundingClientRect().top + window.scrollY);
  const height = row.offsetHeight + (tops[1] - tops[0] - rows[0].offsetHeight || 0);
  const startY = event.pageY;
  let to = from;
  list.classList.add('is-dragging');
  row.classList.add('is-held');

  const move = e => {
    if (e.clientY < 90) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - 90) window.scrollBy(0, 12);
    const delta = e.pageY - startY;
    to = Math.max(0, Math.min(rows.length - 1, from + Math.round(delta / height)));
    row.style.transform = `translateY(${delta}px)`;
    rows.forEach((r, i) => {
      if (r === row) return;
      const shift = i > from && i <= to ? -height : (i < from && i >= to ? height : 0);
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const end = e => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', end);
    document.removeEventListener('pointercancel', end);
    list.classList.remove('is-dragging');
    row.classList.remove('is-held');
    rows.forEach(r => { r.style.transform = ''; });
    // A background refresh may have redrawn the list meanwhile
    if (e.type === 'pointerup' && list.isConnected) moveCar(from, to);
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}

function bindEvents(root) {
  if (root._bound) return;
  root._bound = true;
  const isReady = () => base && store && year !== null;
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el && !el.disabled && isReady()) ACTIONS[el.dataset.act]?.(el.dataset.v);
  });
  root.addEventListener('change', e => {
    if (e.target.dataset.f && isReady()) onChange(e.target.dataset.f, e.target);
  });
  root.addEventListener('pointerdown', e => { if (isReady()) startDrag(e); });
  const canvas = $('#wi-canvas');
  for (const type of ['pointermove', 'pointerdown', 'pointerleave']) canvas.addEventListener(type, hoverChart);
}
