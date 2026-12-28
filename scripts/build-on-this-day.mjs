// What happened in F1 on each day of the year, for the band on Home (js/on-this-day.js).
// Worked out from data/careers.json, data/old/ and data/season-*.json, so it needs no network. Runs after build-careers.mjs.
//   data/days/MM.json: { day: [moment] }, the best moment first
//   moment: { y: year, t: what happened, d: driver, r: race, m: its meeting key, e: when it ended (recent races only) }
//   Dates without a race have the story of one season instead, which has no r.
//
//   node scripts/build-on-this-day.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { LAST_OLD_SEASON } from '../js/old-seasons.js';

const DATA = process.env.OUT_DIR || 'data', PER_DAY = 3;
const readJson = async file => JSON.parse(await readFile(`${DATA}/${file}`, 'utf8'));

// Weekends on which someone lost their life. They are no cheerful memories, so they are left out.
const LEFT_OUT = new Set(`1953 Argentine|1954 German|1958 French|1958 German|1958 Moroccan|1960 Belgian|1961 Italian|1962 Monaco|1964 German|1966 German|1967 Monaco
1968 French|1969 German|1970 Dutch|1970 Italian|1973 Dutch|1973 United States|1974 United States|1975 Spanish|1975 Austrian|1977 South African|1977 Japanese|1978 Italian
1981 Belgian|1982 Belgian|1982 Canadian|1994 San Marino|2000 Italian|2001 Australian|2013 Canadian|2014 Japanese|2019 Belgian`.split(/[|\n]/).map(x => `${x} GP`));
// The Indy 500 counted for the championship until 1960, but isn't in our calendar
const isGrandPrix = name => name.endsWith('GP');
// Teams whose first win is worth telling. Others changed names too often for our data to be sure.
const TEAMS = ['Ferrari', 'Mercedes', 'McLaren', 'Williams', 'Renault', 'Red Bull Racing', 'Benetton', 'Jordan', 'Brawn', 'Toro Rosso', 'Stewart', 'Ligier', 'Racing Point'];

const careers = await readJson('careers.json');
const latest = careers.through[0];
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const say = n => words[n] || String(n);
const count = (n, one) => `${say(n)} ${one}${n === 1 ? '' : 's'}`;
const ordinal = n => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

// ── When every race was ──

const when = {}; // year: [{ date: 'MM-DD', key: meeting key, end, grid: Map(surname: place) }]
for (const year of Object.keys(careers.races).map(Number)) {
  if (year <= LAST_OLD_SEASON) {
    const file = await readJson(`old/${year}.json`);
    when[year] = file.races.map(r => ({
      date: r.date.slice(5), key: `${year}_${r.round}`,
      grid: new Map((file.results[r.round] || []).filter(x => Number(x.position) === 1).map(x => [file.drivers[x.d].familyName, Number(x.grid)]))
    }));
  } else {
    const { season, meetings, sessions } = await readJson(`season-${year}.json`);
    when[year] = season.races.filter(r => r.session_name === 'Race' && r.results?.length).sort((a, b) => new Date(a.date_end) - new Date(b.date_end)).map(r => {
      const meeting = meetings.find(m => m.meeting_key === r.meeting_key), start = sessions.find(s => s.session_key === r.session_key)?.date_start || r.date_end;
      // The date at the circuit, not in London
      const [, sign, h, min] = /^(-?)(\d+):(\d+)/.exec(meeting.gmt_offset);
      const there = new Date(new Date(start).getTime() + (sign ? -1 : 1) * (h * 60 + Number(min)) * 60000);
      return { date: there.toISOString().slice(5, 10), key: String(r.meeting_key), end: r.date_end };
    });
  }
  if (when[year].length !== careers.races[year].length) throw new Error(`${year}: the races of careers.json don't match`);
}

// Seasons that ended in mourning have no story either
const NO_STORY = [1961, 1970, 1978, 1994];

// ── Every race in order, with who won ──

const races = new Map(), people = careers.drivers.map(d => {
  const person = { name: d.n.join(' '), races: 0, wins: 0, titles: 0, last: Math.max(...Object.keys(d.s).map(Number)), total: 0 };
  for (const [y, s] of Object.entries(d.s)) {
    if (s.p === 1 && Number(y) !== careers.live) person.titles++;
    for (let i = 0; i < s.r.length; i += 3) {
      const id = `${y}-${s.r[i]}`, race = races.get(id) || races.set(id, { year: Number(y), index: s.r[i], first: [], second: null, third: null, all: [] }).get(id);
      const entry = { person, team: careers.teams[s.rt ? s.rt[i / 3] : s.t[0]][0], start: s.r[i + 2] };
      race.all.push(entry);
      if (s.r[i + 1] === 1) { race.first.push(entry); person.total++; }
      if (s.r[i + 1] === 2) race.second ||= entry;
      if (s.r[i + 1] === 3) race.third ||= entry;
    }
  }
  return person;
});
const inOrder = [...races.values()].sort((a, b) => a.year - b.year || a.index - b.index);

