// =============================================
// PITCORNER — Race Calendar
// Uses compiled season data (shared)
// =============================================

import { trackOutlines } from './track-outline.js';
import { esc, surname } from './profile-modal.js';
import { getMeetings } from './api.js';
import { getSeasonData } from './season-data.js';
import { isPast, isThisWeek, formatDateRange, getTeamColor, textOn, $ } from './utils.js';
import { isUnseen } from './spoilers.js';
import { showWeekendTimes } from './weekend-times.js';

let onRaceSelect = null;
let pendingMeetingSelection = null;
let controlsWired = false;
let renderedYear = null;   // season whose cards are on screen
let activeMeetingKey = null; // race the user has open
let calendarLoadId = 0;

export function setRaceSelectHandler(handler) {
  onRaceSelect = handler;
}

/**
 * Programmatically jump to Calendar tab, highlight a specific GP card,
 * and open its Race Deep-Dive section.
 */
export function selectCalendarMeeting(meetingKey, sessionKey, meetingInfo) {
  const container = $('#calendar-scroll');
  const targetTab = '#calendar';
  if (window.location.hash !== targetTab) {
    window.location.hash = targetTab;
  }

  const card = container ? container.querySelector(`.race-card[data-meeting-key="${meetingKey}"]`) : null;
  if (card) {
    pendingMeetingSelection = null;
    container.querySelectorAll('.race-card').forEach(c => c.classList.remove('active'));
    card.classList.add('active');
    activeMeetingKey = String(meetingKey);

    requestAnimationFrame(() => {
      const scrollOffset = card.offsetLeft - container.offsetWidth / 2 + card.offsetWidth / 2;
      container.scrollTo({ left: scrollOffset, behavior: 'smooth' });
    });

    const resolvedSessionKey = sessionKey || (card.dataset.sessionKey ? Number(card.dataset.sessionKey) : null);
    if (resolvedSessionKey && onRaceSelect) {
      const detailSec = $('#race-detail');
      if (detailSec) {
        detailSec.style.display = 'block';
        detailSec.classList.add('active-tab');
      }
      onRaceSelect(resolvedSessionKey, meetingInfo);
      setTimeout(() => {
        detailSec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  } else {
    // Calendar cards are still loading — queue selection and open detail immediately
    pendingMeetingSelection = { meetingKey, sessionKey, meetingInfo };
    if (sessionKey && onRaceSelect) {
      const detailSec = $('#race-detail');
      if (detailSec) {
        detailSec.style.display = 'block';
        detailSec.classList.add('active-tab');
      }
      onRaceSelect(sessionKey, meetingInfo);
    }
  }
}

/** Opens this race once the calendar of its season is there. Call it before that season loads. */
export function openWhenLoaded(meetingKey) {
  pendingMeetingSelection = { meetingKey, open: true };
}

let autoSelecting = false; // true while the page (not the user) opens the latest race
let currentCalendarFilter = 'all';
let currentCalendarView = 'carousel'; // 'carousel' or 'grid'

function applyCalendarFilter() {
  const container = $('#calendar-scroll');
  if (!container) return;

  const cards = container.querySelectorAll('.race-card');
  cards.forEach(card => {
    const isUpcoming = card.classList.contains('upcoming');
    const hasSprint = Boolean(card.querySelector('.race-card-sprint'));

    let visible = true;
    if (currentCalendarFilter === 'completed') {
      visible = !isUpcoming;
    } else if (currentCalendarFilter === 'upcoming') {
      visible = isUpcoming;
    } else if (currentCalendarFilter === 'sprint') {
      visible = hasSprint;
    }

    card.style.display = visible ? '' : 'none';
  });
}

function wireCalendarControls() {
  if (controlsWired) return;
  const prevBtn = document.getElementById('cal-scroll-prev');
  const nextBtn = document.getElementById('cal-scroll-next');
  const latestBtn = document.getElementById('cal-jump-latest');
  const viewCarouselBtn = document.getElementById('cal-view-carousel');
  const viewGridBtn = document.getElementById('cal-view-grid');
  const filterBtns = document.querySelectorAll('#calendar-filters .cal-filter-btn');

  controlsWired = true;

  // View Mode: Carousel vs Grid
  if (viewCarouselBtn && viewGridBtn) {
    viewCarouselBtn.addEventListener('click', () => {
      currentCalendarView = 'carousel';
      viewCarouselBtn.classList.add('active');
      viewGridBtn.classList.remove('active');
      const container = $('#calendar-scroll');
      if (container) container.classList.remove('grid-mode');
    });

    viewGridBtn.addEventListener('click', () => {
      currentCalendarView = 'grid';
      viewGridBtn.classList.add('active');
      viewCarouselBtn.classList.remove('active');
      const container = $('#calendar-scroll');
      if (container) container.classList.add('grid-mode');
    });
  }

  // Filter chips
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentCalendarFilter = btn.dataset.filter || 'all';
      applyCalendarFilter();
    });
  });

  prevBtn?.addEventListener('click', () => {
    const container = $('#calendar-scroll');
    if (container) container.scrollBy({ left: -520, behavior: 'smooth' });
  });

  nextBtn?.addEventListener('click', () => {
    const container = $('#calendar-scroll');
    if (container) container.scrollBy({ left: 520, behavior: 'smooth' });
  });

  latestBtn?.addEventListener('click', () => {
    const container = $('#calendar-scroll');
    if (!container) return;
    const currentCard = container.querySelector('.race-card.current');
    const completedCards = container.querySelectorAll('.race-card:not(.upcoming)');
    const firstUpcoming = container.querySelector('.race-card.upcoming');
    const target = currentCard || (completedCards.length > 0 ? completedCards[completedCards.length - 1] : firstUpcoming);
    if (target) {
      if (currentCalendarView === 'carousel') {
        const scrollOffset = target.offsetLeft - container.offsetWidth / 2 + target.offsetWidth / 2;
        container.scrollTo({ left: scrollOffset, behavior: 'smooth' });
      } else {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      target.click();
    }
  });
}

