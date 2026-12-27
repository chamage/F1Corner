// Driver and team details that the live API doesn't give us. Writes:
//   data/nationalities.json  who drives for which country, per season (2023 onwards; read by js/season-data.js)
//   data/photos.json         official portraits per season (2019 onwards), checked to exist
//   data/cars.json           side view of every team's car per season (2019 onwards), checked to exist
//   data/logos.json          every team's logo per season (2019 onwards), checked to exist
//   data/photos-old.json     freely licensed Wikimedia Commons photos with their credits, for everyone else
// .github/workflows/season-data.yml runs it after build-data.mjs, so a new season is picked up by itself.
//
//   node scripts/build-drivers.mjs          current season only
//   node scripts/build-drivers.mjs --all    every season since 2019
//   node scripts/build-drivers.mjs --old    the Commons photos (a few minutes)
import { readFile, writeFile } from 'node:fs/promises';
import { photoKey } from '../js/driver-photos.js';

const OUT = process.env.OUT_DIR || 'data';
const ALL = process.argv.includes('--all');
const OLD = process.argv.includes('--old');
const F1 = 'https://media.formula1.com/image/upload/w_40/';
const FIRST_YEAR = 2019;
const FIRST_TEAM_PHOTOS = 2024; // before that one portrait per driver
const thisYear = new Date().getUTCFullYear();
const wait = ms => new Promise(r => setTimeout(r, ms));
const plain = text => photoKey(text).replace(/[^a-z0-9]/g, '');

async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'driver-photo-list/1.0' } });
      if (r.ok) return await r.json();
      if (r.status === 429) await wait(Math.min(60, Number(r.headers.get('retry-after')) || 10) * 1000);
      throw new Error(`${r.status} ${url}`);
    } catch (err) {
      if (attempt === 3) throw err;
      await wait(3000 * (attempt + 1));
    }
  }
}

/** true / false, or an error when the server gives no clear answer (so nothing is dropped by accident) */
async function exists(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(F1 + path, { method: 'HEAD' }).catch(() => null);
    if (r?.ok) return true;
    if (r?.status === 404) return false;
    await wait(1500);
  }
  throw new Error(`No answer for ${path}`);
}

async function firstExisting(paths) {
  for (const p of new Set(paths)) if (await exists(p)) return p;
  return null;
}

const saved = async (file, fallback) => { try { return JSON.parse(await readFile(`${OUT}/${file}`, 'utf8')); } catch { return fallback; } };
const save = (file, value) => writeFile(`${OUT}/${file}`, `${JSON.stringify(value, null, 0).replace(/\},"/g, '},\n"').replace(/\],"/g, '],\n"')}\n`);

/** acronym -> { name, teams, codes } */
async function driversOf(year) {
  const found = new Map();
  const add = (acronym, name, team, code) => {
    if (!acronym || !name) return;
    if (!found.has(acronym)) found.set(acronym, { name, teams: new Set(), codes: new Set() });
    const d = found.get(acronym);
    if (team && team !== 'Unknown') d.teams.add(team);
    if (code) d.codes.add(code);
    const words = photoKey(name).split(' ');
    d.codes.add(`${plain(words[0]).slice(0, 3)}${plain(words.slice(1).join('')).slice(0, 3)}01`);
    d.codes.add(`${plain(words[0]).slice(0, 3)}${plain(words.at(-1)).slice(0, 3)}01`);
  };
  if (year >= 2023) {
    const snap = await saved(`season-${year}.json`, null);
    for (const s of [...(snap?.season?.races || []), ...(snap?.season?.qualifying || [])]) {
      for (const d of s.drivers || []) add(d.name_acronym, d.full_name, d.team_name, /\/([a-z]{6}\d\d)\.png/.exec(d.headshot_url || '')?.[1]);
    }
  } else {
    const list = (await getJson(`https://api.jolpi.ca/ergast/f1/${year}/drivers.json?limit=100`)).MRData.DriverTable.Drivers;
    for (const d of list) add(d.code, `${d.givenName} ${d.familyName}`);
  }
  return found;
}

