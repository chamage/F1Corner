// =============================================
// PITCORNER — Shared layout for the driver and team pop-ups
// One page, read top to bottom: who, how the season went, race by race,
// against the teammate, highlights. Details stay folded until asked for.
// =============================================

import { ordinal, textOn } from './utils.js';
import { isCutout, photoAt, photoCredit } from './driver-photos.js';
import { goTo } from './router.js';

const OUT_WORDS = { DNF: 'retired', DNS: 'did not start', DSQ: 'was disqualified' };

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const round2 = v => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;
export const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const average = arr => (arr.length ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : null);
export const isFinish = r => (r.status || 'FINISHED') === 'FINISHED';
export const isClassified = r => isFinish(r) || r.status === 'DNF';

/** "Kimi ANTONELLI" -> "Antonelli", "Ayrton Senna" -> "Senna" */
export function surname(driver) {
  const words = String(driver?.full_name || driver?.name_acronym || '').split(' ').filter(Boolean);
  const caps = words.filter(w => w.length > 1 && w === w.toUpperCase());
  let from = words.length - 1; // "Elio de Angelis" -> "de Angelis", "Nelson Piquet Jr." -> "Piquet Jr."
  if (from > 1 && /^jr\.?$/i.test(words[from])) from--;
  while (from > 1 && /^(de|di|da|del|della|la|van|von|der|den)$/.test(words[from - 1])) from--;
  const name = caps.length && caps.length < words.length ? caps.join(' ') : words.slice(Math.max(0, from)).join(' ');
  return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s'’-])\p{L}/gu, m => m.toUpperCase()) : name;
}

/** "finished 3rd", "retired" */
export const resultWords = r => (isFinish(r) ? `finished ${ordinal(r.position)}` : OUT_WORDS[r.status] || 'was not classified');

// ── Opening and closing ──

let overlay = null;
let opener = null;

function ensureOverlay() {
  if (overlay) return overlay;
  overlay = document.getElementById('driver-modal-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'driver-modal-overlay';
    overlay.id = 'driver-modal-overlay';
    overlay.innerHTML = '<div class="driver-modal" id="driver-modal"></div>';
    document.body.appendChild(overlay);
  }
  if (!overlay.dataset.boundClose) {
    overlay.dataset.boundClose = 'true';
    overlay.addEventListener('click', e => { if (e.target === overlay) closeProfile(); });
    document.addEventListener('keydown', e => {
      if (!overlay.classList.contains('open')) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') closeProfile();
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && typeof overlay._onKeyNav === 'function') {
        e.preventDefault();
        overlay._onKeyNav(e.key === 'ArrowLeft' ? -1 : 1);
      }
    });
  }
  return overlay;
}

/** Is the profile returned by openProfile() still the one on screen? */
export const isProfileOpen = el => Boolean(el?.isConnected && overlay?.classList.contains('open'));

export function closeProfile() {
  if (!overlay) return;
  overlay.classList.remove('open');
  overlay._onKeyNav = null;
  document.body.style.overflow = '';
  document.activeElement?.blur?.();
  opener?.focus?.({ preventScroll: true });
  opener = null;
}

/**
 * Draw a profile and open the pop-up.
 * @param {object} p
 *   color, pos (place, or a word such as DNF), name, subHtml, photo, flag (image url behind the header), car (image url, teams only), prev/next { label, open }, pin { active, toggle }
 *   summary (sentence), isChampion, stats [[value, label, note]], sections (html)
 *   markHtml: shown instead of the place, e.g. a circuit outline
 *   timed: the numbers include lap times and need more room; pin may be null
 *   onReady(modal): called once the html is in place
 *   onDriver / onTeam: called with the acronym / team name of a clicked link
 */
