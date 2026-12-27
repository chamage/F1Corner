// =============================================
// PITCORNER — Head-to-Head Comparison
// Uses compiled season data (shared)
// =============================================

import { getOvertakes, getHistoricalDetail, getHistoricalPits, getPits } from './api.js';
import { getSeasonData, computeStandingsFromSeason } from './season-data.js';
import { getTeamColor, isPast, getPointsForPosition, $, $$ } from './utils.js';
import { photoAt } from './driver-photos.js';
import { getFavorites, isFavoriteDriver, isFavoriteTeam } from './favorites.js';

let h2hDrivers = [];
let h2hYear = null;
let h2hCompletedRaces = []; // compiled race data with results
let h2hSeasonData = null;

let selectedDriver1 = null;
let selectedDriver2 = null;
let h2hFavListenerWired = false;
let h2hLoadId = 0;
let comparisonId = 0;
let userPicked = false; // false = still showing the automatic pairing

const BLANK_HEADSHOT = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'%3E%3Crect fill='%231a1a25' width='80' height='80'/%3E%3C/svg%3E";

// Global listener to close custom selects when clicking elsewhere
document.addEventListener('click', () => {
  $$('.custom-select-container').forEach(c => c.classList.remove('open'));
});

export async function initH2H(year) {
  const loadId = ++h2hLoadId;
  // Background sync re-runs this for the same season: keep the drivers the user picked
  const isRefresh = h2hYear === year;
  if (!isRefresh) userPicked = false;
  const keep1 = isRefresh && userPicked ? selectedDriver1 : null;
  const keep2 = isRefresh && userPicked ? selectedDriver2 : null;

  const container = $('#h2h-content');
  if (isRefresh && container.querySelector('.custom-select-container.open')) return; // mid-selection

  try {
    // Use shared compiled season data (already fetched by standings)
    const seasonData = await getSeasonData(year);
    if (loadId !== h2hLoadId) return;
    h2hYear = year;
    selectedDriver1 = null;
    selectedDriver2 = null;
    h2hSeasonData = seasonData;

    // Get completed race results from compiled data
    h2hCompletedRaces = (seasonData.races || []).filter(r =>
      r.session_name === 'Race' && r.results.length > 0
    );

    if (h2hCompletedRaces.length === 0) {
      container.innerHTML = `
        <div class="no-data">
          <div class="no-data-icon"><i class="ic ic-flag" style="font-size:2em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div>
          <div class="no-data-text">No completed races yet for ${year}</div>
        </div>
      `;
      return;
    }

    // Get drivers from compiled standings data (fully aggregated)
    const standings = computeStandingsFromSeason(seasonData);
    h2hDrivers = standings.drivers;

    if (h2hDrivers.length < 2) {
      container.innerHTML = '<div class="no-data"><div class="no-data-text">Not enough results to compare drivers yet</div></div>';
      return;
    }

    // Rebuild the entire H2H content with custom glassmorphic select triggers
    const defaultImg = BLANK_HEADSHOT;
    container.innerHTML = `
      <div class="h2h-selectors h2h-selectors-cockpit">
        <div class="h2h-driver-select" id="h2h-card-1">
          <img class="h2h-headshot" id="h2h-headshot1" src="${defaultImg}" alt="Driver 1" data-img-error="blank">
          
          <div class="custom-select-container" id="h2h-select-container-1">
            <button class="custom-select-trigger" id="h2h-trigger-1" type="button">
              <span class="custom-select-team-line" id="h2h-trigger-line-1"></span>
              <span class="custom-select-text" id="h2h-trigger-text-1">Select Driver 1</span>
              <span class="custom-select-arrow">▼</span>
            </button>
            <div class="custom-select-options" id="h2h-options-1"></div>
          </div>
        </div>
        
        <div class="h2h-vs-wrap">
          <div class="h2h-vs">VS</div>
          <button type="button" class="h2h-swap-btn" id="h2h-swap-btn" title="Swap drivers" aria-label="Swap drivers">
            <i class="ic ic-swap" aria-hidden="true"></i>
          </button>
        </div>
        
        <div class="h2h-driver-select" id="h2h-card-2">
          <img class="h2h-headshot" id="h2h-headshot2" src="${defaultImg}" alt="Driver 2" data-img-error="blank">
          
          <div class="custom-select-container" id="h2h-select-container-2">
            <button class="custom-select-trigger" id="h2h-trigger-2" type="button">
              <span class="custom-select-team-line" id="h2h-trigger-line-2"></span>
              <span class="custom-select-text" id="h2h-trigger-text-2">Select Driver 2</span>
              <span class="custom-select-arrow">▼</span>
            </button>
            <div class="custom-select-options" id="h2h-options-2"></div>
          </div>
        </div>
      </div>
      
      <div style="text-align:center;margin-bottom:8px;font-size:0.74rem;color:var(--text-muted);font-weight:600;">Teammates</div>
      <div class="teammates-grid" id="teammates-grid"></div>
      
      <div class="h2h-comparison" id="h2h-comparison">
        <div class="skeleton skeleton-row"></div>
        <div class="skeleton skeleton-row"></div>
        <div class="skeleton skeleton-row"></div>
      </div>
    `;

    // Initialize custom select event handlers and group lists
    setupCustomDropdown('#h2h-select-container-1', '#h2h-trigger-1', '#h2h-trigger-text-1', '#h2h-trigger-line-1', '#h2h-options-1', true);
    setupCustomDropdown('#h2h-select-container-2', '#h2h-trigger-2', '#h2h-trigger-text-2', '#h2h-trigger-line-2', '#h2h-options-2', false);

    const pairs = renderTeammatePicks();

    // Smart initial selection: prioritize Pinned Favorite Driver (vs teammate/rival) or Favorite Team
    const applySmartInitialSelection = () => {
      if (h2hDrivers.length < 2) return;
      const fav = getFavorites();
      const favDrv = fav.driver ? h2hDrivers.find(d => isFavoriteDriver(d.name_acronym)) : null;

      if (favDrv) {
        // Find primary teammate pair if available
        const matePair = pairs.find(([a, b]) => a === favDrv.name_acronym || b === favDrv.name_acronym);
        let opponent = matePair ? (matePair[0] === favDrv.name_acronym ? matePair[1] : matePair[0]) : null;
        if (!opponent) {
          const sameTeam = h2hDrivers.find(d => d.name_acronym !== favDrv.name_acronym && d.team_name === favDrv.team_name);
          opponent = sameTeam ? sameTeam.name_acronym : (h2hDrivers.find(d => d.name_acronym !== favDrv.name_acronym)?.name_acronym);
        }
        selectDriver(favDrv.name_acronym, true);
        if (opponent) selectDriver(opponent, false);
        return;
      }

      if (fav.team) {
        const teamDrivers = h2hDrivers.filter(d => isFavoriteTeam(d.team_name));
        if (teamDrivers.length >= 2) {
          selectDriver(teamDrivers[0].name_acronym, true);
          selectDriver(teamDrivers[1].name_acronym, false);
          return;
        }
      }

      selectDriver(h2hDrivers[0].name_acronym, true);
      selectDriver(h2hDrivers[1].name_acronym, false);
    };

    const stillThere = acr => acr && h2hDrivers.some(d => d.name_acronym === acr);
    if (stillThere(keep1) && stillThere(keep2)) {
      selectDriver(keep1, true);
      selectDriver(keep2, false);
    } else {
      applySmartInitialSelection();
    }

    if (!h2hFavListenerWired) {
      h2hFavListenerWired = true;
      window.addEventListener('pitcorner:favorites-changed', () => {
        if (!h2hDrivers || h2hDrivers.length < 2) return;
        if ($('#h2h-select-container-1')) {
          setupCustomDropdown('#h2h-select-container-1', '#h2h-trigger-1', '#h2h-trigger-text-1', '#h2h-trigger-line-1', '#h2h-options-1', true);
          setupCustomDropdown('#h2h-select-container-2', '#h2h-trigger-2', '#h2h-trigger-text-2', '#h2h-trigger-line-2', '#h2h-options-2', false);
          renderTeammatePicks();
        }
      });
    }

    // Wire Driver Swap button
    const swapBtn = document.getElementById('h2h-swap-btn');
    if (swapBtn) {
      swapBtn.onclick = () => {
        if (!selectedDriver1 || !selectedDriver2 || selectedDriver1 === selectedDriver2) return;
        userPicked = true;
        const temp = selectedDriver1;
        selectDriver(selectedDriver2, true);
        selectDriver(temp, false);
      };
    }

  } catch (err) {
    console.error('H2H init failed:', err);
    container.innerHTML = '<div class="no-data"><div class="no-data-text">The comparison could not be loaded. Reload the page to try again.</div></div>';
  }
}

