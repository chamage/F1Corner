// Makes the pages search engines and shared links open: standings.html, races.html, ... and sitemap.xml.
// Each is index.html with its own title, description and opened section. The words are in js/pages.js.
// Runs after build-data.mjs, so titles with a season and the dates in the sitemap stay right. Needs no network.
//
//   node scripts/build-pages.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { PAGES, inWords, seasonNow } from '../js/pages.js';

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

// The day of the latest results: that is when these pages last changed
const season = await readFile(`${DATA}/season-${year}.json`, 'utf8').then(JSON.parse).catch(() => null);
const latest = (season?.season?.races || []).filter(r => r.results?.length).map(r => String(r.date_end || r.date_start || '').slice(0, 10)).sort().pop();
const dated = ['dashboard', 'standings', 'calendar'];
await writeFile(`${TO}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map(p => `  <url><loc>${SITE}${p.path}</loc>${latest && dated.includes(p.id) ? `<lastmod>${latest}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`);
console.log(`${PAGES.length - 1} pages for ${year}, latest results ${latest || 'none'}`);
