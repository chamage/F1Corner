// Runs before the page is drawn. If it holds results newer than what the visitor wants to see, those stay hidden
// until js/page.js has sorted out which ones. The setting is explained in js/spoilers.js.
try {
  const until = Date.parse(JSON.parse(localStorage.getItem('pitcorner_hide_results')).until);
  if (Date.parse(document.documentElement.dataset.results) > until) document.documentElement.classList.add('is-held');
} catch { /* nothing is hidden */ }
