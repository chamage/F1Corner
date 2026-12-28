// Makes the pages search engines and shared links open, and sitemap.xml:
//   standings.html, races.html, ...: index.html with its own title, description and opened section. The words are in js/pages.js.
//   driver/, team/, season/, race/, grand-prix/ and the lists of them: finished pages without the app, from info-pages.mjs.
// Runs after build-careers.mjs, so titles with a season and the dates in the sitemap stay right. Needs no network.
//
//   node scripts/build-pages.mjs
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { FOLDERS } from '../js/links.js';
import { PAGES, inWords, seasonNow } from '../js/pages.js';
import { infoPages } from './info-pages.mjs';

const SITE = 'https://pitcorner.com/', DATA = process.env.OUT_DIR || 'data', TO = process.env.PAGES_DIR || '.';
const year = seasonNow(process.env.TODAY ? new Date(process.env.TODAY) : new Date());
const escape = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const template = (await readFile('index.html', 'utf8')).replace(/\r\n/g, '\n');

/** Replaces something that has to be there exactly once, so a change in index.html can't break the pages unseen */
function swap(html, find, to) {
  const n = html.split(find).length - 1;
  if (n !== 1) throw new Error(`index.html has ${n} times: ${find}`);
  return html.replace(find, () => to);
}
const between = (html, before, after, to) => {
  const from = html.indexOf(before), end = html.indexOf(after, from + before.length);
  if (from < 0 || end < 0) throw new Error(`index.html has no ${before}`);
  return html.slice(0, from + before.length) + to + html.slice(end);
};

const home = PAGES[0];
for (const page of PAGES.slice(1)) {
  const title = escape(inWords(page.title, year)), about = escape(inWords(page.about, year)), url = SITE + page.path;
  let html = template;
  html = between(html, '<title>', '</title>', title);
  html = between(html, '<meta name="description" content="', '"', about);
  html = between(html, '<meta property="og:title" content="', '"', title);
  html = between(html, '<meta property="og:description" content="', '"', about);
  html = between(html, '<meta property="og:url" content="', '"', url);
  html = between(html, '<link rel="canonical" href="', '"', url);
  html = between(html, '<script type="application/ld+json">', '</script>', `\n${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'PitCorner', item: SITE }, { '@type': 'ListItem', position: 2, name: page.name, item: url }]
  }, null, 2)}\n  `);
  html = swap(html, `cmd-section active-tab" id="${home.section}"`, `cmd-section" id="${home.section}"`);
  html = swap(html, `<section class="section reveal" id="${page.section}"`, `<section class="section reveal active-tab" id="${page.section}"`);
  if (page.section === 'daily') html = between(html, 'id="game-title">', '<', page.name);
  html = swap(html, '<!DOCTYPE html>\n', '<!DOCTYPE html>\n<!-- Made from index.html by scripts/build-pages.mjs. Change that file instead. -->\n');
  await writeFile(`${TO}/${page.path}.html`, html);
}

// ── The pages without the app ──

const HEAD = between(between(template.slice(0, template.indexOf('<!-- PWA')), '<title>', '</title>', '{title}'), '<meta name="description" content="', '"', '{about}');
const footer = template.slice(template.indexOf('<nav class="footer-pages"'), template.indexOf('</nav>', template.indexOf('<nav class="footer-pages"')) + 6);
const tabs = PAGES.filter(p => ['dashboard', 'standings', 'calendar', 'h2h', 'althistory'].includes(p.id));
tabs.push({ id: 'history', path: 'drivers', name: 'History' });
const ICONS = { dashboard: 'home', standings: 'podium', calendar: 'flag', h2h: 'compare', althistory: 'whatif', history: 'trophy' };
/** The lists under History */
const LISTS = [['drivers', 'Drivers', 'helmet'], ['teams', 'Teams', 'car'], ['seasons', 'Seasons', 'calendar'], ['grands-prix', 'Grands Prix', 'flag']];
/** Relative addresses, one folder up for pages in a folder */
const rebase = (html, root) => html.replace(/(href|src)="(?!https?:|[/#.]|data:)([^"]*)"/g, `$1="${root}$2"`);