function setupCustomDropdown(containerSel, triggerSel, textSel, lineSel, optionsSel, isFirstDriver) {
  const container = $(containerSel);
  const trigger = $(triggerSel);
  const optionsEl = $(optionsSel);

  // Assigned (not added): this runs again when favorites change, and a second listener
  // would close the menu in the same click that opened it
  trigger.onclick = (e) => {
    e.stopPropagation();
    // Close other custom select containers first
    $$('.custom-select-container').forEach(c => {
      if (c !== container) c.classList.remove('open');
    });
    container.classList.toggle('open');
  };

  // Group drivers by team
  const teams = new Map();
  for (const d of h2hDrivers) {
    const team = d.team_name || 'Unknown';
    if (!teams.has(team)) teams.set(team, []);
    teams.get(team).push(d);
  }

  optionsEl.innerHTML = '';
  for (const [team, teamDrivers] of teams) {
    const groupTitle = document.createElement('div');
    groupTitle.className = 'custom-option-group-title';
    const tColor = getTeamColor(teamDrivers[0].team_colour);
    groupTitle.innerHTML = `
      <span class="custom-option-group-color-dot" style="background:${tColor}"></span>
      ${team}
    `;
    optionsEl.appendChild(groupTitle);

    for (const d of teamDrivers) {
      const opt = document.createElement('div');
      opt.className = 'custom-option';
      opt.dataset.value = d.name_acronym;
      const favStar = isFavoriteDriver(d.name_acronym) ? ' <i class="ic ic-starred" style="color:#ffd700;font-size:0.74rem;margin-left:4px;" aria-hidden="true"></i>' : '';
      opt.innerHTML = `${d.name_acronym} — ${d.full_name}${favStar}`;
      
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        container.classList.remove('open');
        userPicked = true;
        selectDriver(d.name_acronym, isFirstDriver);
      });
      
      optionsEl.appendChild(opt);
    }
  }
}

