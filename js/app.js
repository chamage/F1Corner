// =============================================
// PITCORNER — Main App Orchestrator
// =============================================

import { initDashboard } from './dashboard.js';
import { initStandings, getStandingsData, drawStandingsSparklines } from './standings.js';
import { initOnThisDay } from './on-this-day.js';
import { initCalendar, openWhenLoaded, setRaceSelectHandler, openLatestRaceIfNone } from './calendar.js';
import { loadRaceDetail, reopenRaceDetail } from './race-detail.js';
import { initH2H } from './h2h.js';
import { redrawVisibleCharts } from './charts.js';
import { getCacheStats, clearCache, clearSingleSeasonAPICache, isApiLocked, getApiLockoutState } from './api.js';
import { clearSeasonCache, isSeasonPreliminary, clearSingleSeasonCache } from './season-data.js';
import { setupRevealAnimations, debounce, $ } from './utils.js';
import { initFeedbackSupport, showClearCacheModal } from './feedback-support.js';
import { initGames, GAME_TABS } from './games.js';
import { openSeasonPickerModal } from './season-picker.js';
import { initSpoilerSwitch } from './spoiler-switch.js';
import { initAltHistory } from './alt-history.js';
import { updateNavFavoritesBadge, openFavoritesModal } from './favorites.js';
import { seasonNow } from './pages.js';
import { currentPage, goTo, hrefOf, initRouter } from './router.js';

// Available years (1950-2022 Jolpi Ergast mirror, 2023+ OpenF1)
const MAX_SEASON_YEAR = Math.max(2026, new Date().getFullYear());
const AVAILABLE_YEARS = [];
for (let y = MAX_SEASON_YEAR; y >= 1950; y--) {
  AVAILABLE_YEARS.push(y);
}
let currentYear = MAX_SEASON_YEAR;

/**
 * Season to open by default. The new season starts in March, so in January and February
 * the last completed one is far more useful than an empty page.
 */
function getDefaultYear(now = new Date()) {
  const year = seasonNow(now);
  return AVAILABLE_YEARS.includes(year) ? year : MAX_SEASON_YEAR;
}

// Generation counter — prevents stale loads when switching years rapidly
let loadGeneration = 0;

let lockoutBannerTimer = null;

function showLiveLockoutBanner(lockState = getApiLockoutState()) {
  const loadingBanner = $('#api-loading-banner');
  if (!loadingBanner) return;
  const textEl = loadingBanner.querySelector('.api-loading-text');
  if (!textEl) return;

  const liveSession = lockState?.liveSession;
  const title = liveSession && liveSession.session_name
    ? `${liveSession.session_name}${liveSession.circuit_short_name ? ` in ${liveSession.circuit_short_name}` : ''} is under way`
    : 'New results are paused';

  loadingBanner.classList.add('show');
  loadingBanner.style.cursor = 'pointer';
  loadingBanner.title = 'Click to dismiss';
  textEl.innerHTML = `
    <strong>${title}</strong>
    <span>${liveSession?.session_name ? 'New results will appear once the session is over.' : 'Our data source is busy. New results will appear when it is back.'} Everything already loaded still works.</span>
  `;

  if (!loadingBanner.dataset.dismissWired) {
    loadingBanner.dataset.dismissWired = 'true';
    loadingBanner.addEventListener('click', () => {
      loadingBanner.classList.remove('show');
    });
  }

  if (lockoutBannerTimer) clearTimeout(lockoutBannerTimer);
  lockoutBannerTimer = setTimeout(() => {
    loadingBanner.classList.remove('show');
  }, 7500);
}

const BLANK_IMAGE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'%3E%3Crect fill='%232d3137' width='80' height='80'/%3E%3C/svg%3E";

// Pictures that fail to load: hide them, show the initials beside them, or use a blank
document.addEventListener('error', (e) => {
  const img = e.target;
  const action = img instanceof HTMLImageElement && img.dataset.imgError;
  if (!action) return;
  delete img.dataset.imgError; // act once, never loop
  if (action === 'blank') {
    img.src = BLANK_IMAGE;
    return;
  }
  img.style.display = 'none';
  if (action === 'next' && img.nextElementSibling) img.nextElementSibling.style.display = 'inline-flex';
}, true);