const days = {}, teamWins = new Set();
let record = 0, holder = null;
for (const race of inOrder) {
  const { year, index } = race, name = careers.races[year][index], { date, key, end, grid } = when[year][index], found = [];
  // Totals of someone who still races would be out of date, or give away a result a visitor has hidden
  const retired = p => p.last < latest;
  const tell = (score, person, t) => found.push({ score, y: year, t, d: person.name, r: name, m: key, ...(end && { e: end }) });

  for (const { person: p, team } of race.all) {
    if (p.races++ || !p.titles || year === 1950) continue;
    tell(62 + p.titles * 4, p, `${p.name} took part in a Grand Prix for the first time, for ${team}.${retired(p) ? ` ${p.total ? `${count(p.total, 'win')[0].toUpperCase()}${count(p.total, 'win').slice(1)} and ${count(p.titles, 'title')} followed.` : ''}` : ''}`);
  }
  // Two drivers could share a winning car in the 1950s. Their wins count, but get no story.
  for (const w of race.first) w.person.wins++;
  if (race.first.length === 1) {
    const [{ person: p, team, start }] = race.first, from = grid ? [...grid.values()][0] : start;
    if (p.wins > record && holder && holder !== p && record >= 10) tell(100, p, `${p.name} won for the ${ordinal(p.wins)} time, more often than anyone before.`);
    if (TEAMS.includes(team) && !teamWins.has(team)) tell(80, p, `${team} won a Grand Prix for the first time, with ${p.name}.`);
    if (from >= 10) tell(50 + from * 2, p, `${p.name} won from ${ordinal(from)} ${grid ? 'on the grid' : 'in qualifying'}, for ${team}.`);
    if (p.wins === 1) {
      if (!retired(p)) tell(68, p, `${p.name} won a Grand Prix for the first time, for ${team}.`);
      else if (p.total === 1) tell(58, p, `${p.name} won for ${team}. It stayed the only win in ${p.allRaces ??= inOrder.filter(r => r.all.some(x => x.person === p)).length} Grands Prix.`);
      else tell(50 + Math.min(p.total, 40), p, `${p.name} won for the first time, for ${team}. ${count(p.total - 1, 'more win')[0].toUpperCase()}${count(p.total - 1, 'more win').slice(1)} followed.`);
    }
    if (p.wins === 50 || p.wins === 100) tell(92, p, `${p.name} won for the ${ordinal(p.wins)} time.`);
    if (retired(p) && p.total >= 5 && p.wins === p.total) tell(45 + Math.min(p.total, 40) / 2, p, `${p.name} won for ${team}. It was the last of ${say(p.total)} wins.`);
    const others = [race.second, race.third].filter(Boolean).map(x => x.person.name);
    if (others.length === 2) tell(race.second.team === team ? 24 : 20, p, `${p.name} won for ${team}, ahead of ${others.join(' and ')}.`);
  }
  // Equal numbers of wins don't make a new holder
  for (const { person: p } of race.first) if (p.wins > record) { record = p.wins; holder = p; }
  for (const { team } of race.first) teamWins.add(team);
  if (!isGrandPrix(name) || LEFT_OUT.has(`${year} ${name}`) || !found.length) continue;
  // One moment per race
  (days[date] ||= []).push(found.sort((a, b) => b.score - a.score)[0]);
}

// ── Dates without a race: the story of a season ──

const stories = Object.keys(careers.races).map(Number).filter(y => y < latest && !NO_STORY.includes(y)).map(y => {
  const at = place => careers.drivers.find(d => d.s[y]?.p === place), [first, second] = [at(1), at(2)], s = first.s[y];
  const places = s.r.filter((_, i) => i % 3 === 1), wins = places.filter(p => p === 1).length;
  return { y, d: first.n.join(' '), t: `${first.n.join(' ')} became world champion for ${s.t.map(t => careers.teams[t][0]).join(' and ')}, with ${count(wins, 'win')} in ${count(places.length, 'race')}. ${second.n.join(' ')} came second.` };
});
const months = {};
let used = 0;
for (let day = new Date('2024-01-01T12:00:00Z'); day.getUTCFullYear() === 2024; day = new Date(day.getTime() + 86400000)) {
  const [month, date] = day.toISOString().slice(5, 10).split('-');
  const moments = (days[`${month}-${date}`] || []).sort((a, b) => b.score - a.score || b.y - a.y).slice(0, PER_DAY).map(({ score, ...m }) => m);
  // Neighbouring dates get seasons far apart: 29 steps through the list at a time
  (months[month] ||= {})[Number(date)] = moments.length ? moments : [stories[(used++ * 29) % stories.length]];
}

await mkdir(`${DATA}/days`, { recursive: true });
for (const [month, list] of Object.entries(months)) await writeFile(`${DATA}/days/${month}.json`, JSON.stringify(list));
console.log(`${Object.keys(days).length} dates with a race, ${used} with the story of a season`);
