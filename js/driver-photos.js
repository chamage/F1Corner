// =============================================
// PITCORNER — Driver photos, team cars and team logos
// 2019 onwards: the official portrait of that season (and team, from 2024).
// Everyone else: a photo from Wikimedia Commons, shown with its credit.
// The lists are made by scripts/build-drivers.mjs.
// =============================================

import { rootPath } from './links.js';

const F1 = 'https://media.formula1.com/image/upload/';
const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons/';
const COMMONS_SIZES = [120, 250, 330, 500, 960]; // the only widths Commons serves

/** Shown when nobody has a usable photo of the driver */
const NO_PHOTO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 27c0-9.400 7-16 16.500-16C34 11 40 17.500 40 26v5a4 4 0 0 1-4 4H14a6 6 0 0 1-6-6z" fill="#59606a"/><path d="M24 21h16v7H26a3.500 3.500 0 0 1-2-7z" fill="#23262b"/></svg>')}`;

let seasons = {};
let commons = {};
let cars = {};
let logos = {};
const loading = {};

/** "Ryō Hirakawa" and "Ryo HIRAKAWA" are the same person */
export const photoKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ø/gi, 'o').replace(/ł/gi, 'l').replace(/ß/g, 'ss').toLowerCase().replace(/\s+/g, ' ').trim();

function load(file) {
  loading[file] ||= fetch(`${rootPath()}data/${file}`).then(r => (r.ok ? r.json() : {})).catch(() => {
    delete loading[file]; // try again next time
    return {};
  });
  return loading[file];
}

export const PHOTO_FILES = ['photos.json', 'photos-old.json', 'cars.json', 'logos.json'];
/** For the build script, which reads the files itself */
export const usePhotos = files => { [seasons, commons, cars, logos] = files; };

/** Call before showing a season; photoOf() answers from what is loaded. */
export async function loadPhotos() {
  if (typeof window !== 'undefined') usePhotos(await Promise.all(PHOTO_FILES.map(load)));
}

function find(driver, year) {
  const own = seasons[year]?.[driver?.name_acronym];
  if (own) return own[driver.team_name] || own['*'] || Object.values(own)[0];
  return commons[photoKey(driver?.full_name)] || null;
}

/** Address of a square-ish portrait; pass it to photoAt() for the size you need. */
export function photoOf(driver, year) {
  const photo = find(driver, year);
  if (!photo) return NO_PHOTO;
  return Array.isArray(photo) ? `${COMMONS}${photo[0]}#w=${photo[1]}` : F1 + photo;
}

/** Copies of the drivers with the photo of that season */
export const withPhotos = (drivers, year) => (drivers || []).map(d => ({ ...d, headshot_url: photoOf(d, year) }));

/** The same photo for a box of this many CSS pixels. Small ones zoom in on the face. */
export function photoAt(url, px) {
  if (!url) return NO_PHOTO;
  const need = px * 2; // sharp on phone and laptop screens
  if (url.startsWith(F1)) {
    const size = need <= 120 ? 120 : need <= 240 ? 240 : 440;
    return `${F1}c_thumb,g_face,w_${size},h_${size},z_${px < 60 ? '0.85' : '0.6'}/f_webp,q_auto/v1/${url.slice(F1.length)}`;
  }
  if (url.startsWith(COMMONS)) {
    const [path, width] = url.slice(COMMONS.length).split('#w=');
    const size = COMMONS_SIZES.find(s => s >= need) || 960;
    return Number(width) <= size ? COMMONS + path : `${COMMONS}thumb/${path}/${size}px-${path.split('/').pop()}`;
  }
  return url;
}

/** True for portraits without a background, which can stand in front of something */
export const isCutout = url => String(url || '').includes('/common/f1/');

/** Side view of a team's car that season, at least this many CSS pixels wide; '' before 2019 */
export function carOf(teamName, year, px) {
  const path = cars[year]?.[teamName];
  return path ? `${F1}e_trim/c_limit,w_${px * 2}/f_webp,q_auto/v1/${path}` : '';
}

/** The team's logo that season for a box of this many CSS pixels: { url, white }, or null before 2019. White ones need a dark background. */
export function logoOf(teamName, year, px) {
  const path = logos[year]?.[teamName];
  return path ? { url: `${F1}c_limit,w_${px * 2}/f_webp,q_auto/v1/${path}`, white: path.includes('logowhite') } : null;
}

/** Who to thank for a Commons photo: { author, license, page }, or null */
export function photoCredit(url) {
  const path = String(url || '').startsWith(COMMONS) && url.slice(COMMONS.length).split('#')[0];
  const photo = path && Object.values(commons).find(p => p[0] === path);
  return photo
    ? { author: photo[2], license: photo[3], page: `https://commons.wikimedia.org/wiki/File:${photo[0].split('/').pop()}` }
    : null;
}
