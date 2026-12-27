// =============================================
// PITCORNER — Season Command Center Dashboard
// Uses compiled season data (shared)
// =============================================

import { getMeetings, getOvertakes } from './api.js';
import { getSeasonData, computeStandingsFromSeason } from './season-data.js';
import { cleanExternalData, isPast, isThisWeek, formatDateRange, formatLapTime, getTeamColor, $, textOn } from './utils.js';
import { logoOf, photoAt } from './driver-photos.js';
import { drawLineChart, withTeammateDashes } from './charts.js';
import { showWeekendTimes } from './weekend-times.js';
import { showDriverProfile } from './driver-profile.js';
import { showTeamProfile } from './team-profile.js';
import { setStandingsView } from './standings.js';
import { selectCalendarMeeting } from './calendar.js';
import { getFavorites, isFavoriteDriver, isFavoriteTeam, openFavoritesModal } from './favorites.js';

let dashboardCountdownInterval = null;
let quickLinksWired = false;
let favoritesListenerWired = false;
let lastDashboardRenderCtx = null;
let dashboardLoadId = 0;

function renderCommandFavorites(ctx) {
  const strip = document.getElementById('cmd-favorites-strip');
  if (!strip || !ctx || !ctx.standings) return;

  const { standings, lastCompiledRace, gps, year } = ctx;
  const fav = getFavorites();
  const hasFav = Boolean(fav.driver || fav.team);

  strip.style.display = 'block';

  if (!hasFav) {
    strip.innerHTML = `
      <div class="cmd-fav-prompt">
        <div class="cmd-fav-prompt-left">
          <span class="cmd-fav-prompt-icon"><i class="ic ic-star" aria-hidden="true"></i></span>
          <span>Follow a driver and team to see them highlighted everywhere.</span>
        </div>
        <button type="button" class="cmd-fav-manage-btn" id="cmd-open-fav-picker">
          <i class="ic ic-star" aria-hidden="true"></i> Choose favorites
        </button>
      </div>
    `;
    document.getElementById('cmd-open-fav-picker')?.addEventListener('click', () => openFavoritesModal(year));
    return;
  }

  const cards = [];

  if (fav.driver) {
    const dIdx = (standings.drivers || []).findIndex(d => isFavoriteDriver(d.name_acronym));
    if (dIdx !== -1) {
      const d = standings.drivers[dIdx];
      const pos = dIdx + 1;
      const leaderPts = standings.drivers[0]?.points || 0;
      const color = getTeamColor(d.team_colour);
      const gapStr = pos === 1 ? 'Leading' : formatPointsDiff(leaderPts, d.points);

      let lastResText = 'No GP yet';
      if (lastCompiledRace && lastCompiledRace.results) {
        const lastMeeting = (gps || []).find(m => m.meeting_key === lastCompiledRace.meeting_key);
        const gpShort = lastMeeting?.circuit_short_name || lastCompiledRace.circuit_short_name || 'Last GP';
        const rEntry = (d.allResults || []).find(ar => !ar.isSprint && ar.meeting_key === lastCompiledRace.meeting_key);
        if (rEntry && rEntry.status !== 'ABSENT') {
          const st = rEntry.status === 'FINISHED' ? `P${rEntry.position}` : rEntry.status;
          lastResText = `${st} • ${gpShort}`;
        }
      }

      const avatar = d.headshot_url
        ? `<img class="cmd-fav-avatar" src="${photoAt(d.headshot_url, 44)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide">`
        : `<span class="cmd-driver-monogram" style="border-color:${color};color:${color};">${d.name_acronym}</span>`;

      cards.push(`
        <div class="cmd-fav-card" data-fav-open-driver="${d.name_acronym}" style="--fav-accent:${color}" title="Click to open ${d.full_name} profile">
          <div class="cmd-fav-card-glow" style="background:${color}"></div>
          ${avatar}
          <div class="cmd-fav-card-main">
            <div class="cmd-fav-tag">Your driver</div>
            <div class="cmd-fav-name">${d.full_name} <span class="cmd-fav-team-sub">• ${d.team_name}</span></div>
            <div class="cmd-fav-metrics">
              <span><strong>${d.wins || 0}</strong> Wins</span>
              <span><strong>${d.podiums || 0}</strong> Podiums</span>
              <span>Last: <strong>${lastResText}</strong></span>
            </div>
          </div>
          <div class="cmd-fav-card-right">
            <div class="cmd-fav-rank" style="color:${pos <= 3 ? color : 'var(--text-primary)'}">P${pos}</div>
            <div class="cmd-fav-pts">${d.points} <span>pts</span></div>
            <div class="cmd-fav-gap">${gapStr}</div>
          </div>
        </div>
      `);
    } else {
      cards.push(`
        <div class="cmd-fav-card inactive" data-fav-edit="drivers">
          <div class="cmd-fav-card-main">
            <div class="cmd-fav-tag">Your driver</div>
            <div class="cmd-fav-name">${cleanExternalData(fav.driver)} <span class="cmd-fav-team-sub">not on ${year} grid</span></div>
          </div>
          <span class="cmd-fav-change-pill">Change</span>
        </div>
      `);
    }
  }

  if (fav.team) {
    const tIdx = (standings.constructors || []).findIndex(t => isFavoriteTeam(t.team_name));
    if (tIdx !== -1) {
      const t = standings.constructors[tIdx];
      const pos = tIdx + 1;
      const leaderPts = standings.constructors[0]?.points || 0;
      const color = getTeamColor(t.team_colour);
      const gapStr = pos === 1 ? 'Leading' : formatPointsDiff(leaderPts, t.points);
      const driversLine = (t.drivers || []).map(dr => `${dr.name} (${dr.points})`).join(' · ');

      const logo = logoOf(t.team_name, standings.year, 40);
      cards.push(`
        <div class="cmd-fav-card" data-fav-open-team="${t.team_name}" style="--fav-accent:${color}" title="Click to open ${t.team_name} profile">
          <div class="cmd-fav-card-glow" style="background:${color}"></div>
          ${logo ? `<img class="team-row-logo${logo.white ? ' is-white' : ''}" style="--team:${color}" src="${logo.url}" alt="" loading="lazy" data-img-error="next">` : ''}
          <span class="cmd-fav-team-emblem" style="${logo ? 'display:none;' : ''}background:${color}20;border-color:${color}66;color:${color}">
            <i class="ic ic-car" aria-hidden="true"></i>
          </span>
          <div class="cmd-fav-card-main">
            <div class="cmd-fav-tag">Your team</div>
            <div class="cmd-fav-name">${t.team_name}</div>
            <div class="cmd-fav-metrics">
              <span><strong>${t.wins || 0}</strong> Wins</span>
              ${driversLine ? `<span>${driversLine}</span>` : ''}
            </div>
          </div>
          <div class="cmd-fav-card-right">
            <div class="cmd-fav-rank" style="color:${pos <= 3 ? color : 'var(--text-primary)'}">P${pos}</div>
            <div class="cmd-fav-pts">${t.points} <span>pts</span></div>
            <div class="cmd-fav-gap">${gapStr}</div>
          </div>
        </div>
      `);
    } else {
      cards.push(`
        <div class="cmd-fav-card inactive" data-fav-edit="teams">
          <div class="cmd-fav-card-main">
            <div class="cmd-fav-tag">Your team</div>
            <div class="cmd-fav-name">${cleanExternalData(fav.team)} <span class="cmd-fav-team-sub">not in ${year} constructors</span></div>
          </div>
          <span class="cmd-fav-change-pill">Change</span>
        </div>
      `);
    }
  }

  strip.innerHTML = `
    <div class="cmd-fav-Spotlight-wrap">
      <div class="cmd-fav-cards-grid ${cards.length === 1 ? 'single' : ''}">
        ${cards.join('')}
      </div>
      <button type="button" class="cmd-fav-edit-icon-btn" id="cmd-edit-favorites-btn" title="Manage Pinned Driver &amp; Team" aria-label="Manage Pinned Favorites">
        <i class="ic ic-rules" aria-hidden="true"></i>
      </button>
    </div>
  `;

  document.getElementById('cmd-edit-favorites-btn')?.addEventListener('click', () => openFavoritesModal(year));

  strip.querySelectorAll('[data-fav-open-driver]').forEach(el => {
    el.addEventListener('click', () => {
      const acr = el.dataset.favOpenDriver;
      const driver = standings.drivers.find(d => d.name_acronym === acr);
      if (driver) showDriverProfile(driver, standings, standings.raceSessions || []);
    });
  });

  strip.querySelectorAll('[data-fav-open-team]').forEach(el => {
    el.addEventListener('click', () => {
      const tName = el.dataset.favOpenTeam;
      const team = standings.constructors.find(c => c.team_name === tName);
      if (team) showTeamProfile(team, standings);
    });
  });

  strip.querySelectorAll('[data-fav-edit]').forEach(el => {
    el.addEventListener('click', () => openFavoritesModal(year, el.dataset.favEdit));
  });
}

