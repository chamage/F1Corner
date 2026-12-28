// =============================================
// PITCORNER — The pages about one driver, team, season, race or Grand Prix, and the lists of them
// They are finished files, made by scripts/build-pages.mjs. This only makes the lists
// searchable and keeps results out of sight that the visitor hides (spoilers.js).
// =============================================

import { driverHtml } from './career.js';
import { loadCareers } from './career-stats.js';
import { loadPhotos, photoKey } from './driver-photos.js';
import { NUMBERS, WORDS, driverList, teamList } from './history.js';
import { isHidden } from './spoilers.js';
import { teamHtml } from './team-career.js';
import { teamsOf } from './team-stats.js';

document.addEventListener('error', e => { if (e.target.dataset?.imgError) e.target.style.display = 'none'; }, true);
// Some may have failed before this script was there
for (const img of document.querySelectorAll('img[data-img-error]')) if (img.complete && img.currentSrc && !img.naturalWidth) img.style.display = 'none';

// ── Results the visitor hides ──

const page = document.documentElement, main = document.querySelector('main');

async function sortOut() {
  const held = isHidden(page.dataset.results);
  if (!held) return page.classList.remove('is-held');
  page.classList.add('is-held');
  const { driver, team } = main.dataset, box = document.querySelector('[data-list]');
  if (driver || team) {
    // Drawn again as it was before those races
    const [careers] = await Promise.all([loadCareers(), loadPhotos()]), one = driver ? careers.find(driver) : teamsOf(careers).find(team);
    if (!one) return; // the only races are the hidden ones
    document.querySelector('[data-new]').innerHTML = driver ? driverHtml(careers, one) : teamHtml(careers, one);
    page.classList.remove('is-held');
    return;
  }
  if (box) {
    const [careers] = await Promise.all([loadCareers(), loadPhotos()]);
    box.innerHTML = box.dataset.list === 'drivers' ? driverList(careers) : teamList(careers);
    page.classList.remove('is-held');
    return;
  }
  for (const el of document.querySelectorAll('[data-new]')) if (el.dataset.new && !isHidden(el.dataset.new)) el.removeAttribute('data-new');
}
sortOut().catch(err => console.error('[Page] Could not be drawn without the hidden results:', err)).then(finder);
document.querySelector('[data-show]')?.addEventListener('click', () => { page.classList.remove('is-held'); finder(); });

// ── The lists: search, filters and order. What was chosen is in the address, so the way back leads to the same list. ──

// ── The tracks of a Grand Prix: press one to see only its winners ──

