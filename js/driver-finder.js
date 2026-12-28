// =============================================
// PITCORNER — The window to find any driver since 1950
// =============================================

import { photoKey } from './driver-photos.js';
import { count, esc } from './profile-modal.js';

const LISTED = 50; // drivers shown before searching

export const span = ({ from, to }) => (from === to ? String(from) : `${from}–${to}`);
/** "2007–2012, 2025": years in a row become one stretch */
export function stretches(years) {
  const parts = [];
  for (const y of [...years].sort((a, b) => a - b)) {
    if (parts.at(-1)?.to === y - 1) parts.at(-1).to = y; else parts.push({ from: y, to: y });
  }
  return parts.map(span).join(', ');
}
export const flagOf = d => (d.flag ? `<img class="at-flag" src="https://flagcdn.com/w40/${esc(d.flag)}.png" alt="" loading="lazy" data-img-error="hide">` : '');

/** A window with a search field. Resolves with the driver (or team, when the list has those), or null when closed.
 * @param careers from loadCareers(); current: the driver on screen
 * @param example, label: the search field; note: d => a word beside the name, with namesOnly
 * @param namesOnly leaves out everything that would give a game away, and lists by surname instead of success */
export function findDriver(careers, current, { title = 'Choose a driver', none = 'No driver with that name has raced in Formula 1 since 1950.', namesOnly = false, note = null, example = 'Name, for example Senna', label = 'Find a driver' } = {}) {
  const box = document.createElement('dialog');
  box.className = `ask at-find${namesOnly ? ' is-names' : ''}`;
  box.setAttribute('aria-labelledby', 'at-find-title');
  box.innerHTML = `
    <div class="at-find-top">
      <h2 id="at-find-title">${title}</h2>
      <button type="button" class="ask-no">Cancel</button>
      <input type="search" placeholder="${example}" aria-label="${label}" autocomplete="off" spellcheck="false">
    </div>
    <div class="at-found"></div>
    <p class="at-more" role="status"></p>`;
  const input = box.querySelector('input'), found = box.querySelector('.at-found');
  const all = namesOnly ? [...careers.drivers].sort((a, b) => a.last.localeCompare(b.last) || a.full_name.localeCompare(b.full_name)) : careers.drivers;
  const most = namesOnly ? all.length : LISTED;
  let shown = [];
  const list = () => {
    const words = photoKey(input.value).split(' ').filter(Boolean);
    // "sch" finds Schumacher and Scheckter, but not every name with those letters inside
    const hits = all.filter(d => words.every(w => ` ${photoKey(d.full_name)}`.replace(/-/g, ' ').includes(` ${w}`)));
    shown = hits.slice(0, most);
    found.innerHTML = shown.map((d, i) => `<button type="button" data-i="${i}" aria-current="${d === current}">
      ${namesOnly ? `<b>${esc(d.full_name)}</b>${note ? `<small>${esc(note(d))}</small>` : ''}` : `${flagOf(d)}<b>${esc(d.full_name)}</b><small>${span({ from: d.years[0], to: d.years.at(-1) })}</small><span>${[d.titles && count(d.titles, 'title'), d.wins ? count(d.wins, 'win') : count(d.races, 'race')].filter(Boolean).join(', ')}</span>`}</button>`).join('');
    box.querySelector('.at-more').textContent = !hits.length ? none
      : hits.length > most ? `${hits.length - most} more. Type a name to find them.` : '';
    found.scrollTop = 0;
  };
  return new Promise(resolve => {
    let answer = null;
    const cancel = () => box.close(), pick = i => { if (shown[i]) { answer = shown[i]; box.close(); } };
    input.oninput = list;
    found.onclick = e => { const b = e.target.closest('[data-i]'); if (b) pick(b.dataset.i); };
    box.querySelector('.ask-no').onclick = cancel;
    box.onpointerdown = e => {
      const r = box.getBoundingClientRect();
      if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) cancel();
    };
    box.onkeydown = e => {
      e.stopPropagation();
      const buttons = [...found.children], at = buttons.indexOf(document.activeElement);
      if (e.key === 'Enter' && e.target === input) { e.preventDefault(); pick(0); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = at + (e.key === 'ArrowDown' ? 1 : -1);
        (next < 0 ? input : buttons[Math.min(next, buttons.length - 1)])?.focus();
      }
    };
    window.addEventListener('pitcorner:page', cancel);
    box.onclose = () => { window.removeEventListener('pitcorner:page', cancel); box.remove(); resolve(answer); };
    document.body.append(box);
    list();
    box.showModal();
    input.focus();
  });
}
