// =============================================
// PITCORNER — Results that stay hidden until the visitor wants to see them
// One moment decides everything: sessions that ended after it are hidden, everything before it is shown.
// getSeasonData() and loadCareers() cut their data off there, so no page can give a result away by itself.
// The switch and the "Show" buttons are in spoiler-switch.js.
// =============================================

const STORE = 'pitcorner_hide_results'; // { until: ISO date }, only there while results are hidden

function read() {
  try {
    const until = JSON.parse(localStorage.getItem(STORE))?.until;
    return Number.isNaN(Date.parse(until)) ? null : until;
  } catch { return null; }
}

/** The end of the last session that may be shown, or null when nothing is hidden */
export const seenUntil = read;
export const isHiding = () => read() !== null;
/** date: when a session ended */
export function isHidden(date) {
  const until = read();
  return until !== null && Date.parse(date) > Date.parse(until);
}
export const isOver = date => new Date(date) < new Date();
/** It is over, and the visitor has not seen it yet */
export const isUnseen = date => isOver(date) && isHidden(date);

function changed(more) {
  window.dispatchEvent(new CustomEvent('pitcorner:hiding-changed', { detail: { more } }));
}

/** more: whether there is now more to see than before */
export function hideAfter(date) {
  localStorage.setItem(STORE, JSON.stringify({ until: new Date(date).toISOString() }));
  changed(false);
}
export function showUntil(date) {
  if (!isHidden(date)) return;
  localStorage.setItem(STORE, JSON.stringify({ until: new Date(date).toISOString() }));
  changed(true);
}
export function showAll() {
  localStorage.removeItem(STORE);
  changed(true);
}
// Switched in another tab of the browser
if (typeof window !== 'undefined') window.addEventListener('storage', e => { if (e.key === STORE) changed(false); });