async function init() {
  document.querySelector('.api-loading-dismiss')?.addEventListener('click', () => {
    document.getElementById('api-loading-banner')?.classList.remove('show');
  });

  // Determine default year — use last selected year from localStorage, fallback to current year
  const savedYear = localStorage.getItem('pitcorner_selected_year');
  if (savedYear && AVAILABLE_YEARS.includes(parseInt(savedYear))) {
    currentYear = parseInt(savedYear);
  } else {
    currentYear = getDefaultYear();
  }

  // Setup year selector using our premium visual cockpit grid modal
  const currentYearDisplay = $('#current-year-display');
  if (currentYearDisplay) {
    currentYearDisplay.textContent = currentYear;
  }

  const trigger = $('#year-select-trigger');
  if (trigger) {
    trigger.addEventListener('click', () => {
      openSeasonPickerModal(currentYear, AVAILABLE_YEARS, (selectedYear) => {
        currentYear = selectedYear;
        localStorage.setItem('pitcorner_selected_year', currentYear);
        if (currentYearDisplay) {
          currentYearDisplay.textContent = currentYear;
        }
        loadAll(currentYear);
      });
    });
  }

  // Setup navigation
  setupNav();
  setupBackToTop();

  // Setup feedback & support event listeners
  initFeedbackSupport();

  // Setup Favorite Driver & Team navbar trigger
  updateNavFavoritesBadge();
  const favBtn = document.getElementById('nav-favorites-btn');
  if (favBtn) {
    favBtn.addEventListener('click', () => {
      openFavoritesModal(currentYear);
    });
  }

  // Setup race select callback
  setRaceSelectHandler((sessionKey, meetingInfo, options) => {
    loadRaceDetail(sessionKey, meetingInfo, options);
  });

  // Canvas charts stretch when the window is resized or the phone is rotated
  window.addEventListener('resize', debounce(redrawVisibleCharts, 150));

  // Let keyboard users open table rows and race cards with Enter or Space
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('tr[tabindex], .race-card')) {
      e.preventDefault();
      e.target.click();
    }
  });

  // Setup clear cache button with confirmation modal and single-season option
  const clearBtn = document.getElementById('clear-cache-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      showClearCacheModal(
        currentYear,
        // Option 1: Clear current season only
        async () => {
          await clearSingleSeasonAPICache(currentYear);
          await clearSingleSeasonCache(currentYear);
          await updateCacheStatus();
          loadAll(currentYear);
        },
        // Option 2: Clear entire cache
        async () => {
          await clearCache();
          await clearSeasonCache();
          await updateCacheStatus();
          loadAll(currentYear);
        }
      );
    });
  }

  initGames();
  initSpoilerSwitch();
  // The season isn't remembered: the next visit starts with the one chosen before
  initOnThisDay((year, meetingKey) => {
    currentYear = year;
    if (currentYearDisplay) currentYearDisplay.textContent = year;
    openWhenLoaded(meetingKey);
    goTo('calendar');
    loadAll(year);
  });
  window.addEventListener('pitcorner:hiding-changed', async () => {
    reopenRaceDetail();
    await redrawSeason(currentYear);
  });

  // From the page of a race or season: /races?year=1988&race=1988_3, /standings?year=1988
  const asked = ['calendar', 'standings'].includes(currentPage()) && new URLSearchParams(window.location.search);
  if (asked && AVAILABLE_YEARS.includes(Number(asked.get('year')))) {
    currentYear = Number(asked.get('year'));
    if (currentYearDisplay) currentYearDisplay.textContent = currentYear;
    if (asked.get('race')) openWhenLoaded(asked.get('race'));
    window.history.replaceState(null, '', hrefOf(currentPage()));
  }

  // Load everything
  loadAll(currentYear);

  // Listen for live session API lockout circuit breaker events
  window.addEventListener('pitcorner:api-lockout', (e) => {
    showLiveLockoutBanner(e.detail);
  });

  // Setup background refresh listener
  // Updates arrive faster than a full re-render finishes, so run one at a time and only keep the latest
  let refreshRunning = false;
  let queuedUpdate = null;
  document.addEventListener('pitcorner:season-updated', async (e) => {
    queuedUpdate = e.detail;
    if (refreshRunning) return;
    refreshRunning = true;
    while (queuedUpdate) {
      const update = queuedUpdate;
      queuedUpdate = null;
      if (update.year === currentYear) await applySeasonUpdate(update);
    }
    refreshRunning = false;
  });
}

/** Draws every tab again with the season that is already loaded */
async function redrawSeason(year) {
  const isSuperseded = () => year !== currentYear;
  try {
    await initDashboard(year);
    if (isSuperseded()) return;
    await initStandings(year);
    if (isSuperseded()) return;
    await initCalendar(year);
    if (isSuperseded()) return;
    await initH2H(year);
    if (isSuperseded()) return;
    await initAltHistory(year);
    if (isSuperseded()) return;
  } catch (err) {
    console.warn('[App] Silent background refresh failed:', err);
  }
}

