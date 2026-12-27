// =============================================
// PITCORNER — Title odds (Standings)
// How likely each driver or team was to win the title after every round: the rest of the
// season is played many times over, based on form (js/whatif-engine.js).
// =============================================

import { computeStandingsFromSeason } from './season-data.js';
import { getTeamColor } from './utils.js';
import { esc } from './profile-modal.js';
import { buildBase, createScenario, runScenario, runTitleOdds, FORM_DRIFT } from './whatif-engine.js';

const CHART_RUNS = 250; // seasons played per round for the lines
const LINES = 6;

let box = null;
let season = null;
let base = null;
let kind = 'drivers';  // or 'teams'
let round = null;      // odds after this round
let chaos = 2;
let job = 0;           // goes up whenever running work is out of date
let played = null;     // one season played out, for fun
let results = {};      // `${chaos}:${round}` -> odds
let clinched = new Map();
let watcher = null;

const tidy = name => String(name).replace(/\p{Lu}{3,}/gu, w => w[0] + w.slice(1).toLowerCase());
const nameOf = id => (kind === 'teams' ? id : tidy(base.drivers.get(id)?.name || id));
const surname = id => (kind === 'teams' ? id : nameOf(id).split(' ').slice(1).join(' ') || nameOf(id));
const colorOf = id => getTeamColor(base.teams.get(kind === 'teams' ? id : teamOf(id)) || base.drivers.get(id)?.colour);
const teamOf = id => base.drivers.get(id)?.team;
const at = r => results[`${chaos}:${r}`];
const shareOf = (r, id) => at(r)?.[kind].find(x => x.id === id)?.share || 0;
const isOver = r => r >= base.rounds.length || (base.isComplete && r >= base.lastRun);

/** Decided on points, so no simulation can change it */
function isDecided(r) {
  const key = `${kind}:${r}`;
  if (!clinched.has(key)) {
    const s = r >= base.lastRun ? computeStandingsFromSeason(season) : computeStandingsFromSeason(season, r);
    clinched.set(`drivers:${r}`, isOver(r) || Boolean(s.driverClinched));
    clinched.set(`teams:${r}`, isOver(r) || Boolean(s.constructorClinched));
  }
  return clinched.get(key);
}
const percent = (share, r) => (share === 1 ? (isDecided(r) ? '100%' : '&gt;99%') : share > 0.995 ? '&gt;99%' : share < 0.01 ? '&lt;1%' : `${Math.round(share * 100)}%`);

const scenarioFrom = (r, seed) => {
  const s = createScenario(base.year);
  return { ...s, sim: { mode: 'random', from: r + 1, chaos, seed, drift: FORM_DRIFT } };
};

export function closeTitleOdds() {
  job++;
  watcher?.disconnect();
  box = null;
}

/** @param view 'drivers' or 'constructors'; @param chosenRound the round picked in the standings, if any */
export function openTitleOdds(container, seasonData, view, chosenRound) {
  if (!container) return;
  const nextKind = view === 'constructors' ? 'teams' : 'drivers';
  const nextBase = season === seasonData && base ? base : null;
  if (box === container && nextBase && nextKind === kind) return;
  const wasOpen = box === container;
  box = container;
  kind = nextKind;
  if (!nextBase) {
    season = seasonData;
    results = {}; clinched = new Map(); round = null;
    base = seasonData?.races?.length ? buildBase(seasonData, computeStandingsFromSeason(seasonData)) : null;
  }
  played = null;
  if (!base?.lastRun || base.lastRun < 2) {
    job++;
    box.innerHTML = '<div class="no-data"><div class="no-data-text">Title odds need at least two finished rounds</div></div>';
    return;
  }
  // The end of a finished season holds no surprise: start halfway
  if (!wasOpen && chosenRound) round = Math.min(chosenRound, base.lastRun);
  round ??= base.isComplete ? Math.round(base.lastRun / 2) : base.lastRun;
  watcher?.disconnect();
  watcher = new ResizeObserver(() => drawChart());
  render();
  watcher.observe(box.querySelector('.od-chart'));
  work();
}

/** Plays whatever is missing: the chosen round first, then the others from left to right */
async function work() {
  const id = ++job;
  const rounds = Array.from({ length: base.lastRun }, (_, i) => i + 1);
  for (const r of [round, ...rounds]) {
    if (at(r)) continue;
    const odds = await runTitleOdds(base, scenarioFrom(r), { runs: isOver(r) ? 1 : CHART_RUNS, isCancelled: () => id !== job });
    if (id !== job || !odds) return;
    results[`${chaos}:${r}`] = odds;
    if (r === round) drawList();
    drawChart();
  }
  drawList(); // now with the change since the round before
}

