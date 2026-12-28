// =============================================
// PITCORNER — The lists under History, and the parts their pages share
// scripts/build-pages.mjs puts them in the files. page.js draws drivers and teams again without results
// the visitor hides, and makes the search, the filters and the order work.
// =============================================

import { stretches } from './driver-finder.js';
import { carOf, isCutout, logoOf, photoAt, photoOf } from './driver-photos.js';
import { driverPath, rootPath, teamPath } from './links.js';
import { esc, surname } from './profile-modal.js';
import { teamsOf } from './team-stats.js';
import { getTeamColor, textOn } from './utils.js';

export const teamStyle = color => `--team:${color};--on:${textOn(color)}`;
export const flagUrl = (code, width) => `https://flagcdn.com/w${width}/${esc(code)}.png`;

/** A driver's photo that year, or a helmet for the many nobody has a picture of */
export function faceOf(driver, teamName, year, px) {
  const url = driver ? photoOf({ ...driver, team_name: teamName }, year) : 'data:';
  return url.startsWith('data:') ? '<span class="hx-face is-none"><i class="ic ic-helmet" aria-hidden="true"></i></span>'
    : `<span class="hx-face${isCutout(url) ? ' is-cut' : ''}"><img src="${esc(photoAt(url, px))}" alt="" loading="lazy" data-img-error="hide"></span>`;
}

/** On one line of a card: "2019–2020, 2022–2026", or "2001–2026, with breaks" when there are more parts */
export const yearsOf = years => {
  const all = stretches(years), sorted = [...years].sort((x, y) => x - y);
  return all.split(', ').length > 2 ? `${sorted[0]}–${sorted.at(-1)}, with breaks` : all;
};
export const decadesOf = years => [...new Set(years.map(y => Math.floor(y / 10) * 10))];

// ── Search, filters and order ──

/** The numbers in data-n of a card, in this order */
export const NUMBERS = ['titles', 'wins', 'podiums', 'poles', 'races', 'first', 'last'];
export const WORDS = { titles: ['title', 'titles'], wins: ['win', 'wins'], podiums: ['podium', 'podiums'], poles: ['pole', 'poles'], races: ['race', 'races'] };
const FIRST_SHOWN = 60;

/**
 * @param chips [value, words, how many]; the first shows everything
 * @param selects [name, label, [[value, words]]]
 * @param cards the <li> of every card
 */
export function finderHtml({ label, example, chips, selects = [], cards, look }) {
  return `<div class="hx-find" role="search">
      <div class="hx-search"><i class="ic ic-search" aria-hidden="true"></i><input type="search" aria-label="${label}" placeholder="${example}" autocomplete="off" spellcheck="false" enterkeyhint="search"></div>
      ${selects.map(([name, words, options]) => `<label class="hx-pick"><span>${words}</span><select data-pick="${name}">${options.map(([v, w]) => `<option value="${v}">${esc(w)}</option>`).join('')}</select></label>`).join('')}
      <div class="hx-chips" role="group" aria-label="Show">${chips.map(([v, words, n], i) => `<button type="button" data-chip="${v}" aria-pressed="${!i}">${words}${n ? ` <small>${n}</small>` : ''}</button>`).join('')}</div>
    </div>
    <p class="hx-said" role="status"></p>
    <ul class="hx-cards ${look}${cards.length > FIRST_SHOWN ? ' is-short' : ''}">${cards.join('')}</ul>
    <button type="button" class="hx-more"${cards.length > FIRST_SHOWN ? '' : ' hidden'}>Show all ${cards.length}</button>`;
}

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
const countryOf = code => { try { return countryNames.of(code.slice(0, 2).toUpperCase()); } catch { return code; } };