async function seasonPhotos(year) {
  const result = {}, missing = [];
  await Promise.all([...await driversOf(year)].map(async ([acronym, d]) => {
    const photos = {};
    if (year >= FIRST_TEAM_PHOTOS) {
      for (const team of d.teams) {
        const slug = plain(team);
        const path = await firstExisting([...d.codes].map(c => `common/f1/${year}/${slug}/${c}/${year}${slug}${c}right.webp`));
        if (path) photos[team] = path;
      }
    }
    if (!Object.keys(photos).length) {
      const words = photoKey(d.name).split(' ');
      const path = await firstExisting([words.at(-1), words.slice(1).join(''), words.slice(1).join('-'), words[0]].map(n => `content/dam/fom-website/drivers/${year}Drivers/${n}.png`));
      if (path) photos['*'] = path;
    }
    if (Object.keys(photos).length) result[acronym] = photos;
    else missing.push(d.name);
  }));
  console.info(`${year}: ${Object.keys(result).length} drivers${missing.length ? `, none for ${missing.join(', ')}` : ''}`);
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

/** team name -> { car, logo }: pictures of that season */
async function teamPicturesOf(year) {
  const teams = new Set();
  if (year >= 2023) {
    const snap = await saved(`season-${year}.json`, null);
    for (const s of snap?.season?.races || []) for (const d of s.drivers || []) if (d.team_name && d.team_name !== 'Unknown') teams.add(d.team_name);
  } else {
    const list = (await getJson(`https://api.jolpi.ca/ergast/f1/${year}/constructors.json`)).MRData.ConstructorTable.Constructors;
    for (const c of list) teams.add(c.name);
  }
  const cars = {}, logos = {}, missing = [];
  await Promise.all([...teams].sort().map(async team => {
    const slug = plain(team);
    const file = photoKey(team).replace(/ /g, '-');
    const path = await firstExisting([
      ...(year >= FIRST_TEAM_PHOTOS ? [`common/f1/${year}/${slug}/${year}${slug}carright.webp`] : []),
      ...[file, `${file}-racing`, file.replace(/-f1-team$/, '')].map(n => `content/dam/fom-website/teams/${year}/${n}.png`)
    ]);
    const logo = await firstExisting([
      ...(year >= FIRST_TEAM_PHOTOS ? [slug, slug.replace(/f1team$/, '')].map(s => `common/f1/${year}/${s}/${year}${s}logowhite.webp`) : []),
      ...[file, `${file}-racing`, file.replace(/-f1-team$/, '')].map(n => `content/dam/fom-website/teams/${year}/${n}-logo.png`)
    ]);
    if (logo) logos[team] = logo;
    if (path) cars[team] = path;
    else missing.push(team);
  }));
  console.info(`${year}: ${Object.keys(cars).length} cars${missing.length ? `, none for ${missing.join(', ')}` : ''}`);
  const sorted = list => Object.fromEntries(Object.entries(list).sort(([a], [b]) => a.localeCompare(b)));
  return { cars: sorted(cars), logos: sorted(logos) };
}

/** Only the name out of the free text people write in the author field */
function authorName(text) {
  const name = text
    .replace(/^(File:)?[^:]*\.jpe?g ?: /i, '')
    .replace(/^No machine-readable author provided\. (.*?) assumed.*/i, '$1')
    .replace(/^The original uploader was (.*?) at .*/i, '$1')
    .replace(/^https?:\/\/www\.flickr\.com\/(?:photos|people)\/([^/]+).*/, '$1 on Flickr')
    .replace(/\s*[;/]?\s*derivative work ?: ?(\S.*)$/i, ', edited by $1')
    .replace(/\s*[;/]?\s*derivative work ?:?\s*$/i, '')
    .replace(/^Original: /, '')
    .replace(/,? (NL-HaNA, ANEFO )?\/ neg\. stroken.*/i, '')
    .replace(/\( ?(talk|uploads|contribs) ?\)/gi, '').replace(/User:/g, '')
    .replace(/\s+([,;.])/g, '$1').replace(/\s+/g, ' ').trim();
  if (!name || /^unknown( author| photographer)?( unknown.*)?$/i.test(name)) return 'Unknown author';
  return name.length > 90 ? `${name.slice(0, 90).replace(/\s+\S*$/, '')}…` : name;
}

/** acronym -> "Japanese". Includes reserves, which OpenF1 lists without a country. */
async function nationalitiesOf(year) {
  const list = (await getJson(`https://api.jolpi.ca/ergast/f1/${year}/drivers.json?limit=100`)).MRData.DriverTable.Drivers;
  return Object.fromEntries(list.filter(d => d.code && d.nationality).map(d => [d.code, d.nationality]));
}

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

async function commonsPhotos(skip) {
  const drivers = [];
  for (let offset = 0, total = 1; offset < total; offset += 100) {
    const { MRData } = await getJson(`https://api.jolpi.ca/ergast/f1/drivers.json?limit=100&offset=${offset}`);
    total = Number(MRData.total);
    drivers.push(...MRData.DriverTable.Drivers);
    await wait(1000);
  }
  const pageOf = new Map(drivers.filter(d => d.url).map(d => [`${d.givenName} ${d.familyName}`, decodeURIComponent(d.url.split('/wiki/')[1] || '').replace(/_/g, ' ')]));
  const files = new Map();
  for (const part of chunks([...new Set(pageOf.values())].filter(Boolean), 50)) {
    const { query } = await getJson(`https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&pilicense=free&pilimit=50&titles=${encodeURIComponent(part.join('|'))}`);
    const moved = new Map([...(query.normalized || []), ...(query.redirects || [])].map(r => [r.from, r.to]));
    const images = new Map(Object.values(query.pages).map(p => [p.title, p.pageimage]));
    for (const title of part) {
      let t = title;
      for (let i = 0; i < 3 && moved.has(t); i++) t = moved.get(t);
      if (images.get(t)) files.set(title, images.get(t).replace(/_/g, ' '));
    }
    await wait(2000);
  }
  const info = new Map();
  for (const part of chunks([...new Set(files.values())], 40)) {
    const { query } = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|size|extmetadata&iiextmetadatafilter=Artist|LicenseShortName&titles=${encodeURIComponent(part.map(f => `File:${f}`).join('|'))}`);
    for (const p of Object.values(query.pages)) if (p.imageinfo) info.set(p.title.slice(5), p.imageinfo[0]);
    await wait(2000);
  }
  const text = html => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, '’').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
  const result = {};
  for (const [name, title] of pageOf) {
    const i = info.get(files.get(title));
    const key = photoKey(name);
    if (!i || skip.has(key) || !/\.(jpe?g|png|webp)$/i.test(i.url.split('?')[0])) continue;
    const path = i.url.split('?')[0].replace('https://upload.wikimedia.org/wikipedia/commons/', '');
    result[key] = [path, i.width, authorName(text(i.extmetadata?.Artist?.value)), text(i.extmetadata?.LicenseShortName?.value) || 'see source'];
  }
  console.info(`Commons: ${Object.keys(result).length} of ${pageOf.size} drivers`);
  return result;
}

const photos = await saved('photos.json', {});
const years = ALL ? Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i) : [thisYear];
for (const year of OLD ? [] : years) {
  const fresh = await seasonPhotos(year);
  if (Object.keys(fresh).length) photos[year] = { ...photos[year], ...fresh };
}
if (!OLD) {
  await save('photos.json', photos);
  const cars = await saved('cars.json', {});
  const logos = await saved('logos.json', {});
  for (const year of years) {
    const fresh = await teamPicturesOf(year);
    if (Object.keys(fresh.cars).length) cars[year] = { ...cars[year], ...fresh.cars };
    if (Object.keys(fresh.logos).length) logos[year] = { ...logos[year], ...fresh.logos };
  }
  await save('cars.json', cars);
  await save('logos.json', logos);

  const nationalities = await saved('nationalities.json', {});
  for (const year of years.filter(y => y >= 2023)) {
    const fresh = await nationalitiesOf(year);
    if (Object.keys(fresh).length) nationalities[year] = { ...nationalities[year], ...fresh };
    await wait(500);
  }
  await save('nationalities.json', nationalities);
}

if (OLD) {
  // Pictures on Wikipedia that show a car or something else instead of the driver
  const { notPortraits = [] } = await saved('photos-skip.json', {});
  await save('photos-old.json', await commonsPhotos(new Set(notPortraits)));
}