function wireCommandQuickLinks() {
  if (quickLinksWired) return;
  const gotoDrivers = document.getElementById('cmd-goto-drivers');
  const gotoConstructors = document.getElementById('cmd-goto-constructors');
  if (!gotoDrivers && !gotoConstructors) return;

  quickLinksWired = true;

  gotoDrivers?.addEventListener('click', () => {
    setStandingsView('drivers');
    window.location.hash = '#standings';
  });

  gotoConstructors?.addEventListener('click', () => {
    setStandingsView('constructors');
    window.location.hash = '#standings';
  });
}

function formatPointsDiff(leaderPts, pts) {
  const diff = Math.round(((leaderPts - pts) + Number.EPSILON) * 100) / 100;
  return diff === 0 ? 'Level' : `−${diff}`;
}

function getPosDeltaBadge(change) {
  if (!change) return '';
  if (change > 0) {
    return `<span class="cmd-pos-delta up" title="Up ${change} since previous round"><i class="ic ic-rise" aria-hidden="true"></i>${change}</span>`;
  }
  const abs = Math.abs(change);
  return `<span class="cmd-pos-delta down" title="Down ${abs} since previous round"><i class="ic ic-fall" aria-hidden="true"></i>${abs}</span>`;
}

/** One line of the timing tower. */
function towerRow({ attr, pos, color, name, sub, isFav, change, isChampion, gap, points }) {
  return `
    <button type="button" class="cmd-leader-row tower-row${isFav ? ' is-fav' : ''}" ${attr} title="Open ${name}">
      <span class="tower-pos" style="background:${color};color:${textOn(color)}">${pos}</span>
      <span class="tower-name"><strong>${name}</strong><small>${sub}</small></span>
      ${isFav ? '<i class="ic ic-starred tower-star" title="Your favorite" role="img" aria-label="Your favorite"></i>' : ''}
      ${getPosDeltaBadge(change)}
      <span class="tower-gap">${isChampion ? '<i class="ic ic-trophy" aria-hidden="true"></i> Champion' : gap}</span>
      <span class="tower-pts">${points}</span>
    </button>
  `;
}

function renderCommandStandings(standings, year) {
  const wdcEl = document.getElementById('cmd-wdc-list');
  const wccEl = document.getElementById('cmd-wcc-list');

  // 1. Drivers Top 5
  if (wdcEl) {
    const topDrivers = (standings.drivers || []).slice(0, 10);
    if (topDrivers.length === 0) {
      wdcEl.innerHTML = `
        <div class="cmd-empty-state">
          <i class="ic ic-flag" aria-hidden="true"></i>
          <span>Standings open after Round 1</span>
        </div>
      `;
    } else {
      const leaderPts = topDrivers[0].points || 0;
      wdcEl.innerHTML = topDrivers.map((d, idx) => towerRow({
        attr: `data-driver="${d.name_acronym}"`,
        pos: idx + 1,
        color: getTeamColor(d.team_colour),
        name: d.full_name || d.name_acronym,
        sub: d.team_name || '',
        isFav: isFavoriteDriver(d.name_acronym),
        change: d.positionChange,
        isChampion: idx === 0 && (standings.isFinished || standings.driverClinched),
        gap: idx === 0 ? '' : formatPointsDiff(leaderPts, d.points),
        points: d.points
      })).join('');

      wdcEl.querySelectorAll('.cmd-leader-row[data-driver]').forEach(btn => {
        btn.addEventListener('click', () => {
          const acronym = btn.dataset.driver;
          const driver = standings.drivers.find(d => d.name_acronym === acronym);
          if (driver) {
            showDriverProfile(driver, standings, standings.raceSessions || []);
          }
        });
      });
    }
  }

  // 2. Constructors Top 5
  if (wccEl) {
    const topTeams = standings.hasConstructorsTitle ? (standings.constructors || []).slice(0, 10) : [];
    if (topTeams.length === 0) {
      const pre1958 = Number(year) < 1958;
      wccEl.innerHTML = `
        <div class="cmd-empty-state">
          <i class="ic ic-car" aria-hidden="true"></i>
          <span>${pre1958 ? "Constructors' title began in 1958" : 'Standings open after Round 1'}</span>
        </div>
      `;
    } else {
      const leaderPts = topTeams[0].points || 0;
      wccEl.innerHTML = topTeams.map((t, idx) => towerRow({
        attr: `data-team="${t.team_name}"`,
        pos: idx + 1,
        color: getTeamColor(t.team_colour),
        name: t.team_name,
        sub: (t.drivers || []).slice(0, 3).map(dr => dr.name).join(', '),
        isFav: isFavoriteTeam(t.team_name),
        change: t.positionChange,
        isChampion: idx === 0 && (standings.isFinished || standings.constructorClinched),
        gap: idx === 0 ? '' : formatPointsDiff(leaderPts, t.points),
        points: t.points
      })).join('');

      wccEl.querySelectorAll('.cmd-leader-row[data-team]').forEach(btn => {
        btn.addEventListener('click', () => {
          const teamName = btn.dataset.team;
          const team = standings.constructors.find(c => c.team_name === teamName);
          if (team) {
            showTeamProfile(team, standings);
          }
        });
      });
    }
  }
}

