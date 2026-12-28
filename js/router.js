// =============================================
// PITCORNER — Which page is open. Every page has a real address (/standings), and changing pages doesn't load the site again.
// Whoever wants to know about a change listens to 'pitcorner:page' on window.
// =============================================

import { PAGES, inWords } from './pages.js';

const byId = id => PAGES.find(p => p.id === id);
const lastPart = path => path.slice(path.lastIndexOf('/') + 1).replace(/\.html$/, '');
const byPath = path => PAGES.find(p => p.path === lastPart(path).replace(/^index$/, ''));

/** The address of a page. All pages are next to each other, so this works from each of them. */
export const hrefOf = id => byId(id).path || './';
/** The page that is open, as in PAGES */
export const currentPage = () => (byPath(window.location.pathname) || PAGES[0]).id;

function changed() {
  document.title = inWords(byId(currentPage()).title);
  window.dispatchEvent(new Event('pitcorner:page'));
}

export function goTo(id) {
  if (id === currentPage()) return;
  window.history.pushState(null, '', hrefOf(id));
  setTimeout(changed); // first the caller finishes, such as choosing the race to show there
}

/** Addresses from before (/#standings) are in bookmarks and in shared results */
function fromOldAddress() {
  const old = byId(window.location.hash.slice(1));
  if (old) window.history.replaceState(null, '', hrefOf(old.id));
  return Boolean(old);
}

export function initRouter() {
  fromOldAddress();
  document.title = inWords(byId(currentPage()).title);
  window.addEventListener('hashchange', () => { if (fromOldAddress()) changed(); });
  window.addEventListener('popstate', () => { if (!window.location.hash) changed(); });
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href]');
    if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (link.target || link.getAttribute('href').startsWith('#') || link.origin !== window.location.origin) return;
    const page = byPath(link.pathname);
    if (!page) return;
    e.preventDefault();
    if (page.id === currentPage()) window.scrollTo({ top: 0, behavior: 'smooth' });
    else goTo(page.id);
  });
}