export function openProfile(p) {
  const root = ensureOverlay();
  const modal = root.querySelector('#driver-modal');
  if (!root.classList.contains('open')) opener = document.activeElement;

  const step = (side, target) => `
    <button type="button" class="pf-step" data-step="${side}" ${target ? '' : 'disabled'} aria-label="${side === 'prev' ? 'Previous' : 'Next'}${target ? `: ${esc(target.label)}` : ''}">
      ${side === 'prev' ? '<i class="ic ic-prev" aria-hidden="true"></i>' : ''}<span>${target ? esc(target.label) : ''}</span>${side === 'next' ? '<i class="ic ic-next" aria-hidden="true"></i>' : ''}
    </button>`;
  const pinInner = on => `<i class="ic ic-${on ? 'starred' : 'star'}" aria-hidden="true"></i><span>${on ? 'Favorite' : 'Add to favorites'}</span>`;

  const credit = photoCredit(p.photo);

  modal.innerHTML = `
    <div class="pf" role="dialog" aria-modal="true" aria-label="${esc(p.name)}" tabindex="-1" style="--team:${p.color};--on-team:${textOn(p.color)};">
      <div class="pf-bar">
        ${step('prev', p.prev)}${step('next', p.next)}
        ${p.pin ? `<button type="button" class="pf-pin" aria-pressed="${p.pin.active}">${pinInner(p.pin.active)}</button>` : ''}
        <button type="button" class="pf-close" aria-label="Close"><i class="ic ic-close" aria-hidden="true"></i></button>
      </div>
      <header class="pf-head${p.car ? ' has-car' : ''}">
        ${p.markHtml ? `<span class="pf-pos is-mark" aria-hidden="true">${p.markHtml}</span>` : `<span class="pf-pos${/^[A-Z]/.test(p.pos) ? ' is-word' : ''}" aria-label="Position ${p.pos}">${p.pos}</span>`}
        <div class="pf-id">
          <h2>${esc(p.name)}</h2>
          <div class="pf-sub">${p.subHtml}</div>
        </div>
        ${p.flag ? `<img class="pf-flag" src="${esc(p.flag)}" alt="" data-img-error="hide">` : ''}
        ${p.car ? `<img class="pf-team-car" src="${esc(p.car)}" alt="" data-img-error="hide">` : ''}
        ${p.photo ? `<img class="pf-photo${isCutout(p.photo) ? '' : ' is-framed'}" src="${esc(photoAt(p.photo, 150))}" alt="" data-img-error="hide">` : ''}
      </header>
      <div class="pf-body">
        <p class="pf-summary">${p.isChampion ? '<i class="ic ic-trophy" aria-hidden="true"></i>' : ''}<span>${esc(p.summary)}</span></p>
        ${p.stats.length ? `<dl class="pf-stats${p.timed ? ' is-timed' : ''}">
          ${p.stats.map(([value, label, note]) => `<div><dt>${value === 1 ? label.replace(/s$/, '') : label}</dt><dd>${value}</dd>${note ? `<dd class="pf-note">${note}</dd>` : ''}</div>`).join('')}
        </dl>` : ''}
        ${p.sections}
        ${credit ? `<p class="pf-credit">Photo: ${esc(credit.author)}, <a href="${esc(credit.page)}" target="_blank" rel="noopener">${esc(credit.license)}, Wikimedia Commons</a>. Cropped.</p>` : ''}
      </div>
    </div>`;

  const steps = { prev: p.prev, next: p.next };
  modal.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => steps[b.dataset.step]?.open()));
  root._onKeyNav = dir => (dir < 0 ? p.prev : p.next)?.open();
  modal.querySelector('.pf-close').addEventListener('click', closeProfile);
  modal.querySelector('.pf-pin')?.addEventListener('click', e => {
    const on = p.pin.toggle();
    e.currentTarget.setAttribute('aria-pressed', String(on));
    e.currentTarget.innerHTML = pinInner(on);
  });
  modal.querySelectorAll('[data-open-driver]').forEach(b => b.addEventListener('click', () => p.onDriver(b.dataset.openDriver)));
  modal.querySelectorAll('[data-open-team]').forEach(b => b.addEventListener('click', () => p.onTeam(b.dataset.openTeam)));
  modal.querySelectorAll('[data-compare]').forEach(b => b.addEventListener('click', () => {
    closeProfile();
    goTo('h2h');
  }));
  modal.querySelectorAll('.pf-more').forEach(b => b.addEventListener('click', () => {
    b.previousElementSibling.querySelectorAll('[hidden]').forEach(li => { li.hidden = false; });
    b.remove();
  }));
  bindSeasonChart(modal);
  p.onReady?.(modal);

  document.body.style.overflow = 'hidden';
  modal.scrollTop = 0;
  void root.offsetWidth; // lets the opening animation run from the closed state
  root.classList.add('open');
  const el = modal.querySelector('.pf');
  el.focus({ preventScroll: true });
  return el;
}