function renderRaceCenter({
  latestRaceEl,
  gps,
  fullRaces,
  sprintRaces,
  lastCompiledRace,
  currentWeekend,
  seasonData,
  standings,
  year
}) {
  if (!latestRaceEl) return;
  if (dashboardCountdownInterval) {
    clearInterval(dashboardCountdownInterval);
    dashboardCountdownInterval = null;
  }

  // Reset legacy inline handlers if any
  latestRaceEl.style.cursor = '';
  latestRaceEl.onclick = null;
  latestRaceEl.onmouseenter = null;
  latestRaceEl.onmouseleave = null;

  const cwRace = currentWeekend ? fullRaces.find(s => s.meeting_key === currentWeekend.meeting_key) : null;
  const isLiveWeekend = Boolean(currentWeekend && (!cwRace || !isPast(cwRace.date_end)));

  const nextUpcoming = isLiveWeekend
    ? currentWeekend
    : gps.find(m => {
        const r = fullRaces.find(s => s.meeting_key === m.meeting_key);
        return r ? !isPast(r.date_end) : !isPast(m.date_end);
      });

  let html = '';

  // Part A: Latest Completed GP + Podium
  let lastMeeting = null;
  if (lastCompiledRace && lastCompiledRace.results && lastCompiledRace.results.length > 0) {
    lastMeeting = gps.find(m => m.meeting_key === lastCompiledRace.meeting_key) || null;
    const roundNum = lastMeeting ? gps.indexOf(lastMeeting) + 1 : (standings.totalRounds || 1);
    const raceTitle = (lastMeeting?.meeting_name || lastCompiledRace.circuit_short_name || 'Grand Prix').replace(' Grand Prix', ' GP');
    const flagImg = lastMeeting?.country_flag
      ? `<img class="cmd-gp-flag" src="${lastMeeting.country_flag}" alt="${lastMeeting.country_code || ''}">`
      : '';

    const podiumRows = lastCompiledRace.results.slice(0, 3).map((res, idx) => {
      const pos = idx + 1;
      const raceDriver = (lastCompiledRace.drivers || []).find(d => d.driver_number === res.driver_number);
      const acronym = raceDriver?.name_acronym || null;
      const seasonDriver = acronym ? seasonData.drivers.get(acronym) : null;
      const standingDriver = acronym ? (standings.drivers || []).find(d => d.name_acronym === acronym) : null;
      const roundEntry = standingDriver?.allResults?.find(ar => !ar.isSprint && ar.meeting_key === lastCompiledRace.meeting_key);

      const resolvedColor = getTeamColor(
        roundEntry?.team_colour ||
        (raceDriver?.team_name && raceDriver.team_name !== 'Unknown' ? raceDriver.team_colour : null) ||
        seasonDriver?.team_colour
      );
      const resolvedTeam = roundEntry?.team_name ||
        (raceDriver?.team_name && raceDriver.team_name !== 'Unknown' ? raceDriver.team_name : null) ||
        seasonDriver?.team_name ||
        '';
      const displayName = seasonDriver?.full_name || raceDriver?.full_name || acronym || `#${res.driver_number}`;
      const shortCode = acronym || displayName.slice(0, 3).toUpperCase();

      return `
        <div class="cmd-podium-item p${pos}">
          <span class="cmd-podium-pos p${pos}">P${pos}</span>
          <span class="cmd-podium-bar" style="background:${resolvedColor};"></span>
          <span class="cmd-podium-driver" title="${displayName}${resolvedTeam ? ' • ' + resolvedTeam : ''}">
            <strong class="cmd-podium-full">${displayName}</strong>
            <strong class="cmd-podium-code">${shortCode}</strong>
          </span>
          <span class="cmd-podium-team">${resolvedTeam}</span>
        </div>
      `;
    }).join('');

    html += `
      <div class="cmd-race-subcard latest">
        <div class="cmd-subcard-top">
          <div class="cmd-subcard-meta">
            <span class="cmd-status-tag completed">Round ${roundNum} result</span>
            <div class="cmd-gp-title-row">
              ${flagImg}
              <span class="cmd-gp-name">${raceTitle}</span>
            </div>
          </div>
          <button type="button" class="cmd-inline-cta primary" id="cmd-analyze-race-btn">
            <i class="ic ic-analysis" aria-hidden="true"></i><span>Race analysis</span>
          </button>
        </div>
        <div class="cmd-podium-list">
          ${podiumRows}
        </div>
      </div>
    `;
  }

  // Part B: Next / Live GP Countdown OR Season Concluded Summary
  if (nextUpcoming) {
    const nextRound = gps.indexOf(nextUpcoming) + 1;
    const nextRaceSession = fullRaces.find(s => s.meeting_key === nextUpcoming.meeting_key);
    const hasSprint = sprintRaces.some(s => s.meeting_key === nextUpcoming.meeting_key);
    const nextTitle = nextUpcoming.meeting_name.replace(' Grand Prix', ' GP');
    const flagImg = nextUpcoming.country_flag
      ? `<img class="cmd-gp-flag" src="${nextUpcoming.country_flag}" alt="${nextUpcoming.country_code || ''}">`
      : '';

    const statusBadge = isLiveWeekend
      ? `<span class="cmd-status-tag live"><span class="live-dot"></span> Race weekend</span>`
      : `<span class="cmd-status-tag upcoming">Next, round ${nextRound}</span>`;

    const sprintTag = hasSprint
      ? `<span class="cmd-sprint-tag"><i class="ic ic-sprint" aria-hidden="true"></i> Sprint</span>`
      : '';

    html += `
      <div class="cmd-race-subcard upcoming ${isLiveWeekend ? 'is-live' : ''}">
        <div class="cmd-subcard-top">
          <div class="cmd-subcard-meta">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${statusBadge}
              ${sprintTag}
            </div>
            <div class="cmd-gp-title-row">
              ${flagImg}
              <span class="cmd-gp-name">${nextTitle}</span>
            </div>
            <div class="cmd-gp-loc">${nextUpcoming.circuit_short_name || nextUpcoming.location} • ${formatDateRange(nextUpcoming.date_start, nextUpcoming.date_end)}</div>
          </div>
          <button type="button" class="cmd-inline-cta" id="cmd-schedule-btn">
            <i class="ic ic-calendar" aria-hidden="true"></i><span>Session times</span>
          </button>
        </div>
        <div class="cmd-countdown-strip" id="cmd-countdown-strip">
          <span class="cmd-countdown-label" id="cmd-countdown-label">Lights out in</span>
          <span class="cmd-countdown-timer" id="cmd-countdown-timer">--d --h --m --s</span>
        </div>
      </div>
    `;
  } else if (standings.isPreliminary) {
    // Every race is over but results are still downloading: naming a champion now would be wrong
    const pct = standings.syncTotal > 0 ? Math.round((standings.syncDone / standings.syncTotal) * 100) : 0;
    html += `
      <div class="cmd-race-subcard cmd-sync-card" role="status">
        <div class="cmd-concluded-row">
          <span class="cmd-status-tag upcoming"><i class="ic ic-signal" aria-hidden="true"></i> Loading season</span>
          <span class="cmd-concluded-count">${standings.syncDone} of ${standings.syncTotal} sessions</span>
        </div>
        <div class="cmd-sync-bar"><span style="width:${pct}%"></span></div>
        <div class="cmd-sync-note">Points and positions are partial until every result is in.</div>
      </div>
    `;
  } else if (lastCompiledRace) {
    const champDriver = standings.drivers?.[0];
    const champTeam = standings.hasConstructorsTitle ? standings.constructors?.[0] : null;
    html += `
      <div class="cmd-race-subcard concluded">
        <div class="cmd-concluded-row">
          <span class="cmd-status-tag concluded-tag">${year} champions</span>
          <span class="cmd-concluded-count"></span>
        </div>
        ${champDriver ? `
          <div class="cmd-concluded-champs">
            <span><i class="ic ic-crown" style="color:#ffd700;" aria-hidden="true"></i> <strong>${champDriver.full_name}</strong> (${champDriver.points} pts)</span>
            ${champTeam ? `<span><i class="ic ic-trophy" style="color:#ffd700;" aria-hidden="true"></i> <strong>${champTeam.team_name}</strong></span>` : ''}
          </div>
        ` : ''}
      </div>
    `;
  } else {
    html = `
      <div class="cmd-empty-state">
        <i class="ic ic-calendar" aria-hidden="true"></i>
        <span>No race sessions scheduled yet for ${year}</span>
      </div>
    `;
  }

  latestRaceEl.innerHTML = html;

  // Wire "Analyze" button -> jump to Calendar + Race Deep-Dive
  const analyzeBtn = document.getElementById('cmd-analyze-race-btn');
  if (analyzeBtn && lastCompiledRace) {
    analyzeBtn.addEventListener('click', () => {
      const fallbackMeeting = lastMeeting || {
        meeting_key: lastCompiledRace.meeting_key,
        meeting_name: `${lastCompiledRace.circuit_short_name || ''} Grand Prix`.trim(),
        circuit_short_name: lastCompiledRace.circuit_short_name,
        year
      };
      selectCalendarMeeting(lastCompiledRace.meeting_key, lastCompiledRace.session_key, fallbackMeeting);
    });
  }

  // Wire "Schedule" button -> open Weekend Schedule modal
  const scheduleBtn = document.getElementById('cmd-schedule-btn');
  if (scheduleBtn && nextUpcoming) {
    scheduleBtn.addEventListener('click', () => {
      showWeekendTimes(nextUpcoming);
    });
  }

  // Start live ticking countdown if upcoming/live GP exists
  if (nextUpcoming) {
    const nextRaceSession = fullRaces.find(s => s.meeting_key === nextUpcoming.meeting_key);
    const labelEl = document.getElementById('cmd-countdown-label');
    const timerEl = document.getElementById('cmd-countdown-timer');

    const updateTick = () => {
      if (!timerEl || !labelEl) return;
      const now = Date.now();
      const raceStartMs = nextRaceSession?.date_start ? new Date(nextRaceSession.date_start).getTime() : null;
      const raceEndMs = nextRaceSession?.date_end ? new Date(nextRaceSession.date_end).getTime() : null;
      const weekendStartMs = new Date(nextUpcoming.date_start).getTime();

      if (raceStartMs && raceEndMs && now >= raceStartMs && now <= raceEndMs) {
        labelEl.textContent = 'Grand Prix Status';
        timerEl.innerHTML = '<span class="cmd-live-now">Race on now</span>';
        return;
      }

      const targetMs = (raceStartMs && raceStartMs > now) ? raceStartMs : weekendStartMs;
      const isRaceTarget = Boolean(raceStartMs && raceStartMs > now);

      if (targetMs > now) {
        const diff = targetMs - now;
        const d = Math.floor(diff / 86400000);
        const h = Math.floor((diff % 86400000) / 3600000);
        const m = Math.floor((diff % 3600000) / 60000);
        const s = Math.floor((diff % 60000) / 1000);
        const pad = n => String(n).padStart(2, '0');

        labelEl.textContent = isRaceTarget ? 'Lights out in' : 'Weekend starts in';
        timerEl.textContent = `${d > 0 ? d + 'd ' : ''}${pad(h)}h ${pad(m)}m ${pad(s)}s`;
      } else {
        labelEl.textContent = 'Weekend Status';
        timerEl.innerHTML = '<span class="cmd-live-now">Under way</span>';
      }
    };

    updateTick();
    dashboardCountdownInterval = setInterval(updateTick, 1000);
  }
}