function render() {
  const option = (v, label, on) => `<option value="${v}"${v === on ? ' selected' : ''}>${label}</option>`;
  box.innerHTML = `
    <div class="od-set">
      <label>After <select data-od="round">${base.rounds.slice(0, base.lastRun).map(r => option(r.round, `Round ${r.round}, ${esc(r.name)}`, round)).join('')}</select></label>
      <label>Surprises <select data-od="chaos">${[[1, 'Few'], [2, 'Some'], [3, 'Many']].map(([v, l]) => option(v, l, chaos)).join('')}</select></label>
    </div>
    <p class="tl-headline od-line" aria-live="polite"></p>
    <div class="od-chart" role="img" aria-label="Chance of the title after every round. Pick a round above to read its numbers."></div>
    <div class="od-list"></div>
    <div class="od-once">
      <button type="button" class="tl-play" data-od="play">Play the rest once</button>
      <div class="od-played" aria-live="polite"></div>
    </div>
    <p class="tl-note">The rest of the season is played ${CHART_RUNS} times from every round, using only the results up to that point: finishing places, with recent ones counting more, and retirements. It knows nothing about upgrades, penalties or favourite tracks, so treat it as a rough guess.</p>`;
  box.onchange = e => {
    const what = e.target.dataset.od;
    if (what === 'round') pick(Number(e.target.value));
    if (what === 'chaos') { chaos = Number(e.target.value); played = null; drawList(); drawChart(); drawPlayed(); work(); }
  };
  box.onclick = e => {
    if (e.target.closest('[data-od="play"]')) playOnce();
    const column = e.target.closest('[data-round]');
    if (column) pick(Number(column.dataset.round));
  };
  drawList();
  drawChart();
  drawPlayed();
}

function pick(r) {
  round = Math.max(1, Math.min(base.lastRun, r));
  played = null;
  box.querySelector('[data-od="round"]').value = String(round);
  drawList(); drawChart(); drawPlayed();
  if (!at(round)) work();
}

function drawList() {
  const line = box?.querySelector('.od-line'), list = box?.querySelector('.od-list');
  if (!line) return;
  const odds = at(round), left = base.rounds.length - round;
  box.querySelector('[data-od="play"]').disabled = isOver(round);
  if (!odds) {
    line.textContent = 'Playing the rest of the season…';
    list.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
    return;
  }
  const rows = odds[kind], lead = rows[0];
  // Who really won, once we know
  const champion = base.isComplete ? at(base.lastRun)?.[kind][0]?.id : null;
  const after = `After round ${round}, ${esc(base.rounds[round - 1].name)}`;
  const chance = share => { const p = percent(share, round); return `${/^(8|11%|18%)/.test(p) ? 'an' : 'a'} ${p} chance`; };
  const really = !champion || isOver(round) ? '' : champion === lead.id
    ? ` And ${kind === 'teams' ? 'they' : esc(surname(lead.id))} won it.`
    : ` In the end <strong>${esc(surname(champion))}</strong> won it, from ${shareOf(round, champion) ? chance(shareOf(round, champion)) : 'no chance at all in these runs'}.`;
  line.innerHTML = isDecided(round)
    ? `${after}, the title was decided: <strong>${esc(surname(lead.id))}</strong>.`
    : `${after}, with ${left} to go, <strong>${esc(surname(lead.id))}</strong> had ${chance(lead.share)} of the title.${really}`;
  const before = round > 1 && at(round - 1);
  list.innerHTML = `<ul class="od-rows">${rows.filter((x, i) => i < 8 && (x.share >= 0.005 || i < 2)).map(({ id, share, low, high }) => {
    const change = before ? Math.round((share - shareOf(round - 1, id)) * 100) : 0;
    return `<li style="--team:${colorOf(id)};--share:${share}">
      <strong>${esc(nameOf(id))}</strong><span class="od-bar"></span><b>${percent(share, round)}</b>
      <span class="od-change ${change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}">${Math.abs(change) >= 2 ? `${change > 0 ? '▲' : '▼'}${Math.abs(change)}` : ''}</span>
      <small>${isOver(round) ? `${high} points` : low === high ? `about ${low} points` : `${low} to ${high} points`}</small></li>`;
  }).join('')}</ul>
  ${isOver(round) ? '' : `<p class="od-key">Points: where they finish the season in 8 out of 10 tries.${before ? ' ▲▼: change in chance since the round before.' : ''}</p>`}`;
}