// ── Building blocks ──

/** One plain sentence about the championship. `list` is the table in order. */
export function championshipSentence({ pos, clinch, standings, list, nameOf, team = false }) {
  const row = list[pos - 1];
  if (!row || !list.length || !standings.raceCount) return 'No races finished yet this season.';
  const left = standings.remainingGPs || 0;
  const other = pos === 1 ? list[1] : list[0];
  const gap = other ? Math.abs(round2(row.points - other.points)) : 0;
  const points = count(gap, 'point');
  const loading = standings.isPreliminary ? ' More results are still loading.' : '';
  const withLeft = left > 0 && !standings.isPreliminary ? ` with ${count(left, 'race')} left` : '';
  const versus = !other ? '' : gap === 0 ? `level on points with ${nameOf(other)}` : `${points} ${pos === 1 ? 'ahead of' : 'behind'} ${nameOf(other)}`;

  if (clinch) {
    const spare = clinch.round ? (standings.totalGPs || 0) - clinch.round : 0;
    const where = clinch.official ? '' : `, decided at ${clinch.circuit_short_name}${spare > 0 ? ` with ${count(spare, 'race')} to spare` : ''}`;
    return `${standings.year} world champion${team ? 's' : ''}${where}.${versus ? ` ${left > 0 ? 'Now' : 'Finished'} ${versus}.` : ''}`;
  }
  if (standings.isFinished) return `Finished ${ordinal(pos)} in the championship${versus ? `, ${versus}` : ''}.`;
  if (pos === 1 && other && gap > 0) return `Leads the championship, ${versus}${withLeft}.${loading}`;
  return `${ordinal(pos)} in the championship${versus ? `, ${versus}` : ''}${withLeft}.${loading}`;
}

/** Where they can still finish; only while the title race is running. */
export function titleChances({ pos, row, list, standings, maxLeft, nameOf }) {
  if (standings.isFinished || standings.isPreliminary || !(maxLeft > 0) || !(pos > 0)) return '';
  const best = row.bestPos ?? pos;
  const worst = row.worstPos ?? pos;
  const gps = standings.remainingGPs || 0;
  const sprints = standings.remainingSprints || 0;
  const left = [gps && count(gps, 'Grand Prix', 'Grands Prix'), sprints && count(sprints, 'sprint')].filter(Boolean).join(' and ');
  const near = (i, word) => {
    const o = list[i];
    if (!o) return '';
    const gap = Math.abs(round2(o.points - row.points));
    return `<li>${gap === 0 ? 'Level with' : `${count(gap, 'point')} ${word}`} ${esc(nameOf(o))} in ${ordinal(i + 1)}</li>`;
  };
  return `
    <section class="pf-section">
      <h3>Where they can still finish</h3>
      <p class="pf-range">${best === worst ? `Certain of ${ordinal(best)}` : `${ordinal(best)} to ${ordinal(worst)}`}</p>
      <ul class="pf-lines">
        ${pos > 1 ? near(pos - 2, 'behind') : ''}${near(pos, 'ahead of')}
        <li>At most ${row.maxPossiblePoints ?? round2(row.points + maxLeft)} points, with ${left} left</li>
      </ul>
    </section>`;
}

/**
 * The whole season in one picture: a column per round, first place at the top.
 * @param rounds [{ round, marks: [{ pos, out, color, win, dim, side }], tick, detail }]
 *   side = 'l' or 'r' when two cars share the column
 *   tick = qualifying position, detail = html shown when the round is picked
 */