export async function initDashboard(year, forceResetChart = false) {
  const heroBadge = $('#hero-badge-text');
  const latestRaceEl = $('#latest-race-info');
  const progressFill = $('#progress-fill');
  const progressLabel = $('#progress-completed');

  const loadId = ++dashboardLoadId;
  // Background refresh of the season already on screen: update in place, no flashing placeholders
  const isRefresh = lastDashboardRenderCtx?.year === year;

  wireCommandQuickLinks();

  if (!isRefresh && dashboardCountdownInterval) {
    clearInterval(dashboardCountdownInterval);
    dashboardCountdownInterval = null;
  }

  heroBadge.textContent = `${year} season`;

  // Reset stats while loading
  if (!isRefresh) {
    for (const id of ['stat-races', 'stat-sprints', 'stat-overtakes', 'stat-fastest']) {
      document.getElementById(id).textContent = '…';
    }
  }

  try {
    const [meetings, seasonData] = await Promise.all([
      getMeetings(year),
      getSeasonData(year),
    ]);
    if (loadId !== dashboardLoadId) return; // a newer season was picked while this one loaded

    // Filter to actual Grand Prix events that aren't cancelled
    const gps = meetings.filter(m =>
      m.meeting_name.includes('Grand Prix') && !m.is_cancelled
    );

    const allRaceSessions = seasonData.totalRaceSessions || [];
    const fullRaces = allRaceSessions.filter(s => s.session_name === 'Race');
    const completedRaces = fullRaces.filter(s => isPast(s.date_end));
    const sprintRaces = allRaceSessions.filter(s => s.session_name === 'Sprint');
    const completedSprints = sprintRaces.filter(s => isPast(s.date_end));

    // Season progress
    const totalRaces = gps.length;
    const completedCount = completedRaces.length;
    const progressPct = totalRaces > 0 ? (completedCount / totalRaces) * 100 : 0;
    progressFill.style.width = `${progressPct}%`;
    progressLabel.textContent = `${completedCount} of ${totalRaces} races`;
    document.getElementById('season-ticks-bar')?.style.setProperty('--races', totalRaces || 1);

    // Update basic stat cards immediately
    document.getElementById('stat-races').textContent = `${completedCount}/${totalRaces}`;
    document.getElementById('stat-sprints').textContent = sprintRaces.length > 0
      ? `${completedSprints.length}/${sprintRaces.length}`
      : '0';

    // Find current weekend & latest compiled race
    const currentWeekend = gps.find(m => isThisWeek(m.date_start, m.date_end));
    const compiledRaces = seasonData.races || [];
    const lastCompiledRace = compiledRaces.filter(r => r.session_name === 'Race').pop();

    // Find the overall fastest lap of the season
    let overallFastestLap = null;
    let overallFastestDriver = null;
    let overallFastestRace = null;
    for (const race of compiledRaces) {
      if (race.fastest_lap_time && (!overallFastestLap || race.fastest_lap_time < overallFastestLap)) {
        overallFastestLap = race.fastest_lap_time;
        overallFastestDriver = race.fastest_lap_driver;
        overallFastestRace = race;
      }
    }

    if (overallFastestLap && overallFastestDriver) {
      const raceDriver = overallFastestRace.drivers ? overallFastestRace.drivers.find(d => d.driver_number === overallFastestDriver) : null;
      const driverAcronym = raceDriver ? raceDriver.name_acronym : null;
      const driverInfo = driverAcronym ? seasonData.drivers.get(driverAcronym) : null;
      const driverName = driverInfo ? driverInfo.name_acronym : `#${overallFastestDriver}`;
      document.getElementById('stat-fastest').innerHTML = `<span class="kpi-lap-time">${formatLapTime(overallFastestLap)}</span><span class="kpi-lap-driver">${driverName}</span>`;
      document.getElementById('stat-fastest').title = `${driverInfo?.full_name || driverName} at ${overallFastestRace.circuit_short_name}`;
    } else {
      document.getElementById('stat-fastest').textContent = '—';
    }

    // Overtakes from last 3 completed races (these are small requests)
    const enrichPromise = (async () => {
      let totalOvertakes = 0;
      const recent = completedRaces.slice(-3);
      if (recent.length > 0) {
        for (const r of recent) {
          try {
            const ots = await getOvertakes({ session_key: r.session_key });
            totalOvertakes += ots.length;
          } catch { /* ignore */ }
        }
      }
      if (loadId !== dashboardLoadId) return;
      document.getElementById('stat-overtakes').textContent = totalOvertakes > 0 ? `${totalOvertakes}+` : '—';
    })();

    // Compute season standings once and share across WDC/WCC Bento cards + Race Center + Points Tracker
    const standings = computeStandingsFromSeason(seasonData);

    lastDashboardRenderCtx = { standings, lastCompiledRace, gps, seasonData, year };
    renderCommandFavorites(lastDashboardRenderCtx);
    renderCommandStandings(standings, year);

    if (!favoritesListenerWired) {
      favoritesListenerWired = true;
      window.addEventListener('pitcorner:favorites-changed', () => {
        if (!lastDashboardRenderCtx) return;
        renderCommandFavorites(lastDashboardRenderCtx);
        renderCommandStandings(lastDashboardRenderCtx.standings, lastDashboardRenderCtx.year);
        const fav = getFavorites();
        if (fav.driver && lastDashboardRenderCtx.standings.drivers.some(d => isFavoriteDriver(d.name_acronym))) {
          chartSelectedDrivers.add(fav.driver.toUpperCase());
        }
        if (fav.team) {
          const matchT = lastDashboardRenderCtx.standings.constructors.find(c => isFavoriteTeam(c.team_name));
          if (matchT) chartSelectedConstructors.add(matchT.team_name);
        }
        if (currentSeasonData) {
          const sel = document.getElementById('chart-drivers-count');
          drawChampionshipBattle(currentSeasonData, sel ? parseInt(sel.value, 10) : 5, false, lastDashboardRenderCtx.standings);
        }
      });
    }
    renderRaceCenter({
      latestRaceEl,
      gps,
      fullRaces,
      sprintRaces,
      lastCompiledRace,
      currentWeekend,
      seasonData,
      standings,
      year
    });

    // ── Championship Battle Points Tracker ──
    currentSeasonData = seasonData;
    const selectEl = document.getElementById('chart-drivers-count');
    const defaultCount = selectEl ? parseInt(selectEl.value, 10) : 5;
    drawChampionshipBattle(seasonData, defaultCount, forceResetChart, standings);

    if (selectEl && !changeListenerAdded) {
      selectEl.addEventListener('change', (e) => {
        if (currentSeasonData) {
          drawChampionshipBattle(currentSeasonData, parseInt(e.target.value, 10), true);
        }
      });
      changeListenerAdded = true;
    }

    // Don't block on enrichment
    enrichPromise.catch(e => console.warn('Dashboard enrichment error:', e));

  } catch (err) {
    if (loadId !== dashboardLoadId) return;
    console.error('Dashboard init failed:', err);
    for (const id of ['cmd-wdc-list', 'cmd-wcc-list', 'latest-race-info']) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = `<div class="cmd-empty-state"><i class="ic ic-incident" aria-hidden="true"></i><span>Couldn't load ${year} data. Check your connection and reload.</span></div>`;
    }
    document.getElementById('stat-races').textContent = '—';
    document.getElementById('stat-sprints').textContent = '—';
    document.getElementById('stat-overtakes').textContent = '—';
    document.getElementById('stat-fastest').textContent = '—';
  }
}