async function applySeasonUpdate({ year, seasonData }) {
  await redrawSeason(year);

  const banner = $('#api-loading-banner');
  if (banner) {
    if (seasonData.is_fetching_background) {
      setBannerText(banner, `Loading ${year} results`, `${seasonData.sync_done} of ${seasonData.sync_total} sessions. You can keep browsing.`);
      setBannerProgress(banner, seasonData.sync_total ? seasonData.sync_done / seasonData.sync_total : null);
    } else if (seasonData.is_preliminary) {
      setBannerText(banner, 'Some results are missing', 'Our data source did not answer in time. Reload the page later to get the rest.');
      setTimeout(() => banner.classList.remove('show'), 5000);
    } else {
      banner.classList.remove('show');
    }
  }
  await updateCacheStatus();
}

function setBannerText(banner, title, detail) {
  const textEl = banner.querySelector('.api-loading-text');
  if (textEl) textEl.innerHTML = `<strong>${title}</strong><span>${detail}</span>`;
}

/** 0..1 shows real progress; null shows the moving "working on it" bar. */
function setBannerProgress(banner, ratio) {
  const bar = banner.querySelector('.api-loading-progress-bar');
  if (!bar) return;
  bar.classList.toggle('determinate', ratio !== null);
  bar.style.width = ratio !== null ? `${Math.round(ratio * 100)}%` : '';
}

async function loadAll(year) {
  // Increment generation — any in-flight load for a previous year will bail out
  const gen = ++loadGeneration;

  // Show loading banner
  const loadingBanner = $('#api-loading-banner');
  if (loadingBanner) {
    loadingBanner.classList.add('show');
    setBannerText(loadingBanner, `Loading ${year} season`, 'Getting the latest results.');
    setBannerProgress(loadingBanner, null);
  }

  // Reset race detail
  const raceDetail = $('#race-detail');
  raceDetail.style.display = 'none';
  raceDetail.classList.remove('active-tab');

  // Show loading state immediately for all sections
  showLoadingStates();

  // Load sections SEQUENTIALLY to respect API rate limits (3 req/s, 30 req/min).
  // Each module shares the API cache, so later modules benefit from earlier fetches.
  try {
    await initDashboard(year);
  } catch (e) { console.warn('Dashboard init error:', e); }
  if (gen !== loadGeneration) return; // Year changed while loading

  try {
    await initStandings(year);
  } catch (e) { console.warn('Standings init error:', e); }
  if (gen !== loadGeneration) return;

  try {
    await initCalendar(year);
  } catch (e) { console.warn('Calendar init error:', e); }
  if (gen !== loadGeneration) return;

  try {
    await initH2H(year);
  } catch (e) { console.warn('H2H init error:', e); }
  if (gen !== loadGeneration) return;

  try {
    await initAltHistory(year);
  } catch (e) { console.warn('Alt History init error:', e); }
  if (gen !== loadGeneration) return;

  // Setup reveal animations
  setTimeout(() => setupRevealAnimations(), 500);

  // Update cache stats in footer
  await updateCacheStatus();

  // Hide loading banner when loaded successfully, or show lockout / preliminary status
  const isPrelim = isSeasonPreliminary(year);
  if (isApiLocked() && parseInt(year) > 2022) {
    showLiveLockoutBanner(getApiLockoutState());
  } else if (!isPrelim && loadingBanner) {
    loadingBanner.classList.remove('show');
  } else if (isPrelim && loadingBanner) {
    setBannerText(loadingBanner, `Loading ${year} results`, 'You can keep browsing while the rest comes in.');
  }
}

function showLoadingStates() {
  // Standings
  const standingsContent = $('#standings-content');
  if (standingsContent) {
    standingsContent.innerHTML = Array(8).fill('<div class="skeleton skeleton-row"></div>').join('');
  }

  // Calendar
  const calendarScroll = $('#calendar-scroll');
  if (calendarScroll) {
    calendarScroll.innerHTML = Array(6).fill('<div class="skeleton skeleton-card" style="flex:0 0 240px;height:260px;"></div>').join('');
  }

  // H2H
  const h2hComparison = $('#h2h-comparison');
  if (h2hComparison) {
    h2hComparison.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
  }

  // Reset hero stats & Command Center bento cards
  const statIds = ['stat-races', 'stat-sprints', 'stat-overtakes', 'stat-fastest'];
  for (const id of statIds) {
    const el = document.getElementById(id);
    if (el) el.textContent = '…';
  }

  const wdcList = document.getElementById('cmd-wdc-list');
  if (wdcList) {
    wdcList.innerHTML = Array(10).fill('<div class="skeleton tower-skeleton"></div>').join('');
  }
  const wccList = document.getElementById('cmd-wcc-list');
  if (wccList) {
    wccList.innerHTML = Array(10).fill('<div class="skeleton tower-skeleton"></div>').join('');
  }
  const latestRaceInfo = document.getElementById('latest-race-info');
  if (latestRaceInfo) {
    latestRaceInfo.innerHTML = Array(2).fill('<div class="skeleton skeleton-row" style="height:68px;"></div>').join('');
  }
}