function personCard({ one, art, flag, path, latest, color }) {
  const key = one.titles ? 'titles' : one.wins ? 'wins' : one.podiums ? 'podiums' : 'races', n = one[key];
  const kinds = [one.years.at(-1) === latest && 'now', one.titles && 'champions', one.wins && 'winners'].filter(Boolean);
  return `<li data-n="${[one.titles, one.wins, one.podiums, one.poles, one.races, one.years[0], one.years.at(-1)]}" data-k="${kinds.join(' ')}" data-d="${decadesOf(one.years).join(' ')}"${one.flag ? ` data-c="${esc(one.flag)}"` : ''} data-s="${esc(surname(one))}"><a href="${rootPath()}${path}" style="${teamStyle(color)}">${art}<span class="hx-who"><b>${esc(one.full_name)}</b><small>${flag}${yearsOf(one.years)}</small></span><em><b>${n}</b><small>${WORDS[key][n === 1 ? 0 : 1]}</small></em></a></li>`;
}

const ORDER = [['best', 'Most successful'], ['wins', 'Most wins'], ['podiums', 'Most podiums'], ['poles', 'Most poles'], ['races', 'Most races'], ['name', 'Name, A to Z'], ['new', 'Newest first'], ['old', 'Oldest first']];
const decadePicks = careers => { const list = []; for (let d = Math.floor(careers.through[0] / 10) * 10; d >= 1950; d -= 10) list.push([d, `${d}s`]); return [['', 'All years'], ...list]; };

export function driverList(careers) {
  const all = careers.drivers, latest = careers.through[0], countries = new Map();
  for (const d of all) if (d.flag) countries.set(d.flag, (countries.get(d.flag) || 0) + 1);
  const cards = all.map(d => {
    const year = d.years.at(-1), s = d.seasons[year], id = s.rt ? s.rt.at(-1) : s.t[0], [teamName, color] = careers.teams[id];
    return personCard({ one: d, latest, color: getTeamColor(color), path: driverPath(d.full_name), art: faceOf(d, teamName, year, 84),
      flag: d.flag ? `<img src="${flagUrl(d.flag, 40)}" alt="${esc(countryOf(d.flag))}" loading="lazy" data-img-error="hide">` : '' });
  });
  return finderHtml({
    label: 'Find a driver', example: 'Find a driver, for example Senna', look: 'is-people', cards,
    chips: [['', 'All', all.length], ['now', `Racing in ${latest}`, all.filter(d => d.years.at(-1) === latest).length], ['champions', 'World champions', all.filter(d => d.titles).length], ['winners', 'Race winners', all.filter(d => d.wins).length]],
    selects: [['order', 'Order', ORDER], ['decade', 'Raced in', decadePicks(careers)],
      ['country', 'Country', [['', 'All countries'], ...[...countries].map(([c, n]) => [c, `${countryOf(c)} (${n})`]).sort((a, b) => a[1].localeCompare(b[1]))]]]
  });
}

export function teamList(careers) {
  const all = teamsOf(careers).teams, latest = careers.through[0];
  const cards = all.map(t => {
    const year = t.years.at(-1), logo = logoOf(t.full_name, year, 60), car = !logo && carOf(t.full_name, year, 84);
    const art = `<span class="hx-face is-logo${logo && !logo.white ? ' is-dark' : ''}">${logo || car ? `<img src="${esc(logo ? logo.url : car)}" alt="" loading="lazy" data-img-error="hide">` : '<i class="ic ic-car" aria-hidden="true"></i>'}</span>`;
    return personCard({ one: t, latest, color: getTeamColor(t.color), path: teamPath(t.full_name), art, flag: '' });
  });
  return finderHtml({
    label: 'Find a team', example: 'Find a team, for example Lotus', look: 'is-people', cards,
    chips: [['', 'All', all.length], ['now', `Racing in ${latest}`, all.filter(t => t.years.at(-1) === latest).length], ['champions', 'Champions', all.filter(t => t.titles).length], ['winners', 'Race winners', all.filter(t => t.wins).length]],
    selects: [['order', 'Order', ORDER], ['decade', 'Raced in', decadePicks(careers)]]
  });
}