function selectDriver(driverAcronym, isFirstDriver) {
  const d = h2hDrivers.find(drv => drv.name_acronym === driverAcronym);
  if (!d) return;

  if (isFirstDriver) {
    selectedDriver1 = driverAcronym;
    $('#h2h-trigger-text-1').innerHTML = `${d.name_acronym}<span class="h2h-full-name"> — ${d.full_name}</span>`;
    $('#h2h-trigger-line-1').style.background = getTeamColor(d.team_colour);
    
    // Update selected class in options
    $$('#h2h-options-1 .custom-option').forEach(opt => {
      opt.classList.toggle('selected', opt.dataset.value === driverAcronym);
    });
  } else {
    selectedDriver2 = driverAcronym;
    $('#h2h-trigger-text-2').innerHTML = `${d.name_acronym}<span class="h2h-full-name"> — ${d.full_name}</span>`;
    $('#h2h-trigger-line-2').style.background = getTeamColor(d.team_colour);
    
    // Update selected class in options
    $$('#h2h-options-2 .custom-option').forEach(opt => {
      opt.classList.toggle('selected', opt.dataset.value === driverAcronym);
    });
  }

  updateHeadshots();
  runComparison();
}

function updateHeadshots() {
  const d1 = h2hDrivers.find(d => d.name_acronym === selectedDriver1);
  const d2 = h2hDrivers.find(d => d.name_acronym === selectedDriver2);

  const img1 = $('#h2h-headshot1');
  const img2 = $('#h2h-headshot2');

  const defaultImg = BLANK_HEADSHOT;

  if (d1) {
    img1.src = photoAt(d1.headshot_url, 80);
    img1.style.borderColor = getTeamColor(d1.team_colour);
  } else {
    img1.src = defaultImg;
    img1.style.borderColor = 'var(--border-subtle)';
  }

  if (d2) {
    img2.src = photoAt(d2.headshot_url, 80);
    img2.style.borderColor = getTeamColor(d2.team_colour);
  } else {
    img2.src = defaultImg;
    img2.style.borderColor = 'var(--border-subtle)';
  }
}

