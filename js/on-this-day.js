// =============================================
// PITCORNER — On this day: moments from F1 history on Home
// data/days/MM.json is made by scripts/build-on-this-day.mjs, which also explains what is in it.
// =============================================

import { isHidden } from './spoilers.js';
import { esc } from './profile-modal.js';
import { $ } from './utils.js';
import { driverPath, linkTo } from './links.js';

const months = new Map();
let shown = 0; // which of the day's moments is open
let drawn = ''; // the date on screen

const monthOf = month => {
  if (!months.has(month)) months.set(month, fetch(`./data/days/${month}.json`).then(r => (r.ok ? r.json() : Promise.reject(new Error(`days: ${r.status}`)))).catch(err => { months.delete(month); throw err; }));
  return months.get(month);
};

export async function drawOnThisDay(focus = false) {
  const el = $('#on-this-day'), now = new Date(), today = now.toDateString();
  if (drawn !== today) shown = 0;
  let moments = [];
  try {
    moments = ((await monthOf(String(now.getMonth() + 1).padStart(2, '0')))[now.getDate()] || []).filter(m => m.y < now.getFullYear() && !(m.e && isHidden(m.e)));
  } catch (err) {
    console.warn('[On this day] Could not be loaded:', err.message);
  }
  drawn = today;
  el.hidden = !moments.length;
  if (!moments.length) return;
  shown = Math.min(shown, moments.length - 1);
  const m = moments[shown], date = now.toLocaleDateString('en', { month: 'long', day: 'numeric' });
  el.innerHTML = `
    <div class="td-year" aria-hidden="true">${m.y}</div>
    <div class="td-what">
      <h2 id="on-this-day-title">${m.r ? `On this day, ${date}` : 'From the history books'}</h2>
      <p>${m.r ? `<b>${m.y} ${esc(m.r)}.</b> ` : `<b>${m.y} season.</b> `}${esc(m.t)}</p>
      <div class="td-links">
        ${m.r ? `<button type="button" class="text-btn" data-open-race="${esc(m.m)}" data-year="${m.y}">See the race</button>` : ''}
        ${linkTo(driverPath(m.d), `${esc(m.d)}'s career`, 'text-btn')}
      </div>
    </div>
    ${moments.length > 1 ? `<div class="td-years" role="group" aria-label="More from this day">${moments.map((x, i) => `<button type="button" data-moment="${i}" aria-pressed="${i === shown}">${x.y}</button>`).join('')}</div>` : ''}`;
  if (focus) el.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
}

/** @param openRace called with a season and the race to open */
export function initOnThisDay(openRace) {
  $('#on-this-day').addEventListener('click', e => {
    const race = e.target.closest('[data-open-race]'), other = e.target.closest('[data-moment]');
    if (race) return openRace(Number(race.dataset.year), race.dataset.openRace);
    if (!other) return;
    shown = Number(other.dataset.moment);
    drawOnThisDay(true);
  });
  window.addEventListener('pitcorner:hiding-changed', () => drawOnThisDay());
  // A page left open goes on to the next day
  setInterval(() => { if (new Date().toDateString() !== drawn) drawOnThisDay(); }, 30000);
  drawOnThisDay();
}