function infoHtml(p) {
  const root = p.path.includes('/') ? '../' : './', url = SITE + p.path, words = [escape(p.title), escape(p.about)];
  let head = HEAD.replace('{title}', () => words[0]).replace('{about}', () => words[1]);
  head = between(head, '<meta property="og:title" content="', '"', words[0]);
  head = between(head, '<meta property="og:description" content="', '"', words[1]);
  head = between(head, '<meta property="og:url" content="', '"', url);
  head = between(head, '<link rel="canonical" href="', '"', url);
  head = between(head, '<script type="application/ld+json">', '</script>', JSON.stringify({
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: [['PitCorner', ''], ...p.crumbs].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + path }))
  }).replace(/</g, '\\u003c'));
  head = head.replace(/<html lang="en">/, `<html lang="en"${p.end ? ` data-results="${p.end}"` : ''}>`).replace(/\n\s*<!-- (?!Open).*?-->/g, '').replace(/\n\s*\n/g, '\n');
  const link = (t, cls = '') => `<a href="${t.path || './'}"${cls && t.id === 'history' ? ` class="${cls}"` : ''}><i class="ic ic-${ICONS[t.id]}" aria-hidden="true"></i><span>${t.name}</span></a>`;
  const nav = tabs.map(t => link({ ...t, path: t.path || root }, 'active'));
  return `${rebase(head, root)}  <meta name="theme-color" content="#1a1c20">
${p.end ? `  <script src="${root}js/page-hold.js"></script>\n` : ''}</head>
<body class="is-page">
  <nav class="nav"><div class="nav-inner">
    <a href="${root}" class="nav-logo"><div class="nav-logo-icon">PIT</div><div class="nav-logo-text">Pit<span>Corner</span></div></a>
    <ul class="nav-links">${rebase(nav.map(a => `<li>${a}</li>`).join(''), root)}</ul>
    <div class="nav-right"></div>
  </div></nav>
  <main class="pg"${p.who ? ` data-${p.who[0]}="${escape(p.who[1])}"` : ''}>
    ${p.crumbs.length > 1 ? `<nav class="pg-crumbs" aria-label="Where you are">${p.crumbs.slice(0, -1).map(([name, path]) => `<a href="${root}${path}">${escape(name)}</a>`).join('')}</nav>`
      : `<nav class="tk-switch gm-tabs" aria-label="History">${LISTS.map(([path, name, icon]) => `<a href="${path}"${path === p.path ? ' aria-current="page"' : ''}><i class="ic ic-${icon}" aria-hidden="true"></i>${name}</a>`).join('')}</nav>`}
    ${p.end ? `<div class="pg-held"><p>You hide new results, and some of them are on this page.</p><button type="button" class="dg-guess" data-show>Show them here</button></div>` : ''}
    ${p.who && p.end ? `<div data-new>${p.body}</div>` : p.body}
  </main>
  <footer class="footer">
    <p class="footer-text"><strong>PitCorner</strong> — Made for F1 fans<br>
      Data powered by <a href="https://openf1.org" target="_blank" rel="noopener">OpenF1</a> &amp; <a href="https://api.jolpi.ca/ergast/" target="_blank" rel="noopener">Ergast F1</a> APIs<br>
      <small>Not affiliated with Formula 1, FIA, or any F1 teams. F1 and related marks are trademarks of Formula One Licensing B.V.</small></p>
    ${rebase(footer, root)}
  </footer>
  <nav class="mobile-bottom-nav" aria-label="Mobile Quick Navigation">${rebase(nav.join(''), root)}</nav>
  <script type="module" src="${root}js/page.js"></script>
</body>
</html>
`.replace(/\n\s*\n/g, '\n').replace(/\n {4,}/g, '\n');
}

const pages = await infoPages(), wanted = new Set(pages.map(p => `${p.path}.html`));
if (wanted.size !== pages.length) throw new Error('Two pages have the same address');
for (const folder of FOLDERS) await mkdir(`${TO}/${folder}`, { recursive: true });
await Promise.all(pages.map(p => writeFile(`${TO}/${p.path}.html`, infoHtml(p))));
// Pages of races or names that are gone
for (const folder of FOLDERS) for (const f of await readdir(`${TO}/${folder}`)) if (f.endsWith('.html') && !wanted.has(`${folder}/${f}`)) await rm(`${TO}/${folder}/${f}`);

// The day of the latest results: that is when these pages last changed
const season = await readFile(`${DATA}/season-${year}.json`, 'utf8').then(JSON.parse).catch(() => null);
const latest = (season?.season?.races || []).filter(r => r.results?.length).map(r => String(r.date_end || r.date_start || '').slice(0, 10)).sort().pop();
const dated = ['dashboard', 'standings', 'calendar'];
await writeFile(`${TO}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map(p => `  <url><loc>${SITE}${p.path}</loc>${latest && dated.includes(p.id) ? `<lastmod>${latest}</lastmod>` : ''}</url>`).join('\n')}
${pages.map(p => `  <url><loc>${SITE}${p.path}</loc>${p.changed ? `<lastmod>${p.changed.slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
console.log(`${PAGES.length - 1} pages for ${year} and ${pages.length} about drivers, teams, seasons and races, latest results ${latest || 'none'}`);
