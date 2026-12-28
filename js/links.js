// =============================================
// PITCORNER — Addresses of the pages about one driver, team, season, race or Grand Prix
// scripts/build-pages.mjs makes a file for each of them. Links are relative, so they work wherever the site is.
// =============================================

import { photoKey } from './driver-photos.js';

/** Folders with one page per driver, team, ... The pages of the site itself are next to them. */
export const FOLDERS = ['driver', 'team', 'season', 'race', 'grand-prix'];

let root = typeof window !== 'undefined' && FOLDERS.includes(window.location.pathname.split('/').at(-2)) ? '../' : './';
/** The way from this page to the front page. The build script sets it, in a browser it is known. */
export const rootPath = () => root;
export const setRoot = path => { root = path; };

/** "Kimi Räikkönen" -> "kimi-raikkonen" */
export const slug = name => photoKey(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const SURNAME_FIRST = { 'zhou-guanyu': 'guanyu-zhou' }; // so written in the results since 2023

export const driverPath = name => `driver/${SURNAME_FIRST[slug(name)] || slug(name)}`;
/** @param name as in team-stats.js: teamNameOf() */
export const teamPath = name => `team/${slug(name)}`;
export const seasonPath = year => `season/${year}`;
/** "Monaco GP" -> "Monaco Grand Prix" */
export const fullRace = name => name.replace(/ GP$/, ' Grand Prix');
export const racePath = (year, name) => `race/${year}-${slug(fullRace(name))}`;
export const grandPrixPath = name => `grand-prix/${slug(name.replace(/ GP$/, ''))}`;

export const linkTo = (path, inner, look = '') => `<a href="${root}${path}"${look && ` class="${look}"`}>${inner}</a>`;