let currentSeasonData = null;
const CHART_PAD_LEFT = 44;
const CHART_PAD_RIGHT = 44;
let changeListenerAdded = false;
let chartActiveType = 'drivers'; // 'drivers' or 'constructors'
let chartSelectedDrivers = new Set();
let chartSelectedConstructors = new Set();
let lastLoadedSeasonYear = null;
let chartTogglesInitialized = false;
let chartLegendExpanded = false;
let leaderTimelineExpanded = false;
let chartUserEdited = false; // until the user picks lines, keep following the real top N


function resetChartSelections(standings, count) {
  chartSelectedDrivers.clear();
  chartSelectedConstructors.clear();

  const topDrivers = standings.drivers.slice(0, count);
  topDrivers.forEach(d => chartSelectedDrivers.add(d.name_acronym));

  const topConstructors = standings.constructors.slice(0, count);
  topConstructors.forEach(c => chartSelectedConstructors.add(c.team_name));

  // Ensure pinned favorite driver & constructor are automatically tracked on chart
  const fav = getFavorites();
  if (fav.driver) {
    const matchD = standings.drivers.find(d => isFavoriteDriver(d.name_acronym));
    if (matchD) chartSelectedDrivers.add(matchD.name_acronym);
  }
  if (fav.team) {
    const matchT = standings.constructors.find(c => isFavoriteTeam(c.team_name));
    if (matchT) chartSelectedConstructors.add(matchT.team_name);
  }
}