const tracks = [...document.querySelectorAll('[data-track]')];
function only(chosen) {
  const said = document.querySelector('#winners .hx-said'), name = chosen?.querySelector('b').textContent, rows = [...document.querySelectorAll('[data-on]')];
  tracks.forEach(t => t.setAttribute('aria-pressed', t === chosen));
  for (const r of rows) r.hidden = chosen ? r.dataset.on !== chosen.dataset.track : 'other' in r.dataset;
  for (const h of document.querySelectorAll('.hx-decade')) h.hidden = !h.nextElementSibling.querySelector('li:not([hidden])');
  said.textContent = chosen ? `Every race at ${name}. ` : '';
  if (chosen) said.append(Object.assign(document.createElement('button'), { type: 'button', textContent: 'Show all', onclick: () => only(null) }));
}
for (const t of tracks) {
  t.onclick = () => {
    const chosen = t.getAttribute('aria-pressed') === 'true' ? null : t;
    only(chosen);
    if (chosen) document.querySelector('#winners').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
}

function finder() {
  const list = document.querySelector('.hx-cards'), find = document.querySelector('.hx-find');
  if (!list) return;
  const input = find.querySelector('input'), chips = [...find.querySelectorAll('[data-chip]')], picks = [...find.querySelectorAll('[data-pick]')];
  const said = document.querySelector('.hx-said'), more = document.querySelector('.hx-more');
  const clean = text => ` ${photoKey(text)}`.replace(/[-(]/g, ' ');
  const held = page.classList.contains('is-held');
  const cards = [...list.children].map((li, i) => {
    const shown = li.cloneNode(true), big = li.querySelector('em');
    if (held) shown.querySelectorAll('[data-new]').forEach(e => e.remove()); // a search must not give a result away
    return { li, i, text: clean([...shown.querySelectorAll('b, .hx-key')].filter(e => !e.closest('em')).map(e => e.textContent).join(' ')), n: Object.fromEntries((li.dataset.n || '').split(',').map((v, j) => [NUMBERS[j], Number(v)])),
      kinds: (li.dataset.k || '').split(' '), decades: (li.dataset.d || '').split(' '), country: li.dataset.c || '', name: photoKey(li.dataset.s || li.querySelector('b').textContent), big, first: big?.innerHTML };
  });
  const ORDERS = {
    best: (a, b) => a.i - b.i, name: (a, b) => a.name.localeCompare(b.name), new: (a, b) => b.n.first - a.n.first || a.i - b.i, old: (a, b) => a.n.first - b.n.first || a.i - b.i,
    ...Object.fromEntries(Object.keys(WORDS).map(k => [k, (a, b) => b.n[k] - a.n[k] || a.i - b.i]))
  };
  let all = false;
  const now = () => ({ q: input.value.trim(), show: chips.find(c => c.getAttribute('aria-pressed') === 'true').dataset.chip, ...Object.fromEntries(picks.map(p => [p.dataset.pick, p.selectedIndex ? p.value : ''])) });
  const draw = () => {
    const { q, show, order, decade, country } = now(), words = clean(q).split(/\s+/).filter(Boolean);
    const fits = cards.filter(c => words.every(w => c.text.includes(` ${w}`)) && (!show || c.kinds.includes(show)) && (!decade || c.decades.includes(decade)) && (!country || c.country === country));
    fits.sort(ORDERS[order || picks.find(p => p.dataset.pick === 'order')?.options[0].value || 'best']);
    const few = !all && list.classList.contains('is-short') ? 60 : Infinity, rest = new Set(cards);
    fits.forEach((c, i) => { rest.delete(c); c.li.hidden = i >= few; });
    for (const c of rest) c.li.hidden = true;
    list.append(...fits.map(c => c.li));
    // The number on the card is the one the list is sorted by
    for (const c of fits) if (c.big) c.big.innerHTML = WORDS[order] ? `<b>${c.n[order]}</b><small>${WORDS[order][c.n[order] === 1 ? 0 : 1]}</small>` : c.first;
    const chosen = q || show || decade || country;
    said.textContent = !fits.length ? 'Nothing fits. Try another name or fewer filters. ' : chosen ? `${fits.length} found. ` : '';
    if (chosen) said.append(Object.assign(document.createElement('button'), { type: 'button', textContent: 'Clear', onclick: () => { input.value = ''; press(chips[0]); picks.forEach(p => { if (p.dataset.pick !== 'order') p.selectedIndex = 0; }); all = false; change(); input.focus(); } }));
    more.hidden = fits.length <= few;
    more.textContent = `Show all ${fits.length}`;
    list.classList.add('is-ready');
  };
  const change = () => {
    draw();
    const chosen = new URLSearchParams(Object.entries(now()).filter(([, v]) => v)).toString();
    history.replaceState(null, '', window.location.pathname + (chosen ? `?${chosen}` : ''));
  };
  const press = chip => chips.forEach(c => c.setAttribute('aria-pressed', c === chip));

  const asked = new URLSearchParams(window.location.search);
  if (asked.has('q')) input.value = asked.get('q');
  const chip = chips.find(c => c.dataset.chip === asked.get('show'));
  if (chip) press(chip);
  for (const p of picks) { const v = asked.get(p.dataset.pick); if (v && [...p.options].some(o => o.value === v)) p.value = v; else p.selectedIndex = 0; }
  input.oninput = change;
  chips.forEach(c => { c.onclick = () => { press(c); change(); }; });
  picks.forEach(p => { p.onchange = change; });
  more.onclick = () => { all = true; draw(); };
  draw();
}
