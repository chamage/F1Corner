// =============================================
// PITCORNER — Season Command Center Dashboard
// Uses compiled season data (shared)
// =============================================

import { getMeetings, getOvertakes } from './api.js';
import { getSeasonData, computeStandingsFromSeason } from './season-data.js';
import { cleanExternalData, isPast, isThisWeek, formatDateRange, formatLapTime, getTeamColor, $, textOn } from './utils.js';
import { logoOf, photoAt } from './driver-photos.js';
import { renderPointsRace } from './points-race.js';
import { showWeekendTimes } from './weekend-times.js';
import { showDriverProfile } from './driver-profile.js';
import { showTeamProfile } from './team-profile.js';
import { setStandingsView } from './standings.js';
import { selectCalendarMeeting } from './calendar.js';
import { showButton } from './spoiler-switch.js';
import { isHidden, isUnseen } from './spoilers.js';
import { getFavorites, isFavoriteDriver, isFavoriteTeam, openFavoritesModal } from './favorites.js';
import { goTo } from './router.js';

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
  // Before the first race nobody is in the table, which says nothing about who is racing
  const isEmpty = !standings.drivers?.length;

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
            <div class="cmd-fav-name">${cleanExternalData(fav.driver)} <span class="cmd-fav-team-sub">${isEmpty ? `no results yet in ${year}` : `not on the ${year} grid`}</span></div>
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
            <div class="cmd-fav-name">${cleanExternalData(fav.team)} <span class="cmd-fav-team-sub">${isEmpty ? `no results yet in ${year}` : `not racing in ${year}`}</span></div>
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
    goTo('standings');
  });

  gotoConstructors?.addEventListener('click', () => {
    setStandingsView('constructors');
    goTo('standings');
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

  // The first result the visitor chose not to see yet
  const unseen = [...fullRaces, ...sprintRaces].filter(s => isUnseen(s.date_end) && gps.some(m => m.meeting_key === s.meeting_key))
    .sort((a, b) => new Date(a.date_end) - new Date(b.date_end));

  // Part A: Latest Completed GP + Podium
  let lastMeeting = null;
  if (unseen.length) {
    const meeting = gps.find(m => m.meeting_key === unseen[0].meeting_key), isSprint = unseen[0].session_name === 'Sprint', more = unseen.length - 1;
    html += `
      <div class="cmd-race-subcard latest">
        <div class="cmd-subcard-top">
          <div class="cmd-subcard-meta">
            <span class="cmd-status-tag completed">Round ${gps.indexOf(meeting) + 1} ${isSprint ? 'sprint ' : ''}result</span>
            <div class="cmd-gp-title-row">
              ${meeting.country_flag ? `<img class="cmd-gp-flag" src="${meeting.country_flag}" alt="">` : ''}
              <span class="cmd-gp-name">${meeting.meeting_name.replace(' Grand Prix', ' GP')}</span>
            </div>
          </div>
          ${showButton(unseen[0], 'Show result', 'cmd-inline-cta primary')}
        </div>
        <p class="hidden-note"><i class="ic ic-eyeoff" aria-hidden="true"></i><span>Hidden until you want to see it.${more ? ` ${more} later result${more === 1 ? ' stays' : 's stay'} hidden.` : ''} The standings stop just before it.</span></p>
      </div>
    `;
  } else if (lastCompiledRace && lastCompiledRace.results && lastCompiledRace.results.length > 0) {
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
  } else if (unseen.length) {
    // The champions are part of what is hidden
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

const drawPointsRace = () => renderPointsRace(document.getElementById('points-race'), lastDashboardRenderCtx.standings, lastDashboardRenderCtx.gps);

export async function initDashboard(year) {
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

  heroBadge.textContent = `F1 ${year} season`;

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
    const completedRaces = fullRaces.filter(s => isPast(s.date_end) && !isHidden(s.date_end));
    const sprintRaces = allRaceSessions.filter(s => s.session_name === 'Sprint');
    const completedSprints = sprintRaces.filter(s => isPast(s.date_end) && !isHidden(s.date_end));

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
        drawPointsRace();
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

    drawPointsRace();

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