function drawChampionshipBattle(seasonData, presetCount, forceReset = false, precomputedStandings = null) {
  const standings = precomputedStandings || computeStandingsFromSeason(seasonData);

  const needsReset = lastLoadedSeasonYear !== seasonData.year || 
                     forceReset || 
                     !chartUserEdited ||
                     (chartSelectedDrivers.size === 0 && standings.drivers.length > 0) || 
                     (chartSelectedConstructors.size === 0 && standings.constructors.length > 0);

  if (needsReset) {
    lastLoadedSeasonYear = seasonData.year;
    chartUserEdited = false;
    resetChartSelections(standings, presetCount);
  }

  const chartCanvas = document.getElementById('dashboard-championship-chart');
  const legendEl = document.getElementById('dashboard-chart-legend');

  const allItems = chartActiveType === 'drivers' ? standings.drivers : standings.constructors;
  const selectedSet = chartActiveType === 'drivers' ? chartSelectedDrivers : chartSelectedConstructors;

  if (chartCanvas && legendEl) {
    if (allItems.length === 0) {
      chartCanvas.style.display = 'none';
      legendEl.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;">No points data available yet</div>';
      const timelineEl = document.getElementById('championship-leaders-timeline');
      if (timelineEl) timelineEl.style.display = 'none';
    } else {
      chartCanvas.style.display = 'block';

      // Gather completed meetings in chronological order
      const meetingsMap = new Map();
      for (const r of seasonData.races) {
        if (!r.results || r.results.length === 0) continue;
        if (!meetingsMap.has(r.meeting_key)) {
          meetingsMap.set(r.meeting_key, {
            meeting_key: r.meeting_key,
            circuit_short_name: r.circuit_short_name,
            date_end: r.date_end,
          });
        }
        const m = meetingsMap.get(r.meeting_key);
        if (new Date(r.date_end) > new Date(m.date_end)) {
          m.date_end = r.date_end;
        }
      }
      const sortedMeetings = Array.from(meetingsMap.values())
        .sort((a, b) => new Date(a.date_end) - new Date(b.date_end));

      // Filter to only active/selected items
      const activeItems = allItems.filter(item => {
        const id = chartActiveType === 'drivers' ? item.name_acronym : item.team_name;
        return selectedSet.has(id);
      });

      const datasets = withTeammateDashes(activeItems.map(item => {
        const label = chartActiveType === 'drivers' ? item.name_acronym : item.team_name;
        return {
          label: label,
          data: item.pointsHistory || [],
          shortLabel: label.slice(0, 3).toUpperCase(),
          color: getTeamColor(item.team_colour),
          alpha: 0.9,
        };
      }));

      // Store current datasets and meetings on canvas to avoid closure bugs across redraws
      chartCanvas._chartData = {
        datasets,
        sortedMeetings,
        activeItems
      };

      // Create/grab dynamic tooltip container inside parent element
      let tooltip = chartCanvas.parentElement.querySelector('.chart-tooltip');
      if (!tooltip) {
        tooltip = document.createElement('div');
        tooltip.className = 'chart-tooltip';
        chartCanvas.parentElement.appendChild(tooltip);
      }

      function drawChartWithHover(hoverIndex) {
        const data = chartCanvas._chartData;
        if (!data) return;
        requestAnimationFrame(() => {
          drawLineChart(chartCanvas, data.datasets, {
            xLabel: 'Race',
            yLabel: 'Points',
            lineWidth: 2.5,
            showDots: true,
            yMin: 0,
            padLeft: CHART_PAD_LEFT,
            padRight: CHART_PAD_RIGHT,
            endLabels: true,
            hoveredIndex: hoverIndex,
          });
        });
      }

      // Draw initial state (no hover)
      drawChartWithHover(undefined);

      // Attach event listeners for hover interaction (once per canvas lifetime)
      if (!chartCanvas._hoverInitialized) {
        chartCanvas._hoverInitialized = true;

        const handleHover = (e) => {
          const data = chartCanvas._chartData;
          if (!data) return;

          const rect = chartCanvas.getBoundingClientRect();
          const clientX = e.clientX ?? e.touches?.[0]?.clientX;
          const clientY = e.clientY ?? e.touches?.[0]?.clientY;
          
          const mouseX = clientX - rect.left;
          const mouseY = clientY - rect.top;

          const padLeft = CHART_PAD_LEFT;
          const padRight = CHART_PAD_RIGHT;
          const plotW = rect.width - padLeft - padRight;
          
          if (mouseX >= padLeft && mouseX <= rect.width - padRight) {
            const maxLen = data.sortedMeetings.length;
            if (maxLen === 0) return;
            const ratio = (mouseX - padLeft) / plotW;
            let idx = Math.round(ratio * (maxLen - 1));
            idx = Math.max(0, Math.min(maxLen - 1, idx));

            // Repaint chart with hover highlight
            drawChartWithHover(idx);

            // Populate and position the tooltip
            const meeting = data.sortedMeetings[idx];
            const roundNumber = idx + 1;

            // Gather values of active items at this index
            const hoverItems = data.datasets.map(ds => {
              const itemInfo = data.activeItems.find(ai => {
                const id = chartActiveType === 'drivers' ? ai.name_acronym : ai.team_name;
                return id === ds.label;
              });
              const displayName = chartActiveType === 'drivers'
                ? (itemInfo?.full_name || ds.label)
                : ds.label;

              return {
                label: ds.label,
                displayName: displayName,
                color: ds.color,
                points: ds.data[idx] || 0
              };
            }).sort((a, b) => b.points - a.points); // sort highest points first

            let html = `
              <div class="chart-tooltip-header">
                Round ${roundNumber}: ${meeting.circuit_short_name} GP
              </div>
            `;
            
            hoverItems.forEach(hi => {
              html += `
                <div class="chart-tooltip-row">
                  <span class="chart-tooltip-driver">
                    <span class="chart-tooltip-color-dot" style="background:${hi.color}"></span>
                    <span>${hi.displayName}</span>
                  </span>
                  <span class="chart-tooltip-value">${hi.points} pts</span>
                </div>
              `;
            });

            tooltip.innerHTML = html;
            tooltip.classList.add('show');

            // Position tooltip dynamically near the hover point
            const tooltipRect = tooltip.getBoundingClientRect();
            const leftOffset = mouseX + 15;
            const rightEdge = leftOffset + tooltipRect.width;

            if (rightEdge > rect.width) {
              tooltip.style.left = `${mouseX - tooltipRect.width - 15}px`;
            } else {
              tooltip.style.left = `${leftOffset}px`;
            }
            tooltip.style.top = `${Math.max(10, Math.min(rect.height - tooltipRect.height - 10, mouseY - tooltipRect.height / 2))}px`;
          } else {
            clearHover();
          }
        };

        const clearHover = () => {
          drawChartWithHover(undefined);
          tooltip.classList.remove('show');
        };

        chartCanvas.addEventListener('mousemove', handleHover);
        chartCanvas.addEventListener('mouseleave', clearHover);
        chartCanvas.addEventListener('touchstart', handleHover, { passive: true });
        chartCanvas.addEventListener('touchmove', handleHover, { passive: true });
        chartCanvas.addEventListener('touchend', clearHover);
      }

      // Wire up Drivers / Constructors Toggle button tabs (once per page load)
      const driversToggle = document.getElementById('chart-toggle-drivers');
      const constructorsToggle = document.getElementById('chart-toggle-constructors');

      if (driversToggle && constructorsToggle && !chartTogglesInitialized) {
        chartTogglesInitialized = true;

        driversToggle.addEventListener('click', () => {
          if (chartActiveType === 'drivers') return;
          chartActiveType = 'drivers';
          driversToggle.classList.add('active');
          constructorsToggle.classList.remove('active');

          const countSelect = document.getElementById('chart-drivers-count');
          const count = countSelect ? parseInt(countSelect.value, 10) : 5;
          drawChampionshipBattle(currentSeasonData, count, true);
        });

        constructorsToggle.addEventListener('click', () => {
          if (chartActiveType === 'constructors') return;
          chartActiveType = 'constructors';
          constructorsToggle.classList.add('active');
          driversToggle.classList.remove('active');

          const countSelect = document.getElementById('chart-drivers-count');
          const count = countSelect ? parseInt(countSelect.value, 10) : 5;
          drawChampionshipBattle(currentSeasonData, count, true);
        });
      }

      // Ensure active classes are in sync on toggle buttons
      if (driversToggle && constructorsToggle) {
        if (chartActiveType === 'drivers') {
          driversToggle.classList.add('active');
          constructorsToggle.classList.remove('active');
        } else {
          constructorsToggle.classList.add('active');
          driversToggle.classList.remove('active');
        }
      }

      // Render legend as interactive chips
      legendEl.innerHTML = allItems.map(item => {
        const id = chartActiveType === 'drivers' ? item.name_acronym : item.team_name;
        const color = getTeamColor(item.team_colour);
        const isActive = selectedSet.has(id);
        const activeClass = isActive ? 'active' : '';

        return `
          <button class="chart-legend-chip ${activeClass}" data-id="${id}">
            <span class="color-dot" style="background:${isActive ? color : 'transparent'}; border-color:${color}"></span>
            <span>${id}</span>
          </button>
        `;
      }).join('');

      // Wire up clicks on chips to toggle lines on/off
      legendEl.querySelectorAll('.chart-legend-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          const id = chip.dataset.id;
          chartUserEdited = true;
          if (selectedSet.has(id)) {
            // Keep at least one selected
            if (selectedSet.size > 1) {
              selectedSet.delete(id);
            } else {
              return;
            }
          } else {
            selectedSet.add(id);
          }

          const countSelect = document.getElementById('chart-drivers-count');
          const count = countSelect ? parseInt(countSelect.value, 10) : 5;
          if (currentSeasonData) {
            drawChampionshipBattle(currentSeasonData, count, false);
          }
        });
      });

      // Wire legend expand/collapse toggle
      const legendToggle = document.getElementById('fb-legend-toggle');
      const legendToggleText = document.getElementById('fb-legend-toggle-text');
      const legendToggleIcon = document.getElementById('fb-legend-toggle-icon');

      if (legendToggle && legendEl) {
        // Sync visual states on load/redraw
        if (chartLegendExpanded) {
          legendEl.style.display = 'flex';
          if (legendToggleText) legendToggleText.textContent = 'Hide';
          if (legendToggleIcon) {
            legendToggleIcon.style.transform = 'rotate(-180deg)';
            legendToggleIcon.style.color = 'var(--f1-red)';
          }
        } else {
          legendEl.style.display = 'none';
          if (legendToggleText) legendToggleText.textContent = 'Show';
          if (legendToggleIcon) {
            legendToggleIcon.style.transform = 'rotate(0deg)';
            legendToggleIcon.style.color = 'var(--text-muted)';
          }
        }

        // Click handler (wire once)
        if (!legendToggle._listenerAdded) {
          legendToggle._listenerAdded = true;
          legendToggle.addEventListener('click', () => {
            chartLegendExpanded = !chartLegendExpanded;
            
            // Re-draw chart with new toggle state
            const countSelect = document.getElementById('chart-drivers-count');
            const count = countSelect ? parseInt(countSelect.value, 10) : 5;
            if (currentSeasonData) {
              drawChampionshipBattle(currentSeasonData, count, false);
            }
          });

          // Hover effects on toggle button
          legendToggle.addEventListener('mouseenter', () => {
            legendToggle.style.color = 'var(--text-primary)';
          });
          legendToggle.addEventListener('mouseleave', () => {
            legendToggle.style.color = 'var(--text-secondary)';
          });
        }
      }


      // Render Championship Leaders Timeline (Drivers or Constructors)
      const timelineEl = document.getElementById('championship-leaders-timeline');
      if (timelineEl) {
        const leadersByRound = [];
        for (let mIdx = 0; mIdx < sortedMeetings.length; mIdx++) {
          if (chartActiveType === 'drivers') {
            const roundDriverPoints = standings.drivers.map(d => ({
              driver_number: d.driver_number,
              name_acronym: d.name_acronym,
              full_name: d.full_name,
              team_name: d.team_name,
              team_colour: d.team_colour,
              points: d.pointsHistory[mIdx] || 0
            })).sort((a, b) => b.points - a.points);

            if (roundDriverPoints.length > 0 && roundDriverPoints[0].points > 0) {
              const leader = roundDriverPoints[0];
              leadersByRound.push({
                round: mIdx + 1,
                id: leader.driver_number,
                name: leader.name_acronym,
                fullName: leader.full_name,
                teamName: leader.team_name,
                teamColour: leader.team_colour
              });
            }
          } else {
            const roundConstructorPoints = standings.constructors.map(c => ({
              team_name: c.team_name,
              team_colour: c.team_colour,
              points: c.pointsHistory[mIdx] || 0
            })).sort((a, b) => b.points - a.points);

            if (roundConstructorPoints.length > 0 && roundConstructorPoints[0].points > 0) {
              const leader = roundConstructorPoints[0];
              leadersByRound.push({
                round: mIdx + 1,
                id: leader.team_name,
                name: leader.team_name,
                fullName: leader.team_name,
                teamName: leader.team_name,
                teamColour: leader.team_colour
              });
            }
          }
        }

        // Group contiguous rounds
        const groups = [];
        if (leadersByRound.length > 0) {
          let currentGroup = {
            startRound: leadersByRound[0].round,
            endRound: leadersByRound[0].round,
            item: leadersByRound[0]
          };

          for (let i = 1; i < leadersByRound.length; i++) {
            const current = leadersByRound[i];
            if (current.id === currentGroup.item.id) {
              currentGroup.endRound = current.round;
            } else {
              groups.push(currentGroup);
              currentGroup = {
                startRound: current.round,
                endRound: current.round,
                item: current
              };
            }
          }
          groups.push(currentGroup);
        }

        if (groups.length > 0) {
          timelineEl.style.display = 'block';
          
          const titleText = chartActiveType === 'drivers' 
            ? 'Who led the championship' 
            : 'Who led the championship';

          timelineEl.innerHTML = `
            <button id="fb-timeline-toggle" style="background:none;border:none;width:100%;text-align:left;padding:0;font-family:'Archivo',sans-serif;font-size:0.8rem;font-weight:700;color:var(--text-secondary);margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;outline:none;transition:color var(--transition-fast);">
              <span style="display:flex;align-items:center;gap:6px;">
                <i class="ic ic-history" aria-hidden="true"></i> ${titleText}
              </span>
              <span style="display:flex;align-items:center;gap:6px;font-size:0.74rem;color:var(--text-muted);text-transform:none;">
                <span id="fb-timeline-toggle-text">Show</span>
                <i id="fb-timeline-toggle-icon" class="ic ic-chevdown" style="transition:transform var(--transition-base);" aria-hidden="true"></i>
              </span>
            </button>
            <div id="fb-timeline-content" style="display:none;gap:10px;overflow-x:auto;padding-bottom:10px;scrollbar-width:thin;" class="custom-scrollbar">
              ${groups.map(g => {
                const roundsText = g.startRound === g.endRound ? `Round ${g.startRound}` : `Rounds ${g.startRound}–${g.endRound}`;
                const tColor = getTeamColor(g.item.teamColour);
                const subtitleText = chartActiveType === 'drivers' ? g.item.teamName : 'Constructor';
                
                return `
                  <div style="background:var(--bg-tertiary);border:1px solid var(--border-subtle);border-left:4px solid ${tColor};border-radius:var(--radius-sm);padding:8px 12px;flex:0 0 auto;min-width:150px;display:flex;flex-direction:column;gap:2px;">
                    <div style="font-size:0.74rem;color:var(--text-muted);font-weight:600;">${roundsText}</div>
                    <div style="font-family:'Archivo',sans-serif;font-weight:800;font-size:0.9rem;color:var(--text-primary);">
                      ${g.item.fullName || g.item.name}
                    </div>
                    <div style="font-size:0.74rem;color:var(--text-secondary);">${subtitleText}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `;

          // Wire collapse/expand toggle
          const toggleBtn = document.getElementById('fb-timeline-toggle');
          const toggleText = document.getElementById('fb-timeline-toggle-text');
          const toggleIcon = document.getElementById('fb-timeline-toggle-icon');
          const contentDiv = document.getElementById('fb-timeline-content');

          if (toggleBtn && contentDiv) {
            const applyTimelineState = () => {
              toggleBtn.setAttribute('aria-expanded', String(leaderTimelineExpanded));
              if (leaderTimelineExpanded) {
                contentDiv.style.display = 'flex';
                toggleText.textContent = 'Hide';
                toggleIcon.style.transform = 'rotate(-180deg)';
                toggleIcon.style.color = 'var(--f1-red)';
              } else {
                contentDiv.style.display = 'none';
                toggleText.textContent = 'Show';
                toggleIcon.style.transform = 'rotate(0deg)';
                toggleIcon.style.color = 'var(--text-muted)';
              }
            };
            applyTimelineState();
            toggleBtn.addEventListener('click', () => {
              leaderTimelineExpanded = !leaderTimelineExpanded;
              applyTimelineState();
            });

            // Hover effects on the toggle button
            toggleBtn.addEventListener('mouseenter', () => {
              toggleBtn.style.color = 'var(--text-primary)';
            });
            toggleBtn.addEventListener('mouseleave', () => {
              toggleBtn.style.color = 'var(--text-secondary)';
            });
          }
        } else {
          timelineEl.style.display = 'none';
        }
      }
    }
  }
}
