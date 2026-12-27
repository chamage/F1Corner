// =============================================
// PITCORNER — Session times pop-up for one race weekend
// The layout lives in profile-modal.js.
// =============================================

import { getMeetingSessions } from './api.js';
import { formatDateRange } from './utils.js';
import { count, esc, isProfileOpen, openProfile } from './profile-modal.js';

const HOUR = 3600000;

/** "04:00:00" or "-05:00:00" in milliseconds */
function parseGmtOffset(text) {
  const [h = 0, m = 0, s = 0] = String(text || '').split(':').map(v => Math.abs(parseInt(v, 10)) || 0);
  return (String(text).startsWith('-') ? -1 : 1) * (h * HOUR + m * 60000 + s * 1000);
}

function gmtLabel(offset) {
  const abs = Math.abs(offset), minutes = Math.round((abs % HOUR) / 60000);
  return `GMT${offset < 0 ? '−' : '+'}${Math.floor(abs / HOUR)}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''}`;
}

/** A normal weekend in track time, for when the official times aren't out yet. */
function estimatedSessions(gp, offset) {
  const first = new Date(gp.date_start);
  const midnight = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
  return [['Practice 1', 0, 13.5, 1], ['Practice 2', 0, 17, 1], ['Practice 3', 1, 12.5, 1], ['Qualifying', 1, 16, 1], ['Race', 2, 15, 2]]
    .map(([name, day, hour, length]) => {
      const start = midnight + (day * 24 + hour) * HOUR - offset;
      return { name, start: new Date(start), end: new Date(start + length * HOUR), dayOnly: false };
    });
}

const dayName = (date, timeZone) => date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone });
const clock = (date, timeZone) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone });

export async function showWeekendTimes(gp) {
  const offset = parseGmtOffset(gp.gmt_offset);
  const frame = {
    color: '#3a3f47',
    markHtml: gp.circuit_image
      ? `<img src="${esc(gp.circuit_image)}" alt="" data-img-error="hide">`
      : '<i class="ic ic-calendar" aria-hidden="true"></i>',
    name: gp.meeting_name || 'Race weekend',
    subHtml: [[gp.circuit_short_name, gp.country_name].filter(Boolean).join(', '), gp.date_start && gp.date_end ? formatDateRange(gp.date_start, gp.date_end) : '']
      .filter(Boolean).map(s => `<span>${esc(s)}</span>`).join(''),
    flag: gp.country_flag || '',
    prev: null, next: null, pin: null, stats: []
  };
  const loading = openProfile({ ...frame, summary: 'Loading the session times…', sections: '' });

  let sessions = [];
  try {
    sessions = ((await getMeetingSessions(gp.meeting_key)) || []).filter(s => !s.is_cancelled).map(s => ({
      name: s.session_name,
      // Seasons before 2023 only record the day of each session
      dayOnly: !s.date_start,
      start: new Date(s.date_start || s.date_end),
      end: new Date(s.date_end)
    })).sort((a, b) => a.start - b.start);
  } catch (err) {
    console.error('[Weekend times] Failed to load:', err);
  }
  if (!isProfileOpen(loading)) return;

  const estimated = !sessions.length && new Date(gp.date_end) > new Date();
  if (estimated) sessions = estimatedSessions(gp, offset);
  if (!sessions.length) {
    openProfile({ ...frame, summary: 'Couldn’t load the session times. Check your connection, then open this again.', sections: '' });
    return;
  }

  let el = null;
  let drawn = '';
  const stateNow = () => {
    const now = new Date();
    const live = sessions.find(s => !s.dayOnly && now >= s.start && now < s.end);
    return { now, live, next: sessions.find(s => s.start > now) };
  };
  const tick = () => {
    const { now, live, next } = stateNow();
    // A session started or ended: draw everything again
    const key = `${live?.name}|${next?.name}`;
    if (key !== drawn) {
      drawn = key;
      el = draw({ frame, sessions, offset, estimated, now, live, next });
    }
    if (live || !next || next.dayOnly) return;
    const left = Math.max(0, Math.floor((next.start - now) / 1000));
    const parts = [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60];
    el.querySelectorAll('.pf-stats dd').forEach((dd, i) => { dd.textContent = parts[i]; });
  };
  tick();
  const timer = setInterval(() => (isProfileOpen(el) ? tick() : clearInterval(timer)), 1000);
}

function draw({ frame, sessions, offset, estimated, now, live, next }) {
  const dayOnly = sessions.every(s => s.dayOnly);
  // Same clock as at the track: no need to show every time twice
  const sameClock = sessions.every(s => -s.start.getTimezoneOffset() * 60000 === offset);
  const days = new Map();
  for (const s of sessions) {
    const day = dayName(s.start, s.dayOnly ? 'UTC' : undefined);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(s);
  }
  const atTrack = s => {
    const start = new Date(s.start.getTime() + offset), end = new Date(s.end.getTime() + offset);
    const sameDay = dayName(start, 'UTC') === dayName(s.start);
    return `${sameDay ? '' : `${start.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} `}${clock(start, 'UTC')}–${clock(end, 'UTC')} at the track`;
  };
  const row = s => {
    const state = s === live ? 'is-live' : s === next ? 'is-next' : s.end <= now && next ? 'is-over' : '';
    const word = s === live ? 'On now' : s === next ? 'Next' : state === 'is-over' ? 'Finished' : '';
    return `
      <li class="${state}">
        ${s.dayOnly ? '' : `<span class="pf-time">${clock(s.start)}–${clock(s.end)}</span>`}
        <strong>${esc(s.name)}${word ? ` <em>${word}</em>` : ''}</strong>
        ${s.dayOnly || sameClock ? '' : `<span class="pf-track-time">${atTrack(s)}</span>`}
      </li>`;
  };
  const zone = sessions[0].start.toLocaleTimeString('en-US', { timeZoneName: 'short' }).split(' ').pop();
  const notes = [
    estimated ? '<strong>These times are estimates.</strong> The official ones aren’t out yet, so they follow a normal race weekend and may change.' : '',
    dayOnly ? 'Only the day of each session is known for this season.' : `Times are on your clock (${esc(zone)})${sameClock ? ', which is the same as at the track' : `. The track is on ${gmtLabel(offset)}`}.`
  ].filter(Boolean);

  const summary = live ? `${live.name} is on now, until ${clock(live.end)} your time.`
    : !next ? 'This race weekend is over.'
      : next.dayOnly ? `${next.name} is next, on ${dayName(next.start, 'UTC')}.`
        : `${next.name} ${estimated ? 'should start' : 'starts'} on ${dayName(next.start)} at ${clock(next.start)} your time.`;

  return openProfile({
    ...frame, summary,
    stats: live || !next || next.dayOnly ? [] : [['', 'Days'], ['', 'Hours'], ['', 'Minutes'], ['', 'Seconds']],
    sections: `
      <section class="pf-section">
        <h3>${count(sessions.length, 'session')}</h3>
        <div class="pf-days">${[...days].map(([day, list]) => `<div><h4>${day}</h4><ul>${list.map(row).join('')}</ul></div>`).join('')}</div>
        ${notes.map(n => `<p class="pf-note">${n}</p>`).join('')}
      </section>`
  });
}