async function updateCacheStatus() {
  const stats = await getCacheStats();
  const infoEl = document.getElementById('cache-info');
  if (infoEl) {
    infoEl.textContent = `${(stats.localStorageKB / 1024).toFixed(1)} MB saved on this device`;
  }
}

function setupNav() {
  // Mobile menu toggle
  const toggle = $('#nav-toggle');
  const mobileMenu = $('#mobile-menu');

  if (toggle && mobileMenu) {
    const setMenuOpen = (open) => {
      mobileMenu.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => setMenuOpen(!mobileMenu.classList.contains('open')));

    // Menu entries reuse the footer buttons' actions
    mobileMenu.querySelectorAll('[data-opens]').forEach(item => {
      item.addEventListener('click', () => {
        setMenuOpen(false);
        document.getElementById(item.dataset.opens)?.click();
      });
    });

    document.addEventListener('click', (e) => {
      if (mobileMenu.classList.contains('open') && !mobileMenu.contains(e.target) && !toggle.contains(e.target)) setMenuOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    });
  }

  initRouter();
  window.addEventListener('pitcorner:page', () => switchTab(currentPage()));
  switchTab(currentPage());
}

function switchTab(tabId) {
  // The games share a page. Predicting a podium belongs to the races.
  const places = (tabId === 'podium' ? ['podium', 'calendar'] : [GAME_TABS.includes(tabId) ? 'daily' : tabId]).map(hrefOf);
  if (GAME_TABS.includes(tabId)) tabId = 'daily';

  // Update sections active status
  document.querySelectorAll('.section').forEach(sec => {
    if (sec.id === 'race-detail') {
      if (tabId === 'calendar') {
        const hasActiveCard = document.querySelector('#calendar-scroll .race-card.active');
        if (hasActiveCard) {
          sec.style.display = 'block';
          sec.classList.add('active-tab');
          sec.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
        } else {
          sec.style.display = 'none';
          sec.classList.remove('active-tab');
        }
      } else {
        sec.classList.remove('active-tab');
        sec.style.display = 'none'; // Explicitly hide when not on calendar tab
      }
    } else if (sec.id === tabId) {
      sec.classList.add('active-tab');
      // Trigger reveal animations inside the active tab immediately
      sec.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
    } else {
      sec.classList.remove('active-tab');
    }
  });

  if (tabId === 'calendar') openLatestRaceIfNone();

  // Reset scroll position to top of the page
  window.scrollTo({ top: 0, behavior: 'instant' });

  // Charts drawn while this tab was hidden had no size, so paint them now
  requestAnimationFrame(redrawVisibleCharts);

  // Redraw sparkline canvases when switching to Standings tab
  // (canvases rendered in hidden tabs have zero dimensions)
  if (tabId === 'standings') {
    const standings = getStandingsData();
    const container = $('#standings-content');
    if (standings && container) {
      requestAnimationFrame(() => drawStandingsSparklines(standings, container));
    }
  }

  // Scroll calendar to the current or latest completed race card
  if (tabId === 'calendar') {
    const container = $('#calendar-scroll');
    if (container) {
      const currentCard = container.querySelector('.race-card.current');
      const lastCompletedCards = container.querySelectorAll('.race-card:not(.upcoming)');
      const scrollTarget = currentCard || (lastCompletedCards.length > 0 ? lastCompletedCards[lastCompletedCards.length - 1] : null);
      if (scrollTarget) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            const scrollOffset = scrollTarget.offsetLeft - container.offsetWidth / 2 + scrollTarget.offsetWidth / 2;
            container.scrollLeft = scrollOffset;
          }, 100);
        });
      }
    }
  }

  // Update active links on nav, mobile menu, and mobile bottom dock
  const navLinks = document.querySelectorAll('.nav-links a, .mobile-menu a, .mobile-bottom-nav a');
  navLinks.forEach(link => {
    const href = link.getAttribute('href');
    const isCurrent = places.includes(href);
    link.classList.toggle('active', isCurrent);
    if (isCurrent) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function setupBackToTop() {
  const backToTopBtn = document.getElementById('back-to-top-btn');
  if (!backToTopBtn) return;

  // Toggle visibility on scroll
  window.addEventListener('scroll', () => {
    if (window.scrollY > 400) {
      backToTopBtn.classList.add('show');
    } else {
      backToTopBtn.classList.remove('show');
    }
  });

  // Smooth scroll back to top when clicked
  backToTopBtn.addEventListener('click', () => {
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  });
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
