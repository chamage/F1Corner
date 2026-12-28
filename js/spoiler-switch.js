// =============================================
// PITCORNER — The "Hide new results" switch and the buttons that show a hidden result
// What is hidden, and how, is in spoilers.js.
// =============================================

import { getMeetings } from './api.js';
import { ask } from './ask.js';
import { hideAfter, isHiding, showAll, showUntil } from './spoilers.js';

/** The Grand Prix weekend that started last */
async function latestWeekend() {
  const year = new Date().getFullYear();
  for (const y of [year, year - 1]) {
    const started = (await getMeetings(y).catch(() => [])).filter(m => m.meeting_name.includes('Grand Prix') && !m.is_cancelled && new Date(m.date_start) <= new Date());
    if (started.length) return started.reduce((a, b) => (new Date(b.date_start) > new Date(a.date_start) ? b : a));
  }
  return null;
}

async function turnOn() {
  const last = await latestWeekend(), name = last?.meeting_name.replace(' Grand Prix', ' GP');
  const from = await ask({
    title: 'Hide new results?',
    text: 'Results, standings and winners stay hidden on every page until you choose to see them. Good for watching a race later.',
    options: [
      ...(last ? [{ value: last.date_start, label: `From the ${name}`, note: 'Hides that weekend and everything after it.' }] : []),
      { value: 'now', label: 'From now on', note: 'Everything up to now stays visible.' }
    ]
  });
  if (from) hideAfter(from === 'now' ? Date.now() : from);
}

async function turnOff() {
  if (await ask({
    title: 'Show all results?',
    text: 'Every result you haven\'t seen yet will appear, and new ones will no longer be hidden.',
    no: 'Keep them hidden',
    options: [{ value: true, label: 'Show all' }]
  })) showAll();
}

function draw() {
  const on = isHiding();
  for (const b of document.querySelectorAll('[data-hide-switch]')) {
    b.setAttribute('aria-pressed', String(on));
    b.innerHTML = `<i class="ic ic-eye${on ? 'off' : ''}" aria-hidden="true"></i><span>${on ? 'New results hidden' : 'Hide new results'}</span>`;
  }
}

/** A button that shows everything up to the end of a session */
export const showButton = (session, label, look = '') => `<button type="button" class="${look}" data-show-until="${session.date_end}"><i class="ic ic-eye" aria-hidden="true"></i><span>${label}</span></button>`;

export function initSpoilerSwitch() {
  draw();
  window.addEventListener('pitcorner:hiding-changed', draw);
  document.addEventListener('click', e => {
    const show = e.target.closest('[data-show-until]');
    if (show) return showUntil(show.dataset.showUntil);
    if (e.target.closest('[data-hide-switch]')) return isHiding() ? turnOff() : turnOn();
  });
}