const isCalendarOpen = () => Boolean($('#calendar')?.classList.contains('active-tab'));

/** Open the latest race once the calendar is actually on screen; its telemetry is a dozen requests. */
export function openLatestRaceIfNone() {
  const container = $('#calendar-scroll');
  if (!container || !renderedYear || activeMeetingKey) return;
  const done = container.querySelectorAll('.race-card:not(.upcoming)');
  const target = container.querySelector('.race-card.current:not(.upcoming)') || done[done.length - 1];
  if (!target) return;
  autoSelecting = true;
  target.click();
  autoSelecting = false;
}

export async function initCalendar(year) {
  const container = $('#calendar-scroll');
  const loadId = ++calendarLoadId;
  // During background sync this runs again for the same season: keep the user's race and scroll position
  const isRefresh = renderedYear === year && Boolean(container.querySelector('.race-card'));
  const prevScroll = container.scrollLeft;
  wireCalendarControls();
  if (!isRefresh) {
    activeMeetingKey = null;
    container.innerHTML = Array(8).fill('<div class="skeleton skeleton-card" style="flex:0 0 240px;height:260px;"></div>').join('');
  }

  try {
    const [meetings, seasonData, outlineOf] = await Promise.all([
      getMeetings(year),
      getSeasonData(year), // already compiled from standings
      trackOutlines(),
    ]);
    if (loadId !== calendarLoadId) return;

    // Filter to Grand Prix events that are not cancelled
    const gps = meetings.filter(m =>
      m.meeting_name.includes('Grand Prix') && !m.is_cancelled
    );

    const allRaceSessions = seasonData.totalRaceSessions || [];
    const fullRaces = allRaceSessions.filter(s => s.session_name === 'Race');
    const sprintMeetings = new Set(
      allRaceSessions.filter(s => s.session_name === 'Sprint').map(s => s.meeting_key)
    );

    // Get winners from compiled data (zero API calls)
    const winners = new Map();
    for (const race of (seasonData.races || [])) {
      if (race.session_name !== 'Race' || !race.results.length) continue;
      const winnerNum = race.results[0].driver_number;
      const raceDriver = race.drivers ? race.drivers.find(d => d.driver_number === winnerNum) : null;
      const winnerAcronym = raceDriver ? raceDriver.name_acronym : null;
      const winnerInfo = winnerAcronym ? seasonData.drivers.get(winnerAcronym) : null;
      winners.set(race.meeting_key, {
        name: winnerInfo || raceDriver ? surname(winnerInfo || raceDriver) : `#${winnerNum}`,
        team: raceDriver?.team_name || '',
        color: getTeamColor(raceDriver?.team_colour)
      });
    }

    container.innerHTML = '';

    gps.forEach((gp, i) => {
      const raceSession = fullRaces.find(s => s.meeting_key === gp.meeting_key);
      const completed = raceSession ? isPast(raceSession.date_end) : isPast(gp.date_end);
      const hasStarted = isPast(gp.date_start);
      const current = isThisWeek(gp.date_start, gp.date_end);
      const isSprint = sprintMeetings.has(gp.meeting_key);
      const winner = winners.get(gp.meeting_key);

      const card = document.createElement('div');
      card.className = `race-card${(completed || hasStarted) ? '' : ' upcoming'}${current ? ' current' : ''}`;
      card.dataset.meetingKey = gp.meeting_key;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `Round ${i + 1}, ${gp.meeting_name}${winner ? `, won by ${winner.name}` : ''}`);
      card.title = `${gp.circuit_short_name}, ${gp.country_name}`;
      if (raceSession) card.dataset.sessionKey = raceSession.session_key;

      // Render country flag as full-bleed background
      const flagBg = gp.country_flag
        ? `<img class="race-card-flag-bg" src="${gp.country_flag}" alt="${gp.country_code}" loading="lazy">`
        : '';

      // The bar at the bottom: who won, or what a click opens
      const unseen = completed && isUnseen((raceSession || gp).date_end);
      const mark = winner ? 'trophy' : unseen ? 'eyeoff' : completed || hasStarted ? 'analysis' : 'clock';
      const [title, note] = winner ? [winner.name, winner.team]
        : current && !completed ? ['This weekend', hasStarted ? 'Results so far' : 'Session times']
        : unseen ? ['Result hidden', 'Open to show it']
        : completed ? ['Results', 'Winner not known yet'] : ['Upcoming', 'Session times'];

      card.innerHTML = `
        <div class="race-card-top">
          ${flagBg}
          ${outlineOf(gp)}
        </div>
        <div class="race-card-body">
          <div class="race-card-line"><span>Round ${i + 1}</span>${isSprint ? '<span class="race-card-sprint"><i class="ic ic-sprint" aria-hidden="true"></i>Sprint</span>' : ''}</div>
          <div class="race-card-name">${esc(gp.meeting_name.replace(' Grand Prix', ' GP'))}</div>
          <div class="race-card-line"><span class="race-card-place">${esc(gp.circuit_short_name)}</span><span>${formatDateRange(gp.date_start, gp.date_end)}</span></div>
        </div>
        <div class="race-card-foot${winner ? '' : ' is-open'}"${winner ? ` style="--team:${winner.color};--on:${textOn(winner.color)}"` : ''}>
          <span class="race-card-mark"><i class="ic ic-${mark}" aria-hidden="true"></i></span>
          <span class="race-card-who"><b>${esc(title)}</b><small>${esc(note)}</small></span>
        </div>
      `;

      card.addEventListener('click', () => {
        container.querySelectorAll('.race-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        activeMeetingKey = String(gp.meeting_key);
        if ((completed || hasStarted) && raceSession) {
          if (onRaceSelect) {
            onRaceSelect(raceSession.session_key, gp, { scroll: !autoSelecting });
          }
        } else {
          showWeekendTimes(gp);
        }
      });

      container.appendChild(card);
    });

    renderedYear = year;
    applyCalendarFilter();

    if (isRefresh) {
      container.querySelector(`.race-card[data-meeting-key="${activeMeetingKey}"]`)?.classList.add('active');
      container.scrollLeft = prevScroll;
      return;
    }

    // Honor pending Dashboard jump if requested while loading
    if (pendingMeetingSelection) {
      const pendingCard = container.querySelector(`.race-card[data-meeting-key="${pendingMeetingSelection.meetingKey}"]`), { open } = pendingMeetingSelection;
      pendingMeetingSelection = null;
      if (pendingCard) {
        container.querySelectorAll('.race-card').forEach(c => c.classList.remove('active'));
        pendingCard.classList.add('active');
        activeMeetingKey = pendingCard.dataset.meetingKey;
        setTimeout(() => {
          const scrollOffset = pendingCard.offsetLeft - container.offsetWidth / 2 + pendingCard.offsetWidth / 2;
          container.scrollLeft = scrollOffset;
        }, 100);
        if (open) pendingCard.click();
        return;
      }
    }

    // Scroll to current/latest completed race inside the horizontal scroll container (instantly to prevent vertical page jumps)
    const currentCard = container.querySelector('.race-card.current');
    const lastCompletedCards = container.querySelectorAll('.race-card:not(.upcoming)');
    const scrollTarget = currentCard || (lastCompletedCards.length > 0 ? lastCompletedCards[lastCompletedCards.length - 1] : null);
    if (scrollTarget) {
      setTimeout(() => {
        const scrollOffset = scrollTarget.offsetLeft - container.offsetWidth / 2 + scrollTarget.offsetWidth / 2;
        container.scrollLeft = scrollOffset;
      }, 150);
      
      // Auto-load Race Deep-Dive for the latest started/completed card without popping open the future schedule modal on initial load
      if (isCalendarOpen()) openLatestRaceIfNone();
    }

  } catch (err) {
    if (loadId !== calendarLoadId) return;
    renderedYear = null;
    console.error('Calendar init failed:', err);
    container.innerHTML = '<div class="no-data" style="width:100%;"><div class="no-data-text">The calendar could not be loaded. Reload the page to try again.</div></div>';
  }
}
