// Prepares one JSON file per season (2023 onwards) so visitors don't hit the API rate limits.
// It runs the site's own season code in Node, so the files always match what the site expects.
// .github/workflows/season-data.yml runs it on a schedule and commits data/ when something changed.
//
//   node scripts/build-data.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const OUT = process.env.OUT_DIR || 'data';
const TIME_LIMIT = (Number(process.env.MAX_MINUTES) || 45) * 60 * 1000;
const started = Date.now();
const FIRST_YEAR = 2023;
const thisYear = new Date().getUTCFullYear();

globalThis.document = new EventTarget(); // season-data.js announces its progress here

const { dbSet } = await import('../js/db.js');
const { getMeetings, getSessions, isApiLocked } = await import('../js/api.js');
const { getSeasonData, LS_RACE_VERSION } = await import('../js/season-data.js');

const log = (...args) => console.info('[build-data]', ...args);
console.log = () => {}; // the site modules are chatty

const goodCount = season => [...(season?.races || []), ...(season?.qualifying || [])]
  .filter(s => s.results?.length && !s.is_incomplete).length;
const contentOf = snap => JSON.stringify([snap.meetings, snap.sessions, snap.season.races, snap.season.qualifying],
  (key, value) => (key === 'compiledAt' ? undefined : value));

const fileFor = year => `${OUT}/season-${year}.json`;

async function readSaved(year) {
  try {
    const snap = JSON.parse(await readFile(fileFor(year), 'utf8'));
    return snap?.season?.races && snap.sessions?.length ? snap : null;
  } catch {
    return null;
  }
}

/** Resolves when the season is complete, or with whatever is there when time runs out. */
async function compileSeason(year) {
  let latest = null;
  const finished = new Promise(resolve => {
    document.addEventListener('pitcorner:season-updated', ({ detail }) => {
      if (detail.year !== year) return;
      latest = detail.seasonData;
      if (!latest.is_fetching_background) resolve();
    });
  });
  const first = await getSeasonData(year);
  latest ||= first;
  if (first.is_fetching_background) {
    const left = Math.max(0, TIME_LIMIT - (Date.now() - started));
    let timer;
    await Promise.race([finished, new Promise(resolve => { timer = setTimeout(resolve, left); })]);
    clearTimeout(timer);
  }
  return latest;
}

async function build(year, previous) {
  // Hand over what we already have, so only new or recently changed sessions are fetched
  if (previous?.season.version === LS_RACE_VERSION) {
    await dbSet('compiled_races', `season_compiled_${year}`, structuredClone(previous.season));
  }
  const [meetings, sessions] = [await getMeetings(year), await getSessions({ year })];
  if (!meetings?.length || !sessions?.length) return null;
  // When OpenF1 is locked (live session) or down, the site code improvises a calendar. Never store that one.
  if (isApiLocked() || meetings.some(m => m.is_synthesized) || sessions.some(x => x.results)) {
    throw new Error('live API locked or unreachable');
  }

  const season = await compileSeason(year);
  const isDone = s => s.results?.length && !s.is_incomplete;
  const races = season.races.filter(isDone);
  const qualifying = season.qualifying.filter(isDone);
  // Before the first race the file is only the calendar. The site needs it then as well: OpenF1 is closed during sessions.

  return {
    generatedAt: Date.now(),
    finished: sessions.every(s => new Date(s.date_end) < new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)),
    meetings,
    sessions,
    season: { year, version: LS_RACE_VERSION, compiledAt: Date.now(), races, qualifying }
  };
}

await mkdir(OUT, { recursive: true });

// Newest first: it matters most if time runs out
for (let year = thisYear; year >= FIRST_YEAR; year--) {
  const previous = await readSaved(year);
  const isCurrentFormat = previous?.season.version === LS_RACE_VERSION;
  const isSettled = previous?.finished && isCurrentFormat && goodCount(previous.season) >= previous.expected;

  if (isSettled) {
    log(`${year}: complete, nothing to do`);
    continue;
  }
  if (Date.now() - started >= TIME_LIMIT) {
    log(`${year}: out of time, continuing next run`);
    continue;
  }

  try {
    const fresh = await build(year, previous);
    if (!fresh) {
      log(`${year}: nothing available yet`);
      continue;
    }
    const now = Date.now();
    fresh.expected = fresh.sessions.filter(s => !s.is_cancelled && new Date(s.date_end) < now
      && (s.session_type === 'Qualifying' || ['Race', 'Sprint'].includes(s.session_name))).length;

    // Never swap a fuller file for a thinner one
    const isThinner = isCurrentFormat && goodCount(fresh.season) < goodCount(previous.season);
    // Rewrite an unchanged running season now and then, so the site keeps trusting its calendar
    const isAging = previous && !fresh.finished && now - previous.generatedAt > 6 * 24 * 60 * 60 * 1000;
    const isChanged = !previous || !isCurrentFormat || isAging || fresh.finished !== previous.finished
      || contentOf(fresh) !== contentOf(previous);

    if (!isThinner && isChanged) {
      await writeFile(fileFor(year), JSON.stringify(fresh));
      log(`${year}: saved ${goodCount(fresh.season)} of ${fresh.expected} sessions`);
    } else {
      log(`${year}: no new results`);
    }
  } catch (err) {
    console.warn(`[build-data] ${year} skipped, keeping the saved file:`, err.message);
  }
}

log(`done in ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(0);
