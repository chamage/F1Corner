// =============================================
// PITCORNER — The games: their shared page, the switch between them and the tiles on Home
// A game is { id: its address, tab, title, icon, store, daily, load(), draw(box, day), home(day), act: { name(day, button) } }.
// =============================================

import { driverGame } from './daily.js';
import { dayNumber, untilTomorrow } from './daily-engine.js';
import { clock, onRedraw } from './game-parts.js';
import { gridGame } from './grid.js';
import { linkGame } from './link.js';
import { drawEntries, findNextRace, podiumGame } from './podium.js';
import { trackGame } from './track-game.js';
import { $ } from './utils.js';
import { currentPage, hrefOf } from './router.js';

const GAMES = [driverGame, gridGame, trackGame, linkGame]; // a new puzzle every day
const PAGES = [...GAMES, podiumGame]; // Predict the podium goes with the races, but is built the same way
/** Addresses that open the page of the games */
export const GAME_TABS = PAGES.map(g => g.id);

const opened = () => PAGES.find(g => g.id === currentPage());
let ready = null; // the game whose data is there
let shownDay = null;

function drawHome() {
  drawEntries();
  const el = $('#home-games'), day = dayNumber();
  el.innerHTML = GAMES.map(g => {
    const { text, done, streak } = g.home(day);
    return `<a href="${hrefOf(g.id)}" class="${done ? 'is-done' : ''}">
      <i class="ic ic-${g.icon}" aria-hidden="true"></i>
      <span><b>${g.title}</b><small>${text}</small></span>
      ${streak ? `<em title="${streak} day${streak === 1 ? '' : 's'} in a row">${streak}<span class="sr-only"> day${streak === 1 ? '' : 's'} in a row</span></em>` : ''}</a>`;
  }).join('');
}

function draw() {
  const game = opened();
  if (!game || ready !== game) return;
  shownDay = dayNumber();
  game.draw($('#daily-game'), shownDay);
}

async function open() {
  const game = opened(), box = $('#daily-game');
  if (!game) return;
  $('#game-title').textContent = game.title;
  $('#game-tabs').hidden = !GAMES.includes(game);
  $('#game-tabs').innerHTML = GAMES.map(g => `<a href="${hrefOf(g.id)}"${g === game ? ' aria-current="page"' : ''}><i class="ic ic-${g.icon}" aria-hidden="true"></i>${g.tab}</a>`).join('');
  $('#daily-said').textContent = '';
  if (ready !== game) box.innerHTML = '<div class="skeleton skeleton-row"></div>'.repeat(3);
  ready = null;
  try {
    await game.load();
  } catch (err) {
    if (opened() !== game) return;
    console.error(`[Games] ${game.title} could not be loaded:`, err);
    box.innerHTML = '<div class="no-data"><div class="no-data-text">The game could not be loaded. Check your connection.</div><button type="button" class="text-btn">Try again</button></div>';
    box.querySelector('button').onclick = open;
    return;
  }
  if (opened() !== game) return; // another one was chosen meanwhile
  ready = game;
  draw();
  drawHome();
}

export function initGames() {
  onRedraw(() => { draw(); drawHome(); });
  $('#daily-game').addEventListener('click', e => {
    const b = e.target.closest('[data-do]');
    if (b && ready) ready.act[b.dataset.do]?.(shownDay, b);
  });
  window.addEventListener('pitcorner:page', () => { if (opened()) open(); else drawHome(); });
  // Clues and points follow what the visitor wants to see
  window.addEventListener('pitcorner:hiding-changed', () => { if (opened()) open(); else drawHome(); });
  // Played in another tab
  window.addEventListener('storage', e => { if (PAGES.some(g => g.store === e.key)) { draw(); drawHome(); } });
  let homeDay = dayNumber();
  setInterval(() => {
    const day = dayNumber();
    if (day !== homeDay) {
      homeDay = day;
      drawHome();
      draw();
    }
    for (const el of document.querySelectorAll('#daily-game [data-until]')) {
      const until = Number(el.dataset.until), left = until ? until - Date.now() : untilTomorrow();
      el.textContent = clock(left);
      if (left <= 0) { draw(); break; } // the race has started
    }
  }, 1000);
  drawHome();
  findNextRace();
  setInterval(findNextRace, 300000); // picks open and close while the page stays open
  open();
}