export function seasonChart({ title, rounds, legend, label }) {
  if (!rounds.length) return '';
  const last = Math.max(20, ...rounds.flatMap(r => [r.tick || 0, ...r.marks.map(m => (m.out ? 0 : m.pos))]));
  const y = pos => (((pos - 1) / (last - 1)) * 100).toFixed(2);
  const lines = [1, 10, 20].filter(n => n <= last);
  const startAt = rounds.findLastIndex(r => r.marks.length > 0);
  return `
    <section class="pf-section">
      <div class="pf-section-head"><h3>${title}</h3><div class="pf-legend">${legend}</div></div>
      <div class="pf-chart" role="img" aria-label="${esc(label)}">
        <div class="pf-axis">${lines.map(n => `<span style="top:${y(n)}%">${ordinal(n)}</span>`).join('')}<span class="pf-axis-out">Out</span></div>
        <div class="pf-plot">
          <div class="pf-grid">${lines.map(n => `<i style="top:${y(n)}%"></i>`).join('')}</div>
          ${rounds.map((r, i) => {
            const spots = [...r.marks.filter(m => !m.out).map(m => m.pos), ...(r.tick ? [r.tick] : [])];
            const top = Math.min(...spots), bottom = Math.max(...spots);
            return `<div class="pf-col${i === startAt ? ' is-on' : ''}" data-i="${i}">
              <div class="pf-lane">
                ${r.tick && bottom > top ? `<i class="pf-link" style="top:${y(top)}%;bottom:${(100 - y(bottom)).toFixed(2)}%"></i>` : ''}
                ${r.tick ? `<i class="pf-tick" style="top:${y(r.tick)}%"></i>` : ''}
                ${r.marks.filter(m => !m.out).map(m => `<b class="pf-mark${m.win ? ' is-win' : ''}${m.dim ? ' is-dim' : ''}${m.side ? ` is-${m.side}` : ''}" style="top:${y(m.pos)}%;${m.dim ? '' : `background:${m.color};color:${textOn(m.color)}`}">${m.pos}</b>`).join('')}
              </div>
              <div class="pf-out">${r.marks.filter(m => m.out).map(m => `<i style="background:${m.color}"></i>`).join('')}</div>
              <span class="pf-round">${r.round}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
      <p class="pf-detail">${rounds[startAt]?.detail || ''}</p>
      ${rounds.map((r, i) => `<template data-detail="${i}">${r.detail}</template>`).join('')}
    </section>`;
}

function bindSeasonChart(modal) {
  const plot = modal.querySelector('.pf-plot');
  if (!plot) return;
  const out = modal.querySelector('.pf-detail');
  const pick = e => {
    const col = e.target.closest('.pf-col');
    if (!col || col.classList.contains('is-on')) return;
    plot.querySelector('.is-on')?.classList.remove('is-on');
    col.classList.add('is-on');
    out.innerHTML = modal.querySelector(`template[data-detail="${col.dataset.i}"]`).innerHTML;
  };
  plot.addEventListener('pointerover', pick);
  plot.addEventListener('click', pick);
}

/** Shared races of two drivers in the same team; null if they never raced together. */
export function compareTeammates(a, b, teamName = null) {
  const duel = { gps: 0, sprints: 0, race: [0, 0], sprint: [0, 0], quali: [0, 0], points: [0, 0], teams: new Set() };
  const byKey = new Map((b.allResults || []).map(r => [`${r.session_key}|${!!r.isSprint}`, r]));
  const qa = new Map((a.qualiEntries || []).map(q => [q.meeting_key, q.position]));
  const qb = new Map((b.qualiEntries || []).map(q => [q.meeting_key, q.position]));
  const ahead = (pair, x, y) => { if (x < y) pair[0]++; else if (y < x) pair[1]++; };

  for (const ra of a.allResults || []) {
    const rb = byKey.get(`${ra.session_key}|${!!ra.isSprint}`);
    if (!rb || ra.status === 'ABSENT' || rb.status === 'ABSENT') continue;
    if (!ra.team_name || ra.team_name === 'Unknown' || ra.team_name !== rb.team_name || (teamName && ra.team_name !== teamName)) continue;
    duel.teams.add(ra.team_name);
    duel.points[0] = round2(duel.points[0] + (ra.points || 0));
    duel.points[1] = round2(duel.points[1] + (rb.points || 0));
    const bothOut = ra.status === 'DNS' && rb.status === 'DNS';
    if (ra.isSprint) {
      duel.sprints++;
      if (!bothOut) ahead(duel.sprint, ra.position, rb.position);
    } else {
      duel.gps++;
      if (!bothOut) ahead(duel.race, ra.position, rb.position);
      if (qa.get(ra.meeting_key) && qb.get(ra.meeting_key)) ahead(duel.quali, qa.get(ra.meeting_key), qb.get(ra.meeting_key));
    }
  }
  return duel.gps + duel.sprints > 0 ? duel : null;
}

/** @param pairs [{ a, b, duel }]; names in `links` open that driver */
export function duelSection(title, pairs, { linkA = true } = {}) {
  if (!pairs.length) return '';
  const name = (d, link) => (link
    ? `<button type="button" class="pf-link-btn" data-open-driver="${esc(d.name_acronym)}">${esc(surname(d))}</button>`
    : `<span>${esc(surname(d))}</span>`);
  const row = (label, [x, y]) => `
    <tr>
      <th scope="row">${label}</th>
      <td class="${x > y ? 'is-ahead' : ''}">${x}</td>
      <td class="pf-split"><div><i style="width:${x + y > 0 ? (x / (x + y)) * 100 : 50}%"></i></div></td>
      <td class="${y > x ? 'is-ahead' : ''}">${y}</td>
    </tr>`;
  return `
    <section class="pf-section">
      <h3>${title}</h3>
      ${pairs.map(({ a, b, duel }) => `
        <table class="pf-duel">
          <thead><tr><td></td><th scope="col" colspan="2">${name(a, linkA)}</th><th scope="col">${name(b, true)}</th></tr></thead>
          <tbody>
            ${duel.gps ? row('Ahead in races', duel.race) : ''}
            ${duel.quali[0] + duel.quali[1] ? row('Ahead in qualifying', duel.quali) : ''}
            ${duel.sprints ? row('Ahead in sprints', duel.sprint) : ''}
            ${row('Points', duel.points)}
          </tbody>
        </table>
        ${pairs.length > 1 ? `<p class="pf-note">${count(duel.gps, 'race')} together</p>` : ''}
      `).join('')}
      <button type="button" class="text-btn" data-compare>Compare any two drivers</button>
    </section>`;
}

/** Folded section */
export function fold(title, html) {
  return html ? `<details class="pf-fold"><summary>${title}<i class="ic ic-chevdown" aria-hidden="true"></i></summary>${html}</details>` : '';
}

/** @param groups [[heading, [[label, value]]]]; empty values are left out */
export function numberGroups(groups) {
  return `<div class="pf-numbers">${groups.map(([heading, rows]) => {
    const filled = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
    return filled.length ? `<div><h4>${heading}</h4><dl>${filled.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl></div>` : '';
  }).join('')}</div>`;
}

/** @param head [label, isNumber]; rows are arrays of html */
export function resultsTable(head, rows) {
  if (!rows.length) return '';
  const cls = i => (head[i][1] ? ' class="pf-num"' : '');
  return `
    <div class="pf-table-wrap"><table class="pf-table">
      <thead><tr>${head.map(([l], i) => `<th scope="col"${cls(i)}>${l}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${cls(i)}>${c}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

/** A finishing position in a table: wins gold, points finishes bright, the rest quiet. */
export function resultCell(r) {
  if (!r || r.status === 'ABSENT') return '<span class="pf-res">–</span>';
  if (!isFinish(r)) return `<span class="pf-res is-out">${esc(r.status)}</span>`;
  return `<span class="pf-res${r.position === 1 ? ' is-win' : r.points > 0 ? ' is-pts' : ''}">${r.position}</span>`;
}

/** Rounds of the season in date order, sprint and Grand Prix of a weekend together. */
export function groupMeetings(sessions) {
  const map = new Map();
  for (const s of [...sessions].sort((a, b) => new Date(a.date_end) - new Date(b.date_end))) {
    const key = s.meeting_key || s.session_key;
    if (!map.has(key)) map.set(key, { key, circuit: s.circuit_short_name || s.country_name || 'Grand Prix', race: null, sprint: null });
    map.get(key)[s.session_name === 'Sprint' ? 'sprint' : 'race'] = s;
  }
  return [...map.values()].map((m, i) => ({ ...m, round: i + 1 }));
}

/** Acronym of whoever set the fastest lap in a Grand Prix */
export function fastestLapBy(race) {
  if (!race?.fastest_lap_driver) return null;
  return (race.drivers || []).find(d => d.driver_number === race.fastest_lap_driver)?.name_acronym || null;
}