function renderTeammatePicks() {
  const container = $('#teammates-grid');
  if (!container) return;

  // Build actual shared-race teammate pairs (supports 3+ driver teams & mid-season swaps)
  const pairCounts = new Map();
  const knownAcronyms = new Set(h2hDrivers.map(d => d.name_acronym));
  const gpRaces = h2hCompletedRaces.filter(r => r.session_name !== 'Sprint');

  for (const race of gpRaces) {
    if (!race.drivers || !race.results) continue;
    const resultNums = new Set(race.results.map(r => r.driver_number));
    const byTeam = new Map();
    for (const d of race.drivers) {
      if (!d.team_name || d.team_name === 'Unknown' || !d.name_acronym) continue;
      if (!resultNums.has(d.driver_number) || !knownAcronyms.has(d.name_acronym)) continue;
      if (!byTeam.has(d.team_name)) byTeam.set(d.team_name, []);
      byTeam.get(d.team_name).push(d.name_acronym);
    }
    for (const [, members] of byTeam) {
      const uniq = Array.from(new Set(members));
      for (let i = 0; i < uniq.length; i++) {
        for (let j = i + 1; j < uniq.length; j++) {
          const [a, b] = [uniq[i], uniq[j]];
          // Order pair by standings order in h2hDrivers
          const idxA = h2hDrivers.findIndex(d => d.name_acronym === a);
          const idxB = h2hDrivers.findIndex(d => d.name_acronym === b);
          const first = (idxA !== -1 && idxB !== -1 && idxB < idxA) ? b : a;
          const second = first === a ? b : a;
          const key = `${first}|${second}`;
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }
    }
  }

  let pairs = Array.from(pairCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => key.split('|'));

  // Fallback before any GP is completed
  if (pairs.length === 0) {
    const teams = new Map();
    for (const d of h2hDrivers) {
      const team = d.team_name || 'Unknown';
      if (team === 'Unknown') continue;
      if (!teams.has(team)) teams.set(team, []);
      teams.get(team).push(d.name_acronym);
    }
    for (const [, members] of teams) {
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          pairs.push([members[i], members[j]]);
        }
      }
    }
  }

  container.innerHTML = '';
  for (const [acr1, acr2] of pairs) {
    const dObj1 = h2hDrivers.find(d => d.name_acronym === acr1);
    const isFavPair = isFavoriteDriver(acr1) || isFavoriteDriver(acr2) || (dObj1 && isFavoriteTeam(dObj1.team_name));
    const btn = document.createElement('button');
    btn.className = `teammate-btn ${isFavPair ? 'fav-teammate-btn' : ''}`;
    btn.innerHTML = `${isFavPair ? '<i class="ic ic-starred" style="color:#ffd700;font-size:0.74rem;margin-right:4px;" aria-hidden="true"></i>' : ''}${acr1} vs ${acr2}`;
    btn.addEventListener('click', () => {
      userPicked = true;
      selectDriver(acr1, true);
      selectDriver(acr2, false);
      container.querySelectorAll('.teammate-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
    container.appendChild(btn);
  }
  return pairs;
}

/**
 * Calculate a distinguished, high-contrast teammate shade when comparing two drivers
 * from the same constructor so the duel bars and cards show a clear visual split.
 */
function getTeammateVariantColor(baseHex) {
  let hex = (baseHex || '#e10600').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(x => x + x).join('');
  let r = parseInt(hex.substring(0, 2), 16) || 0;
  let g = parseInt(hex.substring(2, 4), 16) || 0;
  let b = parseInt(hex.substring(4, 6), 16) || 0;

  const brightness = (r * 299 + g * 587 + b * 114) / 1000;

  if (brightness > 135) {
    // If team color is light/pastel (Williams light blue, RB white), darken Driver 2
    r = Math.max(25, Math.round(r * 0.52));
    g = Math.max(25, Math.round(g * 0.52));
    b = Math.max(25, Math.round(b * 0.52));
  } else {
    // If team color is medium/dark (Ferrari red, Red Bull navy, Aston green), lighten/tint Driver 2
    r = Math.min(255, Math.round(r + (255 - r) * 0.55));
    g = Math.min(255, Math.round(g + (255 - g) * 0.55));
    b = Math.min(255, Math.round(b + (255 - b) * 0.55));
  }

  const toHex = n => n.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const isH2HOpen = () => Boolean($('#h2h')?.classList.contains('active-tab'));
let needsRecentStats = false;

/** Called when the tab opens: load the overtake and pit stop figures skipped while it was hidden. */
export function completeComparison() {
  if (needsRecentStats && isH2HOpen()) runComparison();
}

async function runComparison() {
  const runId = ++comparisonId;
  const dn1 = selectedDriver1;
  const dn2 = selectedDriver2;
  const container = $('#h2h-comparison');

  if (!dn1 || !dn2 || dn1 === dn2) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Select two different drivers to compare</div></div>';
    return;
  }

  container.innerHTML = Array(6).fill('<div class="skeleton skeleton-row"></div>').join('');

  const d1 = h2hDrivers.find(d => d.name_acronym === dn1);
  const d2 = h2hDrivers.find(d => d.name_acronym === dn2);
  const c1 = getTeamColor(d1?.team_colour);
  let c2 = getTeamColor(d2?.team_colour);

  // If comparing teammates with identical team colors, calculate a distinguished shade for Driver 2
  const isTeammateSameColor = c1.toLowerCase() === c2.toLowerCase();
  if (isTeammateSameColor) {
    c2 = getTeammateVariantColor(c1);
    const triggerLine2 = $('#h2h-trigger-line-2');
    if (triggerLine2) triggerLine2.style.background = c2;
    const img2 = $('#h2h-headshot2');
    if (img2) img2.style.borderColor = c2;
  }

  try {
    // Use compiled race results (zero API calls for this part)
    let raceH2H_1 = 0, raceH2H_2 = 0;

    for (const race of h2hCompletedRaces) {
      if (race.session_name === 'Sprint') continue;
      const rd1 = race.drivers ? race.drivers.find(d => d.name_acronym === dn1) : null;
      const rd2 = race.drivers ? race.drivers.find(d => d.name_acronym === dn2) : null;
      
      const num1 = rd1 ? rd1.driver_number : null;
      const num2 = rd2 ? rd2.driver_number : null;

      const pos1 = num1 ? race.results.find(o => o.driver_number === num1) : null;
      const pos2 = num2 ? race.results.find(o => o.driver_number === num2) : null;

      if (pos1 && pos2 && !(pos1.status === 'DNS' && pos2.status === 'DNS')) {
        if (pos1.position < pos2.position) raceH2H_1++;
        else if (pos2.position < pos1.position) raceH2H_2++;
      }
    }

    const totalPts1 = d1 ? d1.points : 0;
    const totalPts2 = d2 ? d2.points : 0;
    const wins1 = d1 ? d1.wins : 0;
    const wins2 = d2 ? d2.wins : 0;
    const podiums1 = d1 ? d1.podiums : 0;
    const podiums2 = d2 ? d2.podiums : 0;
    const finishes1 = d1 ? d1.raceResults : [];
    const finishes2 = d2 ? d2.raceResults : [];
    const bestFinish1 = finishes1.length > 0 ? Math.min(...finishes1) : 99;
    const bestFinish2 = finishes2.length > 0 ? Math.min(...finishes2) : 99;

    const avgFinish1 = finishes1.length > 0 ? (finishes1.reduce((a, b) => a + b, 0) / finishes1.length).toFixed(1) : '—';
    const avgFinish2 = finishes2.length > 0 ? (finishes2.reduce((a, b) => a + b, 0) / finishes2.length).toFixed(1) : '—';

    // Overtake & pit stats from recent races (small API calls, cached)
    let overtakesMade1 = 0, overtakesMade2 = 0;
    let pitTotal1 = 0, pitCount1 = 0, pitTotal2 = 0, pitCount2 = 0;

    const recentRaces = h2hCompletedRaces.filter(r => r.session_name !== 'Sprint').slice(-5);
    // While the season is still syncing, "recent" changes every few seconds. Skip these lookups
    // so they don't eat the 30-requests-a-minute API allowance the results need.
    const isSyncing = Boolean(h2hSeasonData?.is_fetching_background);
    const skipRecent = isSyncing || !isH2HOpen();
    needsRecentStats = skipRecent && !isSyncing;
    const recentDataPromises = recentRaces.map(async (race) => {
      if (skipRecent) return { race, overtakes: [], pits: [] };
      try {
        const [overtakes, pits] = await Promise.all([
          getOvertakes({ session_key: race.session_key }).catch(() => []),
          (getHistoricalDetail(race.session_key) ? getHistoricalPits(race.session_key) : getPits({ session_key: race.session_key })).catch(() => []),
        ]);
        return { race, overtakes, pits };
      } catch {
        return { race, overtakes: [], pits: [] };
      }
    });

    const recentResults = await Promise.all(recentDataPromises);
    if (runId !== comparisonId) return; // another pair was picked meanwhile

    const hasPassData = recentResults.some(r => r.overtakes.length); // nobody counted them before 2023
    const LONG_STOP = 60; // seconds; longer is a red flag or a repair
    for (const { race, overtakes, pits } of recentResults) {
      const rd1 = race.drivers ? race.drivers.find(d => d.name_acronym === dn1) : null;
      const rd2 = race.drivers ? race.drivers.find(d => d.name_acronym === dn2) : null;
      const num1 = rd1 ? rd1.driver_number : null;
      const num2 = rd2 ? rd2.driver_number : null;

      if (num1) {
        overtakesMade1 += overtakes.filter(o => o.overtaking_driver_number === num1).length;
        for (const p of pits.filter(p => p.driver_number === num1)) {
          const lane = p.lane_duration ?? p.pit_duration;
          if (lane && lane < LONG_STOP) { pitTotal1 += Number(lane); pitCount1++; }
        }
      }
      if (num2) {
        overtakesMade2 += overtakes.filter(o => o.overtaking_driver_number === num2).length;
        for (const p of pits.filter(p => p.driver_number === num2)) {
          const lane = p.lane_duration ?? p.pit_duration;
          if (lane && lane < LONG_STOP) { pitTotal2 += Number(lane); pitCount2++; }
        }
      }
    }

    const avgPit1 = pitCount1 > 0 ? (pitTotal1 / pitCount1).toFixed(1) + 's' : '—';
    const avgPit2 = pitCount2 > 0 ? (pitTotal2 / pitCount2).toFixed(1) + 's' : '—';

    const stats = [
      { label: 'Finished ahead', v1: raceH2H_1, v2: raceH2H_2 },
      { label: 'Points', v1: totalPts1, v2: totalPts2 },
      { label: 'Wins', v1: wins1, v2: wins2 },
      { label: 'Podiums', v1: podiums1, v2: podiums2 },
      { label: 'Average finish', v1: avgFinish1, v2: avgFinish2, lowerBetter: true },
      { label: 'Best finish', v1: bestFinish1 < 99 ? `P${bestFinish1}` : '—', v2: bestFinish2 < 99 ? `P${bestFinish2}` : '—', lowerBetter: true, rawV1: bestFinish1, rawV2: bestFinish2 },
      { label: `Overtakes (last ${recentRaces.length})`, v1: hasPassData ? overtakesMade1 : '—', v2: hasPassData ? overtakesMade2 : '—' },
      { label: 'Average time in pit lane', v1: avgPit1, v2: avgPit2, lowerBetter: true, rawV1: pitCount1 > 0 ? pitTotal1 / pitCount1 : 999, rawV2: pitCount2 > 0 ? pitTotal2 / pitCount2 : 999 },
    ];

    let score1 = 0;
    let score2 = 0;

    stats.forEach(stat => {
      const val1 = stat.rawV1 ?? (parseFloat(stat.v1) || 0);
      const val2 = stat.rawV2 ?? (parseFloat(stat.v2) || 0);
      if (stat.lowerBetter) {
        if (val1 < val2 && val1 > 0 && val1 < 99) score1++;
        else if (val2 < val1 && val2 > 0 && val2 < 99) score2++;
      } else {
        if (val1 > val2) score1++;
        else if (val2 > val1) score2++;
      }
    });

    const teammateBadge = isTeammateSameColor
      ? `<span class="h2h-teammate-tag">Teammates</span>`
      : '';

    let winnerBanner = '';
    if (score1 > score2) {
      winnerBanner = `
        <div class="h2h-battle-banner" style="border-left-color:${c1};">
          <span class="h2h-banner-crown" style="color:#ffd700;"><i class="ic ic-crown" aria-hidden="true"></i></span>
          <span><strong>${d1?.full_name || dn1}</strong> is ahead <strong>${score1} to ${score2}</strong></span>
          ${teammateBadge}
        </div>
      `;
    } else if (score2 > score1) {
      winnerBanner = `
        <div class="h2h-battle-banner" style="border-right-color:${c2};">
          <span><strong>${d2?.full_name || dn2}</strong> is ahead <strong>${score2} to ${score1}</strong></span>
          <span class="h2h-banner-crown" style="color:#ffd700;"><i class="ic ic-crown" aria-hidden="true"></i></span>
          ${teammateBadge}
        </div>
      `;
    } else {
      winnerBanner = `
        <div class="h2h-battle-banner tied">
          <span>All square, <strong>${score1} to ${score2}</strong></span>
          ${teammateBadge}
        </div>
      `;
    }

    let html = winnerBanner;
    for (const stat of stats) {
      const val1 = stat.rawV1 ?? (parseFloat(stat.v1) || 0);
      const val2 = stat.rawV2 ?? (parseFloat(stat.v2) || 0);
      const total = val1 + val2 || 1;
      const pct1 = (val1 / total) * 100;
      const pct2 = (val2 / total) * 100;

      let isWin1 = false, isWin2 = false;
      if (stat.lowerBetter) {
        if (val1 < val2 && val1 > 0 && val1 < 99) isWin1 = true;
        else if (val2 < val1 && val2 > 0 && val2 < 99) isWin2 = true;
      } else {
        if (val1 > val2) isWin1 = true;
        else if (val2 > val1) isWin2 = true;
      }

      let barPct1 = pct1, barPct2 = pct2;
      if (stat.lowerBetter && val1 > 0 && val2 > 0) {
        barPct1 = (val2 / total) * 100;
        barPct2 = (val1 / total) * 100;
      }

      html += `
        <div class="h2h-stat">
          <div class="h2h-stat-header">
            <span class="h2h-stat-values ${isWin1 ? 'win' : ''}">
              ${isWin1 ? '<i class="ic ic-check h2h-win-icon" aria-hidden="true"></i>' : ''}${stat.v1}
            </span>
            <span class="h2h-stat-label">${stat.label}</span>
            <span class="h2h-stat-values ${isWin2 ? 'win' : ''}">
              ${stat.v2}${isWin2 ? '<i class="ic ic-check h2h-win-icon" aria-hidden="true"></i>' : ''}
            </span>
          </div>
          <div class="h2h-bar-container">
            <div class="h2h-bar-left" style="width:${barPct1}%;background:${c1}"></div>
            <div class="h2h-bar-right" style="width:${barPct2}%;background:${c2}"></div>
          </div>
        </div>
      `;
    }

    container.innerHTML = html;

  } catch (err) {
    console.error('H2H comparison failed:', err);
    container.innerHTML = '<div class="no-data"><div class="no-data-text">These two drivers could not be compared. Reload the page to try again.</div></div>';
  }
}