function drawChart() {
  const holder = box?.querySelector('.od-chart');
  const W = holder?.clientWidth;
  if (!W) return;
  const H = W < 600 ? 230 : 300, left = 38, right = W < 600 ? 14 : 96, top = 12, bottom = 26, n = base.lastRun;
  const X = r => left + (n > 1 ? (r - 1) / (n - 1) : 0) * (W - left - right), Y = s => top + (1 - s) * (H - top - bottom);
  const done = Array.from({ length: n }, (_, i) => i + 1).filter(at);
  // The ones who were ever in it
  const best = new Map();
  for (const r of done) for (const { id, share } of at(r)[kind]) best.set(id, (best.get(id) || 0) + share + (share > 0.25 ? 1 : 0));
  const ids = [...best].sort((a, b) => b[1] - a[1]).slice(0, LINES).map(([id]) => id);
  const seen = new Set();
  const lines = ids.map(id => {
    const color = colorOf(id), dash = seen.has(color) ? ' stroke-dasharray="7 5"' : '';
    seen.add(color);
    const d = done.map((r, i) => `${i && done[i - 1] === r - 1 ? 'L' : 'M'}${X(r).toFixed(1)} ${Y(shareOf(r, id)).toFixed(1)}`).join('');
    return { id, color, dash, d };
  });
  // Names at the end of the lines, moved apart; the ones that ended at zero are named in the list anyway
  const end = done.at(-1);
  const ends = right > 50 && end === n ? lines.map(l => ({ ...l, y: Y(shareOf(end, l.id)) })).filter(l => shareOf(end, l.id) > 0.02).sort((a, b) => a.y - b.y) : [];
  ends.forEach((l, i) => { if (i) l.y = Math.max(l.y, ends[i - 1].y + 16); });
  const every = Math.ceil(n / ((W - left - right) / 26));
  holder.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    ${[0, 0.25, 0.5, 0.75, 1].map(s => `<line x1="${left}" x2="${W - right}" y1="${Y(s)}" y2="${Y(s)}" class="od-grid"/><text x="${left - 8}" y="${Y(s) + 4}" text-anchor="end">${s * 100}%</text>`).join('')}
    <line x1="${X(round)}" x2="${X(round)}" y1="${top}" y2="${H - bottom}" class="od-now"/>
    ${[...lines].reverse().map(l => `<path d="${l.d}" stroke="${l.color}"${l.dash}/>`).join('')}
    ${at(round) ? lines.map(l => `<circle cx="${X(round)}" cy="${Y(shareOf(round, l.id))}" r="5" fill="${l.color}"/>`).join('') : ''}
    ${ends.map(l => `<text x="${X(end) + 10}" y="${l.y + 4}" class="od-name">${esc(surname(l.id))}</text>`).join('')}
    ${Array.from({ length: n }, (_, i) => i + 1).map(r => `${(r - 1) % every === 0 ? `<text x="${X(r)}" y="${H - 6}" text-anchor="middle"${r === round ? ' class="od-name"' : ''}>${r}</text>` : ''}
      <rect data-round="${r}" x="${X(r) - (W - left - right) / (2 * Math.max(1, n - 1))}" y="0" width="${(W - left - right) / Math.max(1, n - 1)}" height="${H}" fill="transparent"><title>After round ${r}, ${esc(base.rounds[r - 1].name)}</title></rect>`).join('')}
  </svg>
  <div class="od-legend">${lines.map(l => `<span style="--team:${l.color}"${l.dash ? ' class="is-dashed"' : ''}>${esc(surname(l.id))}</span>`).join('')}</div>`;
}

function playOnce() {
  played = runScenario(base, scenarioFrom(round, Math.floor(Math.random() * 1e6)));
  drawPlayed();
}

function drawPlayed() {
  const spot = box?.querySelector('.od-played');
  if (!spot) return;
  const button = box.querySelector('[data-od="play"]');
  button.textContent = played ? 'Play it again' : 'Play the rest once';
  if (!played) { spot.innerHTML = '<p>See one way it could have gone.</p>'; return; }
  const rows = played[kind], [first, second] = rows;
  const gap = Math.round((first.total - (second?.total || 0)) * 100) / 100;
  const winners = new Map();
  for (const s of played.sessions) if (s.isSimulated && !s.isSprint && s.entries[0]) winners.set(s.entries[0].id, (winners.get(s.entries[0].id) || 0) + 1);
  const races = [...winners].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${esc(tidy(base.drivers.get(id)?.name || id).split(' ').slice(1).join(' ') || id)} ${n}`);
  spot.innerHTML = `
    <p><strong style="--team:${colorOf(first.id)}">${esc(nameOf(first.id))}</strong> ${kind === 'teams' ? 'win' : 'wins'} the title ${gap ? `by ${gap} ${gap === 1 ? 'point' : 'points'} from ${esc(surname(second?.id))}` : `level on points with ${esc(surname(second?.id))}`}.</p>
    <p>${rows.slice(0, 5).map((r, i) => `${i + 1}. ${esc(surname(r.id))} ${r.total}`).join(' &nbsp; ')}</p>
    ${races.length ? `<p>Races won on the way: ${races.join(', ')}.</p>` : ''}`;
}
