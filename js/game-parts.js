// =============================================
// PITCORNER — What the games share: the parts of their pages and how to redraw them
// =============================================

import { FIRST_DAY, untilTomorrow } from './daily-engine.js';
import { drawCard, showCard } from './share-card.js';
import { $ } from './utils.js';
import { hrefOf } from './router.js';

const SITE = 'https://pitcorner.com/';
const files = {};
let redrawAll = () => {};

/** games.js says here how to draw the open game and the tiles on Home again */
export const onRedraw = fn => { redrawAll = fn; };

/** Draws the open game again, moves the keyboard to `focus` and, with toTop, scrolls up to the result */
export function redraw(focus = null, toTop = false) {
  redrawAll();
  if (focus) $('#daily-game').querySelector(focus)?.focus({ preventScroll: true });
  if (toTop) window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** Read out by screen readers */
export const announce = words => { $('#daily-said').textContent = words; };

/** data/{name}.json, loaded once */
export function loadDays(name) {
  files[name] ||= fetch(`./data/${name}.json`).then(r => (r.ok ? r.json() : Promise.reject(new Error(`${name}.json: ${r.status}`)))).catch(err => {
    delete files[name];
    throw err;
  });
  return files[name];
}

export function noPuzzle(box) {
  box.innerHTML = '<div class="no-data"><div class="no-data-text">There is no puzzle for today. Check the date on your device, or come back later.</div></div>';
}

export function dateOf(day) {
  const [y, m, d] = FIRST_DAY.split('-').map(Number);
  return new Date(y, m - 1, d + day - 1).toLocaleDateString('en', { month: 'long', day: 'numeric' });
}

/** "2d 03:12:45" */
export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), days = Math.floor(s / 86400);
  return `${days ? `${days}d ` : ''}${[(s / 3600) % 24, (s / 60) % 60, s % 60].map(v => String(Math.floor(v)).padStart(2, '0')).join(':')}`;
}

/** Counts down to midnight, or to a moment in ms. games.js keeps it ticking. */
export const clockHtml = (until = 0) => `<b data-until="${until}">${clock(until ? until - Date.now() : untilTomorrow())}</b>`;
export const nextHtml = words => `<p>${words} in ${clockHtml()}</p>`;
export const shareHtml = '<button type="button" class="dg-guess" data-do="share"><i class="ic ic-send" aria-hidden="true"></i><span>Share result</span></button>';

export const statsHtml = list => `<dl class="pf-stats">${list.map(([v, l]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

/** Bars with how often each result happened: [[label, times], ...]; on: today's */
export function countsHtml(title, list, on) {
  const most = Math.max(1, ...list.map(x => x[1]));
  return `<div><h4 class="rp-title">${title}</h4><ol class="dg-counts">${list.map(([label, n], i) =>
    `<li class="${i === on ? 'is-on' : ''}"><span>${label}</span><i style="width:${(n / most) * 100}%"></i><b>${n}</b></li>`).join('')}</ol></div>`;
}

/** Makes the picture and opens the window to pass it on. page: the game's id, for its address */
export async function shareCard(button, name, page, card) {
  button.disabled = true;
  try {
    showCard(await drawCard(card), { name: `pitcorner-${name}`, text: SITE + hrefOf(page) });
  } catch (err) {
    console.error('[Games] The picture could not be made:', err);
    button.querySelector('span').textContent = 'The picture could not be made';
  }
  button.disabled = false;
}
