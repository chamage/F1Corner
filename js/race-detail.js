// =============================================
// PITCORNER — Race Deep-Dive Section
// Lazy-loads heavy charts and feeds to avoid API timeouts
// =============================================

import { getLaps, getStints, getPits, getOvertakes, getSessionDrivers, getRaceControl, getWeather, getIntervals, getPositions, getMeetingSessions, getStartingGrid, getFinishingOrder, getHistoricalDetail, getHistoricalLaps, getHistoricalPits, clearSessionsAPICache, getCacheStats } from './api.js';
import { getSeasonData, getResultsForSession, clearMeetingCompilerCache } from './season-data.js';
import { formatLapTime, getTeamColor, getCompoundClass, getDriverFlagImg, getPointsForPosition, isPast, buildDriverMap, $ } from './utils.js';
import { drawLineChart, drawPositionChart, withTeammateDashes } from './charts.js';
import { renderTelemetry, stopTelemetry } from './telemetry.js';
import { hasTrack, renderTrack, stopTrack } from './track-view.js';
import { setStandingsRound } from './standings.js';
import { isFavoriteDriver, isFavoriteTeam } from './favorites.js';
import { isProfileOpen, surname } from './profile-modal.js';
import { openRaceDriver, openRaceDriverError, openRaceDriverLoading } from './race-driver.js';
import { loadPhotos, photoAt, withPhotos } from './driver-photos.js';
import { showWeekendTimes } from './weekend-times.js';

let currentTab = 'results';
let raceDataCache = null;
let raceDetailLoadId = 0;
let weatherLoadId = 0;

/** Remember what is on screen before a request, to check it's still there afterwards. */
function snapshotView() {
  return { cache: raceDataCache, sessionKey: raceDataCache?.sessionKey, tab: currentTab };
}
function isStillOpen(view) {
  return raceDataCache === view.cache && raceDataCache?.sessionKey === view.sessionKey && currentTab === view.tab;
}

window.addEventListener('pitcorner:favorites-changed', () => {
  const sec = document.getElementById('race-detail');
  if (raceDataCache && sec && sec.style.display !== 'none') {
    renderTab();
  }
});

/**
 * Helper to compute starting grid map for Race/Sprint from Qualifying/Sprint Qualifying or Lap 1
 */
function computeStartingGridMap() {
  if (!raceDataCache) return new Map();
  const { sessions, currentSessionType, laps, driverMap, startingGrid } = raceDataCache;
  const gridMap = new Map();
  const pitLaneDrivers = new Set();

  // 1. Prioritize official post-penalty Starting Grid (/starting_grid or FIA Ergast grid)
  if (Array.isArray(startingGrid) && startingGrid.length > 0) {
    for (const sg of startingGrid) {
      if (!sg || sg.driver_number == null) continue;
      if (sg.is_pit_lane) {
        pitLaneDrivers.add(Number(sg.driver_number));
        continue;
      }
      if (typeof sg.position === 'number' && sg.position > 0) {
        gridMap.set(Number(sg.driver_number), sg.position);
      }
    }
    if (gridMap.size > 0) {
      return gridMap;
    }
  }

  let qualiSession = null;
  if (currentSessionType === 'Race') {
    qualiSession = sessions?.['Qualifying'] || null;
  } else if (currentSessionType === 'Sprint') {
    qualiSession = sessions?.['Sprint Qualifying'] || sessions?.['Sprint Shootout'] || null;
  }

  if (qualiSession && qualiSession.results && qualiSession.results.length > 0) {
    const qDrivers = qualiSession.drivers || [];
    for (const qRes of qualiSession.results) {
      if (qRes.status === 'DNS' || typeof qRes.position !== 'number') continue;
      if (driverMap && driverMap.has(qRes.driver_number)) {
        gridMap.set(qRes.driver_number, qRes.position);
      } else {
        const qDrv = qDrivers.find(qd => qd.driver_number === qRes.driver_number);
        if (qDrv?.name_acronym && driverMap) {
          for (const [dn, rDrv] of driverMap.entries()) {
            if (rDrv.name_acronym === qDrv.name_acronym) {
              gridMap.set(dn, qRes.position);
              break;
            }
          }
        }
      }
    }
  }

  // Fallback to Lap 1 order if qualifying wasn't compiled
  if (gridMap.size === 0 && laps && laps.length > 0) {
    const lap1 = laps
      .filter(l => l.lap_number === 1 && l.lap_duration > 0)
      .sort((a, b) => a.lap_duration - b.lap_duration);
    lap1.forEach((l, idx) => {
      gridMap.set(l.driver_number, idx + 1);
    });
  }

  return gridMap;
}

function isDriverOrTeamFavorite(d) {
  if (!d) return { isFavD: false, isFavT: false };
  return {
    isFavD: isFavoriteDriver(d.name_acronym),
    isFavT: isFavoriteTeam(d.team_name)
  };
}

/**
 * Pit stops of a session. Before 2023 they come from another source, which has races from 2011 on.
 * Some 2023 races have no stops listed; there, every new set of tyres after the first counts as one.
 */
async function loadPits(sessionKey, isRace) {
  if (getHistoricalDetail(sessionKey)) return getHistoricalPits(sessionKey).catch(() => []);
  const pits = await getPits({ session_key: sessionKey });
  if (pits?.length || !isRace) return pits;
  const stints = await getStints({ session_key: sessionKey }).catch(() => []);
  return (stints || [])
    .filter(s => s.stint_number > 1 && s.lap_start > 1)
    .map(s => ({ session_key: s.session_key, driver_number: s.driver_number, lap_number: s.lap_start - 1, lane_duration: null }));
}

/** Everyone's laps. The lap back to the pits after the flag is sometimes listed as one more race lap: leave it out. */
async function loadLaps(sessionKey, isRace) {
  const laps = await getLaps({ session_key: sessionKey });
  if (!isRace || !laps?.length || getHistoricalDetail(sessionKey)) return laps;
  const lastLap = Math.max(...laps.filter(l => l.lap_duration > 0).map(l => l.lap_number || 0));
  return lastLap > 0 ? laps.filter(l => l.lap_number <= lastLap) : laps;
}

/**
 * OpenF1 /overtakes records contain ISO timestamps (`date`) without `lap_number`.
 * Correlates each overtake timestamp against driver & session /laps start times
 * (including backward interpolation for Lap 1 where OpenF1 leaves `date_start: null`).
 */
export function enrichOvertakesWithLaps(overtakes, laps) {
  if (!Array.isArray(overtakes) || overtakes.length === 0) return overtakes;
  if (!Array.isArray(laps) || laps.length === 0) return overtakes;
  if (overtakes.every(o => typeof o.lap_number === 'number' && o.lap_number > 0)) {
    return overtakes;
  }

  // 1. Group laps by driver_number
  const byDriver = new Map();
  for (const l of laps) {
    if (!l || typeof l.lap_number !== 'number') continue;
    if (!byDriver.has(l.driver_number)) byDriver.set(l.driver_number, []);
    byDriver.get(l.driver_number).push({
      lap_number: l.lap_number,
      startMs: l.date_start ? Date.parse(l.date_start) : NaN,
      durMs: (typeof l.lap_duration === 'number' && l.lap_duration > 0) ? l.lap_duration * 1000 : null
    });
  }

  const driverTimelines = new Map();
  const startsByLap = new Map();

  for (const [dn, list] of byDriver.entries()) {
    // Deduplicate by lap_number & sort ascending
    const dedupMap = new Map();
    for (const item of list) {
      const existing = dedupMap.get(item.lap_number);
      if (!existing || (isNaN(existing.startMs) && !isNaN(item.startMs))) {
        dedupMap.set(item.lap_number, item);
      }
    }
    const sorted = Array.from(dedupMap.values()).sort((a, b) => a.lap_number - b.lap_number);

    // Ensure Lap 1 entry exists if Lap 2+ exists (OpenF1 often omits or nulls Lap 1 date_start)
    if (sorted.length > 0 && sorted[0].lap_number > 1 && sorted[0].lap_number <= 3) {
      for (let missingLap = sorted[0].lap_number - 1; missingLap >= 1; missingLap--) {
        sorted.unshift({ lap_number: missingLap, startMs: NaN, durMs: 105000 });
      }
    }

    // Forward pass: interpolate missing startMs from previous lap start + duration
    for (let i = 1; i < sorted.length; i++) {
      if (isNaN(sorted[i].startMs) && !isNaN(sorted[i - 1].startMs)) {
        const prevDur = sorted[i - 1].durMs || 98000;
        const lapGap = Math.max(1, sorted[i].lap_number - sorted[i - 1].lap_number);
        sorted[i].startMs = sorted[i - 1].startMs + prevDur * lapGap;
      }
    }

    // Backward pass: interpolate missing early startMs (especially Lap 1!) from next lap start
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (isNaN(sorted[i].startMs) && !isNaN(sorted[i + 1].startMs)) {
        const curDur = sorted[i].durMs || 105000;
        const lapGap = Math.max(1, sorted[i + 1].lap_number - sorted[i].lap_number);
        sorted[i].startMs = sorted[i + 1].startMs - curDur * lapGap;
      }
    }

    const valid = sorted
      .filter(x => !isNaN(x.startMs))
      .sort((a, b) => a.startMs - b.startMs);

    if (valid.length > 0) {
      driverTimelines.set(dn, valid);
      for (const v of valid) {
        if (!startsByLap.has(v.lap_number)) startsByLap.set(v.lap_number, []);
        startsByLap.get(v.lap_number).push(v.startMs);
      }
    }
  }

  // 2. Build session-wide leader lap timeline (robust against single-car timestamp outliers)
  const sessionTimeline = [];
  const lapNums = Array.from(startsByLap.keys()).sort((a, b) => a - b);
  for (const ln of lapNums) {
    const times = startsByLap.get(ln).sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const clean = times.filter(t => Math.abs(t - median) <= 5 * 60 * 1000);
    const refStart = clean.length > 0 ? clean[0] : times[0];
    sessionTimeline.push({ lap_number: ln, startMs: refStart, durMs: 120000 });
  }
  sessionTimeline.sort((a, b) => a.startMs - b.startMs);

  const findLapAt = (timeline, tMs, enforceEndBound = true) => {
    if (!timeline || timeline.length === 0 || isNaN(tMs)) return null;
    if (tMs < timeline[0].startMs) {
      // Overtakes moments after lights out if Lap 1 start estimate was slightly late
      if (timeline[0].lap_number <= 2 && (timeline[0].startMs - tMs) <= 4 * 60 * 1000) {
        return 1;
      }
      return null;
    }
    let lo = 0;
    let hi = timeline.length - 1;
    let bestIdx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timeline[mid].startMs <= tMs) {
        bestIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const chosen = timeline[bestIdx];
    if (enforceEndBound && bestIdx === timeline.length - 1) {
      const maxWindow = (chosen.durMs || 150000) + 90000;
      if (tMs > chosen.startMs + maxWindow) {
        return null;
      }
    }
    return chosen.lap_number;
  };

  return overtakes.map(ot => {
    if (typeof ot.lap_number === 'number' && ot.lap_number > 0) return ot;
    const tMs = ot.date ? Date.parse(ot.date) : NaN;
    if (isNaN(tMs)) return ot;

    const resolvedLap =
      findLapAt(driverTimelines.get(ot.overtaking_driver_number), tMs, true) ??
      findLapAt(driverTimelines.get(ot.overtaken_driver_number), tMs, true) ??
      findLapAt(sessionTimeline, tMs, false);

    return resolvedLap ? { ...ot, lap_number: resolvedLap } : ot;
  });
}

// Short display labels for session pills
const SESSION_LABELS = {
  'Practice 1': 'FP1',
  'Practice 2': 'FP2',
  'Practice 3': 'FP3',
  'Qualifying': 'Quali',
  'Sprint Qualifying': 'SQ',
  'Sprint Shootout': 'SQ',
  'Sprint': 'Sprint',
  'Race': 'Race',
};

// Session display order (chronological weekend order)
const SESSION_ORDER = ['Practice 1', 'Practice 2', 'Practice 3', 'Sprint Qualifying', 'Sprint Shootout', 'Sprint', 'Qualifying', 'Race'];

/**
 * Check if a session type is a "race" format (has finishing order, points, overtakes, etc.)
 */
function isRaceSession(sessionName) {
  return sessionName === 'Race' || sessionName === 'Sprint';
}

/**
 * Helper to identify qualifying sessions (Qualifying, Sprint Qualifying, Sprint Shootout).
 */
function isQualifyingSession(sessionName) {
  if (!sessionName) return false;
  return sessionName.toLowerCase().includes('qualifying') || sessionName.toLowerCase().includes('shootout');
}

/**
 * Intelligent self-correcting partitioning of qualifying laps into Q1, Q2, and Q3.
 * Identifies breaks using standard F1 duration parameters and driver size constraints.
 */
/**
 * Resolve exact Q3 and Q2 elimination cutoff positions from API Qualifying results & field size.
 * - Uses explicit API segment participation (entry.q3 / entry.q2 from /session_result or Jolpi Ergast)
 * - Adapts to 10-team (20-car -> Top 15 Q2 / Top 10 Q3), 11-team (22-car, e.g. 2026 -> Top 16 Q2 / Top 10 Q3),
 *   and 12-team (24-car -> Top 17 Q2 / Top 10 Q3) grids automatically.
 */
export function resolveQualifyingCutoffs(order = [], driverMap = null, laps = null, year = null) {
  const uniqueDriverNums = new Set();
  for (const e of (order || [])) {
    if (e && e.driver_number != null) uniqueDriverNums.add(Number(e.driver_number));
  }
  if (driverMap && typeof driverMap.keys === 'function') {
    for (const dn of driverMap.keys()) {
      if (dn != null) uniqueDriverNums.add(Number(dn));
    }
  }
  if (Array.isArray(laps)) {
    for (const l of laps) {
      if (l && l.driver_number != null) uniqueDriverNums.add(Number(l.driver_number));
    }
  }
  if (raceDataCache?.drivers && Array.isArray(raceDataCache.drivers)) {
    for (const d of raceDataCache.drivers) {
      if (d && d.driver_number != null) uniqueDriverNums.add(Number(d.driver_number));
    }
  }

  const resolvedYear = Number(
    year ||
    raceDataCache?.meetingInfo?.year ||
    (raceDataCache?.meetingInfo?.date_start ? new Date(raceDataCache.meetingInfo.date_start).getFullYear() : 0)
  ) || 0;

  // Even if 1–2 cars withdraw or fail to record a lap in Q1, 2026+ has an 11-team (22-car) championship grid
  const seasonMinCars = resolvedYear >= 2026 ? 22 : 20;
  const totalCars = Math.max(order ? order.length : 0, uniqueDriverNums.size, seasonMinCars);

  // FIA Qualifying regulation cutoffs by grid size:
  // - 20 cars (10 teams): Top 15 advance to Q2 (5 out in Q1), Top 10 advance to Q3 (5 out in Q2)
  // - 22 cars (11 teams, e.g. 2026): Top 16 advance to Q2 (6 out in Q1), Top 10 advance to Q3 (6 out in Q2)
  // - 24 cars (12 teams): Top 17 advance to Q2 (7 out in Q1), Top 10 advance to Q3 (7 out in Q2)
  const expectedQ3 = 10;
  const expectedQ2 = totalCars >= 23 ? 17 : (totalCars >= 21 ? 16 : 15);

  let apiMaxQ3Pos = 0;
  let apiQ3Count = 0;
  let apiMaxQ2Pos = 0;
  let apiQ2Count = 0;

  for (let i = 0; i < (order || []).length; i++) {
    const e = order[i];
    if (!e) continue;
    const pos = typeof e.position === 'number' ? e.position : (i + 1);
    if (typeof e.q3 === 'number' && e.q3 > 0) {
      apiQ3Count++;
      if (pos <= 12 && pos > apiMaxQ3Pos) apiMaxQ3Pos = pos;
    }
    if ((typeof e.q2 === 'number' && e.q2 > 0) || (typeof e.q3 === 'number' && e.q3 > 0)) {
      apiQ2Count++;
      if (pos <= 18 && pos > apiMaxQ2Pos) apiMaxQ2Pos = pos;
    }
  }

  // Use expectedQ3/expectedQ2 as the regulation floor so when a driver who advanced to Q2 or Q3
  // did not set a timed lap in that segment (e.g. P16 in 2026 has q2: null), the cutoff stays at P16/P10.
  const q3Cutoff = Math.max(expectedQ3, apiQ3Count, apiMaxQ3Pos);
  const q2Cutoff = Math.max(expectedQ2, apiQ2Count, apiMaxQ2Pos);

  return {
    q3Cutoff,
    q2Cutoff,
    totalCars: Math.max(totalCars, q2Cutoff)
  };
}

/**
 * Determine a driver's exact Qualifying knockout stage (Q3, Q2, or Q1) and whether they
 * advanced into that segment without setting a valid lap time (e.g. advanced to Q2 at P15/P16
 * and had q2: null due to DNS in Q2, red flag, or track-limits lap deletion).
 */
export function getDriverQualiStage(entry, pos, q3Cutoff = 10, q2Cutoff = 15) {
  const rank = typeof pos === 'number' && pos > 0 ? pos : (entry?.position || 99);
  const isDNS = entry?.status === 'DNS';
  const hasQ1 = typeof entry?.q1 === 'number' && entry.q1 > 0;
  const hasQ2 = typeof entry?.q2 === 'number' && entry.q2 > 0;
  const hasQ3 = typeof entry?.q3 === 'number' && entry.q3 > 0;

  // A driver reached Q3 if they set a Q3 time OR are officially classified within Top q3Cutoff (with at least a Q1/Q2 time)
  const reachedQ3 = hasQ3 || (!isDNS && rank <= q3Cutoff && (hasQ2 || hasQ1 || entry?.advancedToQ3));
  // A driver reached Q2 if they reached Q3, set a Q2 time, OR are officially classified within Top q2Cutoff (with a Q1 time)
  const reachedQ2 = reachedQ3 || hasQ2 || (!isDNS && rank <= q2Cutoff && (hasQ1 || entry?.advancedToQ2));

  if (reachedQ3) {
    return {
      stage: 'Q3',
      reachedQ3: true,
      reachedQ2: true,
      hasStageTime: hasQ3,
      noTimeInQ3: !hasQ3,
      noTimeInQ2: !hasQ2,
      noTimeInQ1: !hasQ1,
      decisiveTime: hasQ3 ? entry.q3 : null,
      fallbackTime: entry?.q2 || entry?.q1 || entry?.bestLap || null,
      fallbackSeg: hasQ2 ? 'Q2' : (hasQ1 ? 'Q1' : null),
      outLabel: hasQ3 ? 'Q3' : 'Q3 • NO TIME'
    };
  }

  if (reachedQ2) {
    return {
      stage: 'Q2',
      reachedQ3: false,
      reachedQ2: true,
      hasStageTime: hasQ2,
      noTimeInQ3: false,
      noTimeInQ2: !hasQ2,
      noTimeInQ1: !hasQ1,
      decisiveTime: hasQ2 ? entry.q2 : null,
      fallbackTime: entry?.q1 || entry?.bestLap || null,
      fallbackSeg: hasQ1 ? 'Q1' : null,
      outLabel: hasQ2 ? 'OUT Q2' : 'OUT Q2 • NO TIME'
    };
  }

  return {
    stage: 'Q1',
    reachedQ3: false,
    reachedQ2: false,
    hasStageTime: hasQ1,
    noTimeInQ3: false,
    noTimeInQ2: false,
    noTimeInQ1: !hasQ1,
    decisiveTime: hasQ1 ? entry.q1 : (entry?.bestLap || null),
    fallbackTime: null,
    fallbackSeg: null,
    outLabel: hasQ1 ? 'OUT Q1' : (isDNS ? 'DNS' : 'OUT Q1 • NO TIME')
  };
}

function partitionQualiLaps(laps, expectedTotalDrivers = 0) {
  if (!laps || laps.length === 0) return { q1: [], q2: [], q3: [] };

  const allTimedLaps = laps
    .map(lap => ({
      ...lap,
      time: lap.date_start ? new Date(lap.date_start).getTime() : 0
    }))
    .filter(lap => lap.time > 0 && lap.lap_duration > 0)
    .sort((a, b) => a.time - b.time);

  if (allTimedLaps.length === 0) {
    return { q1: laps, q2: [], q3: [] };
  }

  // Filter out pit out-laps & slow cooldown/in-laps (>109% of session best) when detecting segment breaks
  const nonOutDurs = allTimedLaps.filter(l => !l.is_pit_out_lap).map(l => l.lap_duration);
  const globalBest = nonOutDurs.length > 0 ? Math.min(...nonOutDurs) : Math.min(...allTimedLaps.map(l => l.lap_duration));
  const flyingCap = globalBest * 1.09;
  const flyingLaps = allTimedLaps.filter(l => !l.is_pit_out_lap && l.lap_duration <= flyingCap);
  const lapsWithTime = flyingLaps.length >= 6 ? flyingLaps : allTimedLaps;

  const uniqueInLaps = new Set(allTimedLaps.map(l => l.driver_number)).size;
  const resolvedYear = Number(
    raceDataCache?.meetingInfo?.year ||
    (raceDataCache?.meetingInfo?.date_start ? new Date(raceDataCache.meetingInfo.date_start).getFullYear() : 0)
  ) || 0;
  const seasonMinCars = resolvedYear >= 2026 ? 22 : 20;
  const totalField = Math.max(expectedTotalDrivers || 0, uniqueInLaps, seasonMinCars);
  const targetQ1Count = Math.min(totalField, Math.max(uniqueInLaps, 15));
  const targetQ2Count = totalField >= 23 ? 17 : (totalField >= 21 ? 16 : 15);
  const targetQ3Count = 10;

  const minT = lapsWithTime[0].time;
  const maxT = lapsWithTime[lapsWithTime.length - 1].time;
  const totalDuration = maxT - minT;

  // Fallback if session is extremely short (e.g. less than 10 mins)
  if (totalDuration < 10 * 60 * 1000) {
    return { q1: allTimedLaps, q2: [], q3: [] };
  }

  // Find gaps larger than 2.5 minutes between flying laps (inter-segment break candidates)
  const gaps = [];
  for (let i = 1; i < lapsWithTime.length; i++) {
    const gapMs = lapsWithTime[i].time - lapsWithTime[i - 1].time;
    if (gapMs > 2.2 * 60 * 1000) {
      gaps.push({
        gapMs,
        splitTime: lapsWithTime[i - 1].time + gapMs / 2
      });
    }
  }

  gaps.sort((a, b) => b.gapMs - a.gapMs);

  const candidates = [];
  const topGaps = gaps.slice(0, 6);

  // Generate combinations of splits
  for (let i = 0; i < topGaps.length; i++) {
    for (let j = i + 1; j < topGaps.length; j++) {
      const s1 = Math.min(topGaps[i].splitTime, topGaps[j].splitTime);
      const s2 = Math.max(topGaps[i].splitTime, topGaps[j].splitTime);
      candidates.push([s1, s2]);
    }
  }

  for (let i = 0; i < topGaps.length; i++) {
    candidates.push([topGaps[i].splitTime, null]);
  }

  const fallbackS1 = minT + totalDuration * 0.40;
  const fallbackS2 = minT + totalDuration * 0.75;
  candidates.push([fallbackS1, fallbackS2]);
  candidates.push([fallbackS1, null]);

  let bestScore = -Infinity;
  let selectedSplits = [fallbackS1, fallbackS2];

  // Penalty helper that allows 1-2 drivers who advanced to Q2/Q3 to NOT set a flying lap without heavy penalty,
  // while strictly penalizing impossible counts above the regulation cap (n2 > targetQ2Count or n3 > targetQ3Count).
  const segCountPenalty = (actual, cap) => {
    if (actual > cap) return (actual - cap) * 35; // Exceeding segment cap is invalid under FIA rules
    const diff = cap - actual;
    if (diff <= 2) return diff * 3; // 1–2 drivers not setting a lap in Q2/Q3 is common
    return diff * 10;
  };

  for (const [s1, s2] of candidates) {
    const q1Drivers = new Set();
    const q2Drivers = new Set();
    const q3Drivers = new Set();

    for (const lap of lapsWithTime) {
      if (lap.time < s1) {
        q1Drivers.add(lap.driver_number);
      } else if (!s2 || lap.time < s2) {
        q2Drivers.add(lap.driver_number);
      } else {
        q3Drivers.add(lap.driver_number);
      }
    }

    const n1 = q1Drivers.size;
    const n2 = q2Drivers.size;
    const n3 = s2 ? q3Drivers.size : 0;

    let isValid = false;
    let score = 0;

    if (s2) {
      if (n1 >= n2 && n2 >= n3 && n1 > 0 && n2 > 0 && n3 > 0) {
        isValid = true;
        const p1 = Math.abs(n1 - targetQ1Count) * 8;
        const p2 = segCountPenalty(n2, targetQ2Count);
        const p3 = segCountPenalty(n3, targetQ3Count);
        score = 1000 - (p1 + p2 + p3);
      }
    } else {
      if (n1 >= n2 && n1 > 0 && n2 > 0) {
        isValid = true;
        score = 500 - Math.abs(n1 - targetQ1Count) * 8 - segCountPenalty(n2, targetQ2Count);
      }
    }

    if (isValid && score > bestScore) {
      bestScore = score;
      selectedSplits = [s1, s2];
    }
  }

  const [s1, s2] = selectedSplits;
  const q1 = [];
  const q2 = [];
  const q3 = [];

  for (const lap of allTimedLaps) {
    if (lap.time < s1) {
      q1.push(lap);
    } else if (!s2 || lap.time < s2) {
      q2.push(lap);
    } else {
      q3.push(lap);
    }
  }

  return { q1, q2, q3 };
}

/**
 * Build a qualifying/practice-style classification from lap data.
 * Supports standard practice best-lap ranking, and intelligent multi-segment (Q1, Q2, Q3) elimination grids
 * including drivers who advanced to Q2 or Q3 and did not set a flying lap in that segment.
 */
function buildQualifyingOrder(laps, driverMap, sessionType = '') {
  if (!laps) return [];

  // For Practice sessions, standard best lap sorting is perfectly fine
  if (!isQualifyingSession(sessionType)) {
    const driverBestLaps = new Map();
    for (const lap of laps) {
      if (!lap.lap_duration || lap.lap_duration <= 0) continue;
      const dn = lap.driver_number;
      const current = driverBestLaps.get(dn);
      if (!current || lap.lap_duration < current.bestLap) {
        driverBestLaps.set(dn, { bestLap: lap.lap_duration, lapCount: (current ? current.lapCount : 0) + 1 });
      } else {
        driverBestLaps.set(dn, { ...current, lapCount: current.lapCount + 1 });
      }
    }

    const allDrivers = Array.from(new Set([
      ...laps.map(l => l.driver_number),
      ...(driverMap ? Array.from(driverMap.keys()) : [])
    ]));

    const driverRecords = allDrivers.map(dn => {
      const best = driverBestLaps.get(dn);
      return {
        driver_number: dn,
        bestLap: best ? best.bestLap : null,
        lapCount: best ? best.lapCount : 0
      };
    });

    // Sort: drivers with times first (sorted by best lap), followed by drivers with no times
    const withTime = driverRecords.filter(r => r.bestLap !== null).sort((a, b) => a.bestLap - b.bestLap);
    const noTime = driverRecords.filter(r => r.bestLap === null);
    const sorted = [...withTime, ...noTime];

    return sorted.map((r, idx) => ({
      driver_number: r.driver_number,
      position: idx + 1,
      status: r.lapCount === 0 ? 'DNS' : 'FINISHED',
      bestLap: r.bestLap,
      lapCount: r.lapCount,
    }));
  }

  // It is a Qualifying session! Partition laps into Q1, Q2, Q3 using dynamic field size
  const expectedDriversCount = driverMap ? driverMap.size : 0;
  const { q1, q2, q3 } = partitionQualiLaps(laps, expectedDriversCount);

  // Compute segment flying-lap cap so out-laps and aborted in-laps (>109% of segment best)
  // are never mistaken for a valid flying lap when a driver goes out in Q2/Q3 and boxes without a timed run.
  const getSegmentFlyingCap = (segmentLaps) => {
    const valid = segmentLaps.filter(l => !l.is_pit_out_lap && l.lap_duration > 0);
    if (valid.length === 0) return Infinity;
    const minDur = Math.min(...valid.map(l => l.lap_duration));
    return minDur * 1.09;
  };
  const q1Cap = getSegmentFlyingCap(q1);
  const q2Cap = getSegmentFlyingCap(q2);
  const q3Cap = getSegmentFlyingCap(q3);

  const getBestForSegment = (segmentLaps, dn, cap) => {
    const flyingForDriver = segmentLaps.filter(
      l => l.driver_number === dn && !l.is_pit_out_lap && l.lap_duration > 0 && l.lap_duration <= cap
    );
    if (flyingForDriver.length === 0) return null;
    return Math.min(...flyingForDriver.map(l => l.lap_duration));
  };

  const getLapCountForDriver = (dn) => {
    return laps.filter(l => l.driver_number === dn && l.lap_duration > 0).length;
  };

  const allDrivers = Array.from(new Set([
    ...laps.map(l => l.driver_number),
    ...(driverMap ? Array.from(driverMap.keys()) : [])
  ]));

  const { q3Cutoff, q2Cutoff } = resolveQualifyingCutoffs([], driverMap, laps);

  const driverRecords = allDrivers.map(dn => {
    const q1Best = getBestForSegment(q1, dn, q1Cap);
    const q2Best = getBestForSegment(q2, dn, q2Cap);
    const q3Best = getBestForSegment(q3, dn, q3Cap);
    const totalLaps = getLapCountForDriver(dn);

    return {
      driver_number: dn,
      q1: q1Best,
      q2: q2Best,
      q3: q3Best,
      lapCount: totalLaps
    };
  });

  // Determine Q1 rank to know which drivers advanced to Q2 (even if they set no time in Q2)
  const q1Ranked = driverRecords.filter(r => r.q1 !== null).sort((a, b) => a.q1 - b.q1);
  const advancedToQ2Set = new Set(q1Ranked.slice(0, q2Cutoff).map(r => r.driver_number));
  for (const r of driverRecords) {
    if (r.q2 !== null || r.q3 !== null) advancedToQ2Set.add(r.driver_number);
  }

  // Determine Q2 rank among Q2 participants to know which drivers advanced to Q3 (even if they set no time in Q3)
  const q2Ranked = driverRecords
    .filter(r => advancedToQ2Set.has(r.driver_number) && r.q2 !== null)
    .sort((a, b) => a.q2 - b.q2);
  const advancedToQ3Set = new Set(q2Ranked.slice(0, q3Cutoff).map(r => r.driver_number));
  for (const r of driverRecords) {
    if (r.q3 !== null) advancedToQ3Set.add(r.driver_number);
  }

  for (const r of driverRecords) {
    r.advancedToQ3 = advancedToQ3Set.has(r.driver_number);
    r.advancedToQ2 = advancedToQ2Set.has(r.driver_number) || r.advancedToQ3;
    if (!r.advancedToQ3) r.q3 = null;
    if (!r.advancedToQ2) r.q2 = null;
  }

  // Group 3: Drivers who advanced to Q3 (with Q3 time sorted by Q3, then no-Q3-time sorted by Q2)
  const q3WithTime = driverRecords.filter(r => r.advancedToQ3 && r.q3 !== null).sort((a, b) => a.q3 - b.q3);
  const q3NoTime = driverRecords.filter(r => r.advancedToQ3 && r.q3 === null).sort((a, b) => (a.q2 || Infinity) - (b.q2 || Infinity));

  // Group 2: Drivers who advanced to Q2 (not Q3) (with Q2 time sorted by Q2, then no-Q2-time sorted by Q1)
  const q2WithTime = driverRecords.filter(r => !r.advancedToQ3 && r.advancedToQ2 && r.q2 !== null).sort((a, b) => a.q2 - b.q2);
  const q2NoTime = driverRecords.filter(r => !r.advancedToQ3 && r.advancedToQ2 && r.q2 === null).sort((a, b) => (a.q1 || Infinity) - (b.q1 || Infinity));

  // Group 1: Drivers eliminated in Q1
  const q1WithTime = driverRecords.filter(r => !r.advancedToQ2 && r.q1 !== null).sort((a, b) => a.q1 - b.q1);
  const noTimeGroup = driverRecords.filter(r => !r.advancedToQ2 && r.q1 === null);

  const sortedRecords = [...q3WithTime, ...q3NoTime, ...q2WithTime, ...q2NoTime, ...q1WithTime, ...noTimeGroup];

  return sortedRecords.map((r, idx) => ({
    driver_number: r.driver_number,
    position: idx + 1,
    status: r.lapCount === 0 ? 'DNS' : 'FINISHED',
    bestLap: r.q3 || r.q2 || r.q1 || null,
    q1: r.q1,
    q2: r.q2,
    q3: r.q3,
    advancedToQ2: r.advancedToQ2,
    advancedToQ3: r.advancedToQ3,
    lapCount: r.lapCount
  }));
}

/**
 * Show/hide tabs based on session type.
 * Non-race sessions hide Positions and Overtakes tabs.
 */
function mergeQualifyingOrderWithTelemetry(existingOrder, officialApiOrder, laps, driverMap, sessionType) {
  let baseOrder = (Array.isArray(officialApiOrder) && officialApiOrder.length > 0)
    ? officialApiOrder
    : (Array.isArray(existingOrder) ? existingOrder : []);

  const telemetryOrder = (Array.isArray(laps) && laps.length > 0)
    ? buildQualifyingOrder(laps, driverMap, sessionType)
    : [];

  if (baseOrder.length === 0) {
    return telemetryOrder;
  }

  const existingMap = new Map((existingOrder || []).map(r => [r.driver_number, r]));
  const telMap = new Map(telemetryOrder.map(r => [r.driver_number, r]));

  // First merge any official API q1/q2/q3 with existingOrder
  const merged = baseOrder.map((entry, idx) => {
    const prev = existingMap.get(entry.driver_number) || {};
    const tel = telMap.get(entry.driver_number) || {};
    const pos = typeof entry.position === 'number' ? entry.position : (idx + 1);
    const hasOfficial = Boolean(entry.hasOfficialSegments || prev.hasOfficialSegments);
    return {
      ...prev,
      ...entry,
      position: pos,
      hasOfficialSegments: hasOfficial,
      q1: entry.q1 !== undefined ? entry.q1 : (prev.q1 ?? null),
      q2: entry.q2 !== undefined ? entry.q2 : (prev.q2 ?? null),
      q3: entry.q3 !== undefined ? entry.q3 : (prev.q3 ?? null),
      bestLap: entry.bestLap ?? prev.bestLap ?? null,
      lapCount: entry.lapCount || prev.lapCount || tel.lapCount || 0,
      _tel: tel
    };
  });

  // Check if the official API (/session_result or Jolpi) provided segment times for this session.
  // When the official API provided segment times, a null in q2 or q3 for a driver who advanced to Q2/Q3
  // is an authoritative "No Time" (DNS in Q2/Q3 or deleted lap) and must NOT be overwritten by raw /laps!
  const sessionHasOfficialSegments = merged.some(
    item => item.hasOfficialSegments || item.q1 > 0 || item.q2 > 0 || item.q3 > 0
  );

  // Determine cutoffs from official API data + field size
  const { q3Cutoff, q2Cutoff } = resolveQualifyingCutoffs(merged, driverMap, laps);

  return merged.map((item, idx) => {
    const tel = item._tel || {};
    const pos = typeof item.position === 'number' ? item.position : (idx + 1);
    let q1, q2, q3;

    if (sessionHasOfficialSegments) {
      q1 = item.q1 ?? null;
      q2 = pos <= q2Cutoff ? (item.q2 ?? null) : null;
      q3 = pos <= q3Cutoff ? (item.q3 ?? null) : null;
    } else {
      q1 = item.q1 ?? tel.q1 ?? null;
      q2 = item.q2 ?? (pos <= q2Cutoff ? (tel.q2 ?? null) : null);
      q3 = item.q3 ?? (pos <= q3Cutoff ? (tel.q3 ?? null) : null);
    }

    const bestLap = q3 || q2 || q1 || item.bestLap || (!sessionHasOfficialSegments ? tel.bestLap : null) || null;
    const { _tel, ...clean } = item;
    return {
      ...clean,
      position: pos,
      q1,
      q2,
      q3,
      bestLap,
      advancedToQ3: pos <= q3Cutoff || Boolean(q3),
      advancedToQ2: pos <= q2Cutoff || Boolean(q2) || Boolean(q3)
    };
  });
}

function hasStartingGridTab(sessionName) {
  return isRaceSession(sessionName) || isQualifyingSession(sessionName);
}

async function fetchStartingGridForCurrentSession() {
  if (!raceDataCache) return [];
  const { sessions, currentSessionType, meetingInfo, drivers, sessionKey } = raceDataCache;
  const isSprintMode = currentSessionType === 'Sprint' || currentSessionType === 'Sprint Qualifying' || currentSessionType === 'Sprint Shootout';
  const raceSess = isSprintMode ? sessions?.['Sprint'] : sessions?.['Race'];
  const qualiSess = isSprintMode
    ? (sessions?.['Sprint Qualifying'] || sessions?.['Sprint Shootout'])
    : sessions?.['Qualifying'];
  const year = meetingInfo?.year || (meetingInfo?.date_start ? new Date(meetingInfo.date_start).getFullYear() : null);

  return getStartingGrid({
    session_key: raceSess?.session_key || sessionKey,
    quali_session_key: qualiSess?.session_key || null,
    meeting_key: meetingInfo?.meeting_key || null,
    session_name: isSprintMode ? 'Sprint' : 'Race',
    year,
    date_end: raceSess?.date_end || qualiSess?.date_end || meetingInfo?.date_end || null,
    drivers: drivers || []
  }).catch(() => []);
}

function updateTabVisibility(sessionName) {
  const tabs = document.querySelectorAll('#race-detail-tabs button');
  const isRace = isRaceSession(sessionName);
  const isQuali = isQualifyingSession(sessionName);
  const showGrid = hasStartingGridTab(sessionName);
  const isSprintMode = sessionName === 'Sprint' || sessionName === 'Sprint Qualifying' || sessionName === 'Sprint Shootout';
  
  const old = getHistoricalDetail(raceDataCache?.sessionKey);
  const circuit = old ? null : raceDataCache?.meetingInfo?.circuit_key;

  tabs.forEach(btn => {
    const tab = btn.dataset.tab;
    if (tab === 'strategy') btn.textContent = old ? 'Pit stops' : 'Strategy';
    if (tab === 'track') {
      // Shown once we know there is a model of this circuit
      if (!circuit) btn.style.display = 'none';
      else hasTrack(circuit).then(yes => {
        const now = document.querySelector('#race-detail-tabs [data-tab="track"]'); // setupTabs() may have replaced the button
        if (now && raceDataCache?.meetingInfo?.circuit_key === circuit) now.style.display = yes ? '' : 'none';
      });
    } else if (tab === 'telemetry' || tab === 'incidents') {
      btn.style.display = old ? 'none' : '';
    } else if (old && tab === 'overtakes') {
      btn.style.display = 'none';
    } else if (tab === 'laptimes' || (old && tab === 'positions')) {
      btn.style.display = !old || old.laps ? '' : 'none';
    } else if (tab === 'strategy') {
      btn.style.display = !old || old.pits ? '' : 'none';
    } else if (tab === 'positions' || tab === 'overtakes') {
      btn.style.display = isRace ? '' : 'none';
    } else if (tab === 'grid') {
      btn.style.display = showGrid ? '' : 'none';
    } else if (tab === 'gaps') {
      btn.style.display = isQuali ? '' : 'none';
      btn.textContent = isSprintMode ? 'SQ Gaps' : 'Quali Gaps';
    }
  });

  // If current tab is hidden, fallback to results
  if ([...tabs].some(b => b.dataset.tab === currentTab && b.style.display === 'none')) {
    currentTab = 'results';
    tabs.forEach(b => b.classList.toggle('active', b.dataset.tab === 'results'));
  }
}

export async function loadRaceDetail(sessionKey, meetingInfo, { scroll = true } = {}) {
  const loadId = ++raceDetailLoadId;
  const section = $('#race-detail');
  const header = $('#race-detail-header');
  const content = $('#race-detail-content');
  const weatherBar = $('#race-weather-bar');
  const sessionDropdownContainer = $('#race-session-selector-container');
  const pillsContainer = $('#race-session-pills');

  const isCalendarActive = $('#calendar') && $('#calendar').classList.contains('active-tab');
  if (isCalendarActive) {
    section.style.display = 'block';
    section.classList.add('active-tab');
    section.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
    if (scroll) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    section.style.display = 'none';
    section.classList.remove('active-tab');
  }
  header.innerHTML = `
    <div class="race-detail-title">${meetingInfo.meeting_name}</div>
    <div style="color:var(--text-muted);font-size:0.85rem;">${meetingInfo.circuit_short_name}, ${meetingInfo.country_name}</div>
  `;
  
  if (sessionDropdownContainer) {
    sessionDropdownContainer.style.display = 'none';
  }
  if (pillsContainer) {
    pillsContainer.innerHTML = '';
  }

  content.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');

  try {
    const year = meetingInfo.year || new Date(meetingInfo.date_start).getFullYear();

    // Trigger weather load instantly in background
    loadAndRenderWeather(sessionKey, weatherBar);

    // 1. Fetch season data, drivers list, and ALL meeting sessions in parallel
    let [seasonData, drivers, allMeetingSessions] = await Promise.all([
      getSeasonData(year),
      getSessionDrivers(sessionKey).catch(() => []),
      getMeetingSessions(meetingInfo.meeting_key),
    ]);

    // If main drivers fetch returned empty (common for ongoing weekends/future sessions), try to get drivers from other sessions of this weekend
    if (!drivers || drivers.length === 0) {
      const completedSessions = allMeetingSessions.filter(s => isPast(s.date_end) && !s.is_cancelled);
      const otherSessions = allMeetingSessions.filter(s => !s.is_cancelled);
      const candidates = [...completedSessions, ...otherSessions];
      for (const s of candidates) {
        if (s.session_key === sessionKey) continue;
        try {
          const tempDrivers = await getSessionDrivers(s.session_key);
          if (tempDrivers && tempDrivers.length > 0) {
            drivers = tempDrivers;
            break;
          }
        } catch { /* ignore */ }
      }
    }

    if (loadId !== raceDetailLoadId) return; // another race was opened meanwhile

    // Filter to completed sessions and sort by weekend chronological order
    const completedSessions = allMeetingSessions.filter(s => isPast(s.date_end) && !s.is_cancelled);
    completedSessions.sort((a, b) => {
      const orderA = SESSION_ORDER.indexOf(a.session_name);
      const orderB = SESSION_ORDER.indexOf(b.session_name);
      return (orderA === -1 ? 99 : orderA) - (orderB === -1 ? 99 : orderB);
    });



    // Build sessions map for quick lookup
    const sessions = {};
    for (const s of completedSessions) {
      // Enrich sessions with compiled results from season data (check both races and qualifying)
      const compiledRace = seasonData.races.find(r => r.session_key === s.session_key);
      const compiledQuali = !compiledRace && seasonData.qualifying
        ? seasonData.qualifying.find(q => q.session_key === s.session_key)
        : null;
      const compiled = compiledRace || compiledQuali;
      sessions[s.session_name] = {
        session_key: s.session_key,
        session_name: s.session_name,
        date_start: s.date_start,
        date_end: s.date_end,
        results: compiled ? compiled.results : [],
        drivers: compiled ? compiled.drivers : null,
      };
    }

    // The season may still be syncing: fetch this race's classification directly instead of showing it as missing
    const raceEntry = sessions['Race'];
    if (raceEntry && raceEntry.results.length === 0) {
      raceEntry.results = await getFinishingOrder(raceEntry.session_key).catch(() => []);
      if (loadId !== raceDetailLoadId) return;
    }

    // Default to the Race session if it has results (or is only session), otherwise fall back to the latest completed session with results
    let defaultSessionName = sessions['Race'] ? 'Race' : (completedSessions.length > 0 ? completedSessions[completedSessions.length - 1].session_name : 'Race');
    if (sessions['Race'] && (!sessions['Race'].results || sessions['Race'].results.length === 0)) {
      const latestWithResults = [...completedSessions].reverse().find(s => sessions[s.session_name]?.results?.length > 0);
      if (latestWithResults) {
        defaultSessionName = latestWithResults.session_name;
      }
    }
    const defaultSession = sessions[defaultSessionName] || { session_key: sessionKey, results: getResultsForSession(seasonData, sessionKey) };

    if (defaultSession.drivers && defaultSession.drivers.length > 0) {
      drivers = defaultSession.drivers;
    } else if (defaultSession.session_key && String(defaultSession.session_key) !== String(sessionKey)) {
      const defaultDrivers = await getSessionDrivers(defaultSession.session_key).catch(() => []);
      if (defaultDrivers && defaultDrivers.length > 0) {
        drivers = defaultDrivers;
      }
      if (loadId !== raceDetailLoadId) return;
    }

    // Render session pills if there are multiple sessions
    if (completedSessions.length > 1 && pillsContainer) {
      pillsContainer.innerHTML = completedSessions.map(s => {
        const label = SESSION_LABELS[s.session_name] || s.session_name;
        const isActive = s.session_name === defaultSessionName;
        return `<button class="session-pill-btn ${isActive ? 'active' : ''}" data-session="${s.session_name}">${label}</button>`;
      }).join('');
      if (sessionDropdownContainer) {
        sessionDropdownContainer.style.display = 'flex';
      }

      // Add click handlers for the pills
      pillsContainer.querySelectorAll('.session-pill-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          pillsContainer.querySelectorAll('.session-pill-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          switchRaceDetailSession(btn.dataset.session);
        });
      });
    } else {
      if (sessionDropdownContainer) {
        sessionDropdownContainer.style.display = 'none';
      }
      if (pillsContainer) pillsContainer.innerHTML = '';
    }

    header.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; width:100%; flex-wrap:wrap; gap:16px;">
        <div>
          <div class="race-detail-title">${meetingInfo.meeting_name}</div>
          <div style="color:var(--text-muted);font-size:0.85rem; display:flex; align-items:center; gap:8px; margin-top:2px;">
            <span>${meetingInfo.circuit_short_name}, ${meetingInfo.country_name}</span>
            <span id="race-schedule-divider" style="color:rgba(255,255,255,0.06); display:none;">|</span>
            <button id="race-detail-schedule-btn" style="display:none; background:none; border:none; color:var(--f1-red); font-family:inherit; font-size:0.75rem; font-weight:700; cursor:pointer; padding:0; align-items:center; gap:4px; outline:none; transition:color var(--transition-fast);">
              <i class="ic ic-calendar" aria-hidden="true"></i>Session times
            </button>
            <span id="race-standings-divider" style="color:rgba(255,255,255,0.06); display:none;">|</span>
            <button id="race-detail-standings-btn" style="display:none; background:none; border:none; color:var(--text-secondary); font-family:inherit; font-size:0.75rem; font-weight:700; cursor:pointer; padding:0; align-items:center; gap:4px; outline:none; transition:color var(--transition-fast);">
              <i class="ic ic-podium" aria-hidden="true"></i>Standings after this race
            </button>
            <span id="race-clear-cache-divider" style="color:rgba(255,255,255,0.06); display:none;">|</span>
            <button id="race-detail-clear-cache-btn" style="display:none; background:none; border:none; color:var(--text-muted); font-family:inherit; font-size:0.75rem; font-weight:700; cursor:pointer; padding:0; align-items:center; gap:4px; outline:none; transition:color var(--transition-fast);">
              <i class="ic ic-reload" aria-hidden="true"></i>Reload data
            </button>
          </div>
        </div>
      </div>
    `;

    // Wire up completed weekend schedule modal
    const scheduleBtn = document.getElementById('race-detail-schedule-btn');
    const scheduleDivider = document.getElementById('race-schedule-divider');

    if (scheduleBtn) {
      if (scheduleDivider) scheduleDivider.style.display = 'inline';
      scheduleBtn.style.display = 'inline-flex';

      scheduleBtn.addEventListener('click', () => {
        showWeekendTimes(meetingInfo);
      });
    }

    // Wire up standings after race button
    const standingsBtn = document.getElementById('race-detail-standings-btn');
    const standingsDivider = document.getElementById('race-standings-divider');

    if (standingsBtn && completedSessions.length > 0) {
      if (standingsDivider) standingsDivider.style.display = 'inline';
      standingsBtn.style.display = 'inline-flex';

      standingsBtn.addEventListener('click', () => {
        const completedRaces = (seasonData.races || []).filter(r => r.results && r.results.length > 0);
        const meetingsMap = new Map();
        for (const r of completedRaces) {
          if (!meetingsMap.has(r.meeting_key)) {
            meetingsMap.set(r.meeting_key, { meeting_key: r.meeting_key, date_end: r.date_end });
          }
        }
        const sorted = Array.from(meetingsMap.values()).sort((a, b) => new Date(a.date_end) - new Date(b.date_end));
        const roundIdx = sorted.findIndex(m => String(m.meeting_key) === String(meetingInfo.meeting_key));
        const roundNum = roundIdx !== -1 ? roundIdx + 1 : null;

        window.location.hash = '#standings';
        if (roundNum) {
          setStandingsRound(roundNum);
        }
      });
    }

    // Wire up clear cache button
    const clearCacheBtn = document.getElementById('race-detail-clear-cache-btn');
    const clearCacheDivider = document.getElementById('race-clear-cache-divider');

    if (clearCacheBtn) {
      if (clearCacheDivider && completedSessions.length > 0) {
        clearCacheDivider.style.display = 'inline';
      }
      clearCacheBtn.style.display = 'inline-flex';

      clearCacheBtn.addEventListener('click', async () => {
        if (!confirm(`Download the ${meetingInfo.meeting_name} again? Use this if results look wrong or incomplete. It can take a minute.`)) {
          return;
        }

        clearCacheBtn.disabled = true;
        clearCacheBtn.innerHTML = '<i class="ic ic-spinner ic-spin" aria-hidden="true"></i> Reloading...';

        try {
          const sessionKeys = allMeetingSessions.map(s => s.session_key);
          
          // Clear API responses from IndexedDB and memory
          await clearSessionsAPICache(sessionKeys);
          
          // Clear compiler results from IndexedDB and memory
          await clearMeetingCompilerCache(year, allMeetingSessions);

          // Update footer cache count
          const cacheInfo = document.getElementById('cache-info');
          if (cacheInfo) {
            const stats = await getCacheStats();
            cacheInfo.textContent = `${(stats.localStorageKB / 1024).toFixed(1)} MB saved on this device`;
          }

          // Reload current race detail view with fresh network fetch
          await loadRaceDetail(sessionKey, meetingInfo);
        } catch (err) {
          console.error('[Race Detail] Clear cache failed:', err);
          alert('The data could not be reloaded. Please try again.');
          clearCacheBtn.disabled = false;
          clearCacheBtn.innerHTML = '<i class="ic ic-reload" aria-hidden="true"></i>Reload data';
        }
      });
    }


    const order = defaultSession.results || [];
    await loadPhotos();
    const driverMap = buildDriverMap(withPhotos(drivers, year));

    // Initial minimal cache
    raceDataCache = { 
      sessionKey: defaultSession.session_key || sessionKey, 
      meetingInfo, 
      order, 
      drivers, 
      driverMap,
      sessions,
      currentSessionType: defaultSessionName,
      resultsLoaded: false,
      laps: null,
      stints: null,
      pits: null,
      overtakes: null,
      incidents: null,
      weather: null,
      intervals: null,
      startingGrid: null,
      gridViewMode: 'formation',
      gridFilterMode: 'all',
      qualiGapsOrder: null,
      gapsSegmentMode: 'overall',
      driverTelemetry: {}
    };



    // Reset tab to results
    currentTab = 'results';
    const tabs = document.querySelectorAll('#race-detail-tabs button');
    tabs.forEach(b => b.classList.toggle('active', b.dataset.tab === 'results'));

    // Update tab visibility for the default session type
    updateTabVisibility(defaultSessionName);

    renderTab();
    setupTabs();

    // 2. Background Enrichment: fetch detailed lap, pit, starting grid, and overtake counts asynchronously
    const activeSessionKey = raceDataCache.sessionKey;
    Promise.all([
      loadLaps(activeSessionKey, isRaceSession(defaultSessionName)),
      loadPits(activeSessionKey, isRaceSession(defaultSessionName)),
      isRaceSession(defaultSessionName) ? getOvertakes({ session_key: activeSessionKey }) : Promise.resolve([]),
      isRaceSession(defaultSessionName) ? getIntervals({ session_key: activeSessionKey }) : Promise.resolve([]),
      hasStartingGridTab(defaultSessionName) ? fetchStartingGridForCurrentSession() : Promise.resolve([]),
    ]).then(([laps, pits, overtakes, intervals, startingGrid]) => {
      // Safely update cache if we are still viewing the same race session
      if (raceDataCache && raceDataCache.sessionKey === activeSessionKey) {
        raceDataCache.laps = raceDataCache.fullLaps || laps;
        raceDataCache.pits = pits;
        raceDataCache.overtakes = enrichOvertakesWithLaps(overtakes, laps);
        raceDataCache.intervals = intervals;
        raceDataCache.startingGrid = startingGrid;
        
        // For qualifying sessions, enrich with official API /session_result [q1, q2, q3] + lap telemetry
        if (isQualifyingSession(raceDataCache.currentSessionType)) {
          const hasApiSegments = (raceDataCache.order || []).some(r => r.hasOfficialSegments);
          const apiOrderPromise = hasApiSegments
            ? Promise.resolve(raceDataCache.order)
            : getFinishingOrder(activeSessionKey).catch(() => raceDataCache.order);
          apiOrderPromise.then(apiOrder => {
            if (!raceDataCache || raceDataCache.sessionKey !== activeSessionKey) return;
            raceDataCache.resultsLoaded = true;
            raceDataCache.order = mergeQualifyingOrderWithTelemetry(
              raceDataCache.order,
              apiOrder,
              laps,
              driverMap,
              raceDataCache.currentSessionType
            );
            if (raceDataCache.sessions && raceDataCache.sessions[raceDataCache.currentSessionType]) {
              raceDataCache.sessions[raceDataCache.currentSessionType].results = raceDataCache.order;
            }
            if (currentTab === 'results') renderResults(content);
            else if (currentTab === 'gaps') loadAndRenderGaps(content);
          });
        } else if (!isRaceSession(raceDataCache.currentSessionType) && laps?.length && (!raceDataCache.order || raceDataCache.order.length === 0)) {
          raceDataCache.order = buildQualifyingOrder(laps, driverMap, raceDataCache.currentSessionType);
        }
        
        if (!isQualifyingSession(raceDataCache.currentSessionType)) raceDataCache.resultsLoaded = true;

        // Dynamic pop-in: re-render results, grid, gaps, or overtakes tab if active
        if (currentTab === 'results') {
          renderResults(content);
        } else if (currentTab === 'grid') {
          renderStartingGrid(content);
        } else if (currentTab === 'gaps') {
          loadAndRenderGaps(content);
        } else if (currentTab === 'overtakes') {
          renderOvertakes(content);
        }
      }
    }).catch(err => {
      console.warn('[Race Detail] Background enrichment skipped/failed:', err.message);
      if (raceDataCache?.sessionKey !== activeSessionKey) return;
      raceDataCache.resultsLoaded = true;
      if (currentTab === 'results') renderResults(content);
    });

  } catch (err) {
    if (loadId !== raceDetailLoadId) return;
    console.error('Race detail load failed:', err);
    content.innerHTML = '<div class="no-data"><div class="no-data-text">This race could not be loaded. Reload the page to try again.</div></div>';
  }
}

function setupTabs() {
  const tabs = document.querySelectorAll('#race-detail-tabs button');
  tabs.forEach(btn => {
    // Clone to remove old listeners
    const newBtn = btn.cloneNode(true);
    btn.parentNode.replaceChild(newBtn, btn);
    newBtn.addEventListener('click', () => {
      document.querySelectorAll('#race-detail-tabs button').forEach(b => b.classList.remove('active'));
      newBtn.classList.add('active');
      currentTab = newBtn.dataset.tab;
      renderTab();
    });
  });
}

function renderTab() {
  const content = $('#race-detail-content');
  if (!raceDataCache) return;
  stopTelemetry();
  stopTrack();

  switch (currentTab) {
    case 'results': renderResults(content); break;
    case 'grid': loadAndRenderStartingGrid(content); break;
    case 'gaps': loadAndRenderGaps(content); break;
    case 'laptimes': loadAndRenderLapTimes(content); break;
    case 'telemetry': loadAndRenderTelemetry(content); break;
    case 'track':
      raceDataCache.track = raceDataCache.track || {};
      renderTrack(content, { circuit: raceDataCache.meetingInfo.circuit_key, name: raceDataCache.meetingInfo.circuit_short_name, state: raceDataCache.track, driverMap: raceDataCache.driverMap,
        sessions: Object.values(raceDataCache.sessions || {}).map(s => ({ key: s.session_key, name: s.session_name, results: s.results })) });
      break;
    case 'positions': loadAndRenderPositions(content); break;
    case 'strategy': loadAndRenderStrategy(content); break;
    case 'overtakes': loadAndRenderOvertakes(content); break;
    case 'incidents': loadAndRenderIncidents(content); break;
    default: renderResults(content);
  }
}

function renderResults(container) {
  const { order, driverMap, laps, overtakes, pits } = raceDataCache;
  const sessionType = raceDataCache.currentSessionType;
  const isRace = isRaceSession(sessionType);

  // For non-race sessions, try to build order from laps if not set
  if (!isRace && (!order || order.length === 0) && laps && laps.length > 0) {
    raceDataCache.order = buildQualifyingOrder(laps, driverMap, sessionType);
    return renderResults(container); // Re-enter with populated order
  }

  if (!order || order.length === 0) {
    const sessionLabel = SESSION_LABELS[sessionType] || sessionType;
    if (!raceDataCache.resultsLoaded) { // practice results are worked out from laps, which arrive later
      container.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
      return;
    }

    container.innerHTML = `<div class="no-data"><div class="no-data-icon"><i class="ic ic-car" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div><div class="no-data-text">No results for ${sessionLabel}</div></div>`;
    return;
  }

  if (isRace) {
    renderRaceResults(container);
  } else {
    renderSessionResults(container);
  }
}

/**
 * Render race/sprint results with full columns (Laps, Pts, Status, etc.)
 */
function renderRaceResults(container) {
  const { order, driverMap, laps, overtakes, pits } = raceDataCache;
  const gridMap = computeStartingGridMap();

  // 1. Calculate and correct driver lap counts using max lap number and backwards propagation
  const computedLapCounts = new Map();
  let maxSessionLap = 0;
  if (laps && laps.length > 0) {
    for (const { driver_number, status } of order) {
      if (status === 'DNS') {
        computedLapCounts.set(driver_number, 0);
      } else {
        const driverLaps = laps.filter(l => l.driver_number === driver_number);
        const maxLap = driverLaps.length > 0 ? Math.max(...driverLaps.map(l => l.lap_number || 0).filter(n => !isNaN(n))) : 0;
        computedLapCounts.set(driver_number, maxLap);
        if (maxLap > maxSessionLap) {
          maxSessionLap = maxLap;
        }
      }
    }

    const validOrder = order.filter(o => o.status !== 'DNS' && o.status !== 'DSQ');
    for (let i = validOrder.length - 2; i >= 0; i--) {
      const currentDriver = validOrder[i].driver_number;
      const nextDriver = validOrder[i + 1].driver_number;
      const currentLap = computedLapCounts.get(currentDriver) || 0;
      const nextLap = computedLapCounts.get(nextDriver) || 0;
      computedLapCounts.set(currentDriver, Math.max(currentLap, nextLap));
    }
  }

  // Find fastest lap + lap number
  let fastestLap = Infinity;
  let fastestLapDriver = null;
  let fastestLapNum = null;
  if (laps) {
    for (const lap of laps) {
      if (lap.lap_duration && !lap.is_pit_out_lap && lap.lap_number > 2 && lap.lap_duration < fastestLap) {
        fastestLap = lap.lap_duration;
        fastestLapDriver = lap.driver_number;
        fastestLapNum = lap.lap_number;
      }
    }
  }

  // Compute Biggest Mover & Attrition
  let biggestMoverDn = null;
  let biggestGain = 0;
  let biggestMoverStart = null;
  let biggestMoverEnd = null;
  let starters = 0;
  let classified = 0;
  let retirements = 0;

  for (const { driver_number, position, status } of order) {
    if (status !== 'DNS') {
      starters++;
      if (status === 'FINISHED') classified++;
      else if (status === 'DNF' || status === 'DSQ') retirements++;
    }
    if (status === 'FINISHED' && typeof position === 'number' && gridMap.has(driver_number)) {
      const gPos = gridMap.get(driver_number);
      const gain = gPos - position;
      if (gain > biggestGain) {
        biggestGain = gain;
        biggestMoverDn = driver_number;
        biggestMoverStart = gPos;
        biggestMoverEnd = position;
      }
    }
  }

  const totalLaps = laps ? maxSessionLap : '…';
  // An empty list means nobody recorded it, not that it didn't happen. Only a sprint can go without a stop.
  const oldRace = getHistoricalDetail(raceDataCache.sessionKey);
  const noPassData = overtakes?.length === 0;
  const noPitData = pits?.length === 0 && (Boolean(oldRace) || raceDataCache.currentSessionType !== 'Sprint');
  const leaderChanges = overtakes ? overtakes.filter(o => o.position === 1).length : '…';
  const overtakesCount = noPassData ? '—' : overtakes ? overtakes.length : '…';
  const overtakesSub = noPassData ? 'Not recorded' : `${leaderChanges} Lead Change${leaderChanges === 1 ? '' : 's'}`;
  const flDriverObj = fastestLapDriver ? driverMap.get(fastestLapDriver) : null;
  const fastestLapTimeStr = fastestLap < Infinity ? formatLapTime(fastestLap) : laps ? '—' : '…';
  const flSubStr = flDriverObj ? `${flDriverObj.name_acronym}${fastestLapNum ? ` • L${fastestLapNum}` : ''}` : 'Session Best';
  const moverObj = biggestMoverDn ? driverMap.get(biggestMoverDn) : null;
  const moverVal = moverObj && biggestGain > 0 ? `${moverObj.name_acronym} +${biggestGain}` : '—';
  const moverSub = moverObj && biggestGain > 0 ? `P${biggestMoverStart} → P${biggestMoverEnd}` : 'Grid vs Flag';
  const totalStops = noPitData ? '—' : pits ? pits.length : '…';
  const avgStops = noPitData ? 'Not recorded' : (pits && starters > 0) ? `${(pits.length / starters).toFixed(1)} avg/car` : 'Pit Lane';
  const hasGrid = gridMap.size > 0;

  let html = `
    <div class="rd-telemetry-kpi-grid">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-flag" aria-hidden="true"></i> Distance</div>
        <div class="rd-kpi-val">${totalLaps} <span>Laps</span></div>
        <div class="rd-kpi-sub">${classified}/${starters} Classified${retirements > 0 ? ` • ${retirements} Ret` : ''}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-overtake" aria-hidden="true"></i> Overtakes</div>
        <div class="rd-kpi-val">${overtakesCount}</div>
        <div class="rd-kpi-sub">${overtakesSub}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-stopwatch" aria-hidden="true"></i> Fastest Lap</div>
        <div class="rd-kpi-val mono" style="color:#c084fc;">${fastestLapTimeStr}</div>
        <div class="rd-kpi-sub">${flSubStr}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-overtake" aria-hidden="true"></i> Biggest Mover</div>
        <div class="rd-kpi-val" style="color:${biggestGain > 0 ? '#39b54a' : 'var(--text-primary)'};">${moverVal}</div>
        <div class="rd-kpi-sub">${moverSub}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-wrench" aria-hidden="true"></i> Pit Stops</div>
        <div class="rd-kpi-val">${totalStops}</div>
        <div class="rd-kpi-sub">${avgStops}</div>
      </div>
    </div>
  `;

  html += `
    <div style="overflow-x:auto;">
    <table class="results-table">
      <thead>
        <tr>
          <th>Pos</th>
          <th>Driver</th>
          <th>Team</th>
          ${hasGrid ? '<th style="text-align:center;" title="Starting Grid &amp; Positions Gained/Lost">Grid / +/-</th>' : ''}
          <th>Laps</th>
          <th>Best Lap</th>
          <th>Pts</th>
          <th style="text-align:center;">Status</th>
        </tr>
      </thead>
      <tbody>
  `;

  const latestIntervals = new Map();
  if (raceDataCache.intervals && raceDataCache.intervals.length > 0) {
    for (const entry of raceDataCache.intervals) {
      const dn = entry.driver_number;
      const current = latestIntervals.get(dn);
      if (!current || new Date(entry.date) > new Date(current.date)) {
        latestIntervals.set(dn, entry);
      }
    }
  }

  for (const { driver_number, position, status, points } of order) {
    const d = driverMap.get(driver_number) || { name_acronym: `#${driver_number}`, team_name: '?', team_colour: '666', full_name: `Driver #${driver_number}`, headshot_url: '' };
    const teamColor = getTeamColor(d.team_colour);
    const { isFavD, isFavT } = isDriverOrTeamFavorite(d);

    const isDNS = status === 'DNS';
    const isDSQ = status === 'DSQ';
    const isDNF = status === 'DNF';

    const displayPos = isDNS ? 'DNS' : isDSQ ? 'DSQ' : position;
    const posClass = (isDNS || isDSQ) ? 'dns-badge' : (position <= 3 ? `p${position}` : '');

    const driverLaps = laps ? laps.filter(l => l.driver_number === driver_number && l.lap_duration && !l.is_pit_out_lap && l.lap_number > 2) : [];
    const bestLap = driverLaps.length > 0 ? Math.min(...driverLaps.map(l => l.lap_duration)) : null;
    const isFastest = laps ? driver_number === fastestLapDriver : false;
    const driverLapCount = laps ? (computedLapCounts.get(driver_number) ?? 0) : '…';
    const driverPits = pits ? pits.filter(p => p.driver_number === driver_number) : null;
    const isSprintSession = raceDataCache.currentSessionType === 'Sprint';
    const awardFastestLap = !isSprintSession && raceDataCache.meetingInfo.year >= 2019 && raceDataCache.meetingInfo.year < 2025;
    let pts = points !== undefined
      ? points
      : ((isDSQ || isDNS) ? 0 : getPointsForPosition(position, isSprintSession));
    if (points === undefined) {
      if (awardFastestLap && isFastest && position <= 10 && status === 'FINISHED') {
        pts += 1;
      }
    }

    // Grid / +/- badge
    let gridCellHtml = '';
    if (hasGrid) {
      const gPos = gridMap.get(driver_number);
      if (!gPos || isDNS) {
        gridCellHtml = `<td style="text-align:center;color:var(--text-muted);font-size:0.76rem;">—</td>`;
      } else {
        const diff = (!isDNF && !isDSQ && typeof position === 'number') ? (gPos - position) : 0;
        let deltaHtml = '<span class="rd-pos-delta neutral">0</span>';
        if (!isDNF && !isDSQ) {
          if (diff > 0) deltaHtml = `<span class="rd-pos-delta up">▲${diff}</span>`;
          else if (diff < 0) deltaHtml = `<span class="rd-pos-delta down">▼${Math.abs(diff)}</span>`;
        } else {
          deltaHtml = '';
        }
        gridCellHtml = `<td style="text-align:center;white-space:nowrap;"><span class="mono" style="font-size:0.75rem;color:var(--text-muted);">P${gPos}</span> ${deltaHtml}</td>`;
      }
    }

    const stops = driverPits?.length;
    const stopsText = `<span style="color:var(--text-secondary);font-size:0.75rem;">${noPitData ? '—' : !driverPits ? '…' : `${stops} Stop${stops !== 1 ? 's' : ''}`}</span>`;
    let statusText = '—';
    if (isDNS) {
      statusText = '<span style="color:var(--text-muted);background:rgba(255,255,255,0.05);border:1px dashed var(--border-subtle);padding:2px 8px;border-radius:100px;font-size:0.74rem;font-weight:700;">DNS</span>';
    } else if (isDSQ) {
      statusText = '<span style="color:var(--f1-red);background:rgba(239,68,68,0.1);border:1px solid var(--f1-red);padding:2px 8px;border-radius:100px;font-size:0.74rem;font-weight:700;">DSQ</span>';
    } else if (isDNF) {
      statusText = '<span style="color:#f87171;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.2);padding:2px 8px;border-radius:100px;font-size:0.74rem;font-weight:700;">DNF</span>';
    } else {
      if (position === 1) {
        statusText = '<span style="color:#ffd700;font-size:0.75rem;font-weight:700;">Winner</span>';
      } else {
        const entry = latestIntervals.get(driver_number);
        const maxLaps = laps ? maxSessionLap : 0;
        const lapsDiff = maxLaps - driverLapCount;

        if (laps && lapsDiff > 0 && lapsDiff < 10) {
          statusText = `<span style="color:var(--text-secondary);font-size:0.74rem;font-weight:600;">+${lapsDiff} Lap${lapsDiff > 1 ? 's' : ''}</span>`;
        } else if (entry && entry.gap_to_leader != null) {
          const gapVal = parseFloat(entry.gap_to_leader);
          if (!isNaN(gapVal)) {
            statusText = `<span style="color:var(--text-secondary);font-size:0.75rem;font-family:'Archivo', sans-serif;">+${gapVal.toFixed(3)}s</span>`;
          } else {
            statusText = stopsText;
          }
        } else {
          statusText = stopsText;
        }
      }
    }

    const isMover = driver_number === biggestMoverDn && biggestGain >= 3;
    const rowFavClass = isFavD ? 'fav-pinned-row' : (isFavT ? 'fav-team-member-row' : '');

    html += `
      <tr class="clickable-driver-row ${rowFavClass}" data-driver-number="${driver_number}" style="cursor:pointer;" tabindex="0" title="Open this driver's race">
        <td><span class="position-badge ${posClass}">${displayPos}</span></td>
        <td>
          <div class="driver-cell">
            <div class="team-color-bar" style="background:${teamColor}"></div>
            <img class="driver-headshot" src="${photoAt(d.headshot_url, 38)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide" style="width:32px;height:32px;">
            <div class="driver-info">
              <div class="driver-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span>${d.full_name || d.name_acronym}</span>
                ${isFavD ? '<i class="ic ic-starred fav-inline-star" title="Pinned Favorite Driver" role="img" aria-label="Pinned Favorite Driver"></i>' : ''}
                ${isMover ? `<span class="rd-mover-pill" title="Biggest Mover (+${biggestGain} positions)"><i class="ic ic-up" aria-hidden="true"></i> +${biggestGain}</span>` : ''}
              </div>
            </div>
          </div>
        </td>
        <td style="color:var(--text-muted);font-size:0.8rem;">${d.team_name}${isFavT && !isFavD ? ' <i class="ic ic-starred fav-inline-star" style="opacity:0.7;font-size:0.74rem;" title="Pinned Favorite Team" role="img" aria-label="Pinned Favorite Team"></i>' : ''}</td>
        ${gridCellHtml}
        <td class="mono" style="font-size:0.8rem;">${driverLapCount}</td>
        <td class="mono ${isFastest ? 'fastest-lap' : ''}" style="font-size:0.8rem;">${isDNS ? '—' : (bestLap ? formatLapTime(bestLap) : laps ? '—' : '…')} ${isFastest ? '<span class="best-dot" role="img" aria-label="Fastest lap" title="Fastest lap"></span>' : ''}</td>
        <td class="points-cell" style="color:${pts > 0 ? 'var(--text-primary)' : 'var(--text-muted)'}">${pts || '—'}${awardFastestLap && isFastest && position <= 10 ? '<span style="color:#a855f7;font-size:0.74rem;margin-left:4px;" title="Includes +1 fastest lap bonus">+1</span>' : ''}</td>
        <td style="text-align:center;">${statusText}</td>
      </tr>
    `;
  }

  html += '</tbody></table></div>';
  container.innerHTML = html;

  bindDriverRowClicks(container);
}

/**
 * Render qualifying/practice session results — ranked by best lap time with segment highlights & knockout zones
 */
function renderSessionResults(container) {
  const { order, driverMap, laps } = raceDataCache;
  const sessionType = raceDataCache.currentSessionType;
  const sessionLabel = SESSION_LABELS[sessionType] || sessionType;
  const isQuali = isQualifyingSession(sessionType);

  const driverBestLaps = new Map();
  const driverLapCounts = new Map();
  if (laps && laps.length > 0) {
    for (const lap of laps) {
      const dn = lap.driver_number;
      driverLapCounts.set(dn, (driverLapCounts.get(dn) || 0) + 1);
      if (!lap.lap_duration || lap.lap_duration <= 0) continue;
      const current = driverBestLaps.get(dn);
      if (!current || lap.lap_duration < current) {
        driverBestLaps.set(dn, lap.lap_duration);
      }
    }
  }

  // Segment fastest times for Q1, Q2, Q3 purple highlights
  let bestQ1 = Infinity, bestQ2 = Infinity, bestQ3 = Infinity;
  const q3TimedEntries = [];
  if (isQuali) {
    for (const entry of order) {
      if (entry.q1 && entry.q1 < bestQ1) bestQ1 = entry.q1;
      if (entry.q2 && entry.q2 < bestQ2) bestQ2 = entry.q2;
      if (entry.q3 && entry.q3 < bestQ3) bestQ3 = entry.q3;
      if (entry.q3 && entry.q3 > 0) q3TimedEntries.push(entry.q3);
    }
    q3TimedEntries.sort((a, b) => a - b);
  }

  const p1Best = isQuali
    ? (order[0]?.q3 || (bestQ3 < Infinity ? bestQ3 : (order[0]?.bestLap || null)))
    : (order.length > 0 && order[0].bestLap ? order[0].bestLap : (driverBestLaps.size > 0 ? Math.min(...driverBestLaps.values()) : null));
  const p1Driver = order.length > 0 ? driverMap.get(order[0].driver_number) : null;

  // Mileage leader & Top-10 spread
  let mostLapsDn = null;
  let mostLapsVal = 0;
  for (const entry of order) {
    const lc = entry.lapCount || driverLapCounts.get(entry.driver_number) || 0;
    if (lc > mostLapsVal) {
      mostLapsVal = lc;
      mostLapsDn = entry.driver_number;
    }
  }
  const { q3Cutoff, q2Cutoff } = resolveQualifyingCutoffs(order, driverMap, laps);
  const mileageDriver = mostLapsDn ? driverMap.get(mostLapsDn) : null;

  let top10Spread = '—';
  let top10SpreadSub = `P1 to P${Math.min(q3Cutoff, order.length)} Margin`;
  if (isQuali && q3TimedEntries.length >= 2) {
    const slowestQ3 = q3TimedEntries[q3TimedEntries.length - 1];
    top10Spread = `+${(slowestQ3 - q3TimedEntries[0]).toFixed(3)}s`;
    top10SpreadSub = q3TimedEntries.length < q3Cutoff
      ? `Q3 P1 to P${q3TimedEntries.length} (${q3Cutoff - q3TimedEntries.length} No Time)`
      : `Q3 P1 to P${q3Cutoff} Margin`;
  } else {
    const pCutoffEntry = order[Math.min(q3Cutoff - 1, order.length - 1)];
    const pCutoffTime = pCutoffEntry ? (pCutoffEntry.bestLap || driverBestLaps.get(pCutoffEntry.driver_number)) : null;
    if (p1Best && pCutoffTime && pCutoffTime >= p1Best) {
      top10Spread = `+${(pCutoffTime - p1Best).toFixed(3)}s`;
    }
  }
  const cutoff107 = (isQuali && bestQ1 < Infinity) ? formatLapTime(bestQ1 * 1.07) : null;

  const driverCount = order.length;
  const totalLaps = laps ? laps.length : '…';
  const bestTimeStr = p1Best ? formatLapTime(p1Best) : '…';

  let html = `
    <div class="rd-telemetry-kpi-grid">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-stopwatch" aria-hidden="true"></i> ${isQuali ? 'Pole / P1 Time' : 'Session Best'}</div>
        <div class="rd-kpi-val mono" style="color:#c084fc;">${bestTimeStr}</div>
        <div class="rd-kpi-sub">${p1Driver ? p1Driver.name_acronym : sessionLabel}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gaps" aria-hidden="true"></i> Top-${q3Cutoff} Spread</div>
        <div class="rd-kpi-val mono">${top10Spread}</div>
        <div class="rd-kpi-sub">${top10SpreadSub}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-road" aria-hidden="true"></i> Total Mileage</div>
        <div class="rd-kpi-val">${totalLaps} <span>Laps</span></div>
        <div class="rd-kpi-sub">${mileageDriver ? `Most: ${mileageDriver.name_acronym} (${mostLapsVal}L)` : `${driverCount} Cars`}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-speed" aria-hidden="true"></i> ${isQuali ? 'Knockout Cutoffs' : 'Classification'}</div>
        <div class="rd-kpi-val mono">${isQuali ? `Top ${q2Cutoff} / Top ${q3Cutoff}` : `${driverCount} Cars`}</div>
        <div class="rd-kpi-sub">${cutoff107 ? `107% Q1: ${cutoff107}` : `${sessionLabel} Session`}</div>
      </div>
    </div>
  `;

  let headersHtml = '';
  if (isQuali) {
    headersHtml = `
      <tr>
        <th>Pos</th>
        <th>Driver</th>
        <th>Team</th>
        <th>Q1</th>
        <th>Q2</th>
        <th>Q3</th>
        <th style="text-align:center;">Gap</th>
        <th>Laps</th>
      </tr>
    `;
  } else {
    headersHtml = `
      <tr>
        <th>Pos</th>
        <th>Driver</th>
        <th>Team</th>
        <th>Best Lap</th>
        <th style="text-align:center;">Gap</th>
        <th>Laps</th>
      </tr>
    `;
  }

  html += `
    <div style="overflow-x:auto;">
    <table class="results-table">
      <thead>
        ${headersHtml}
      </thead>
      <tbody>
  `;

  for (let idx = 0; idx < order.length; idx++) {
    const entry = order[idx];
    const { driver_number, status } = entry;
    const position = typeof entry.position === 'number' ? entry.position : (idx + 1);
    const d = driverMap.get(driver_number) || { name_acronym: `#${driver_number}`, team_name: '?', team_colour: '666', full_name: `Driver #${driver_number}`, headshot_url: '' };
    const teamColor = getTeamColor(d.team_colour);
    const { isFavD, isFavT } = isDriverOrTeamFavorite(d);
    const rowFavClass = isFavD ? 'fav-pinned-row' : (isFavT ? 'fav-team-member-row' : '');

    const isDNS = status === 'DNS';
    const displayPos = isDNS ? 'DNS' : position;
    const posClass = isDNS ? 'dns-badge' : (position <= 3 ? `p${position}` : '');
    const lapCount = entry.lapCount || driverLapCounts.get(driver_number) || 0;

    let rowContent = '';
    if (isQuali) {
      const stageInfo = getDriverQualiStage(entry, position, q3Cutoff, q2Cutoff);
      const q1Purp = entry.q1 && entry.q1 === bestQ1;
      const q2Purp = entry.q2 && entry.q2 === bestQ2;
      const q3Purp = entry.q3 && entry.q3 === bestQ3;

      const noTimeBadge = (segLabel) =>
        `<span class="quali-no-time-pill" title="Reached ${segLabel} but set no lap time">NO TIME</span>`;

      const q1Str = entry.q1
        ? `<span style="${q1Purp ? 'color:#c084fc;font-weight:800;' : ''}">${formatLapTime(entry.q1)}${q1Purp ? ' <span class="best-dot"></span>' : ''}</span>`
        : (isDNS ? '<span class="quali-no-time-pill">DNS</span>' : '<span class="quali-no-time-pill">NO TIME</span>');

      const q2Str = entry.q2
        ? `<span style="${q2Purp ? 'color:#c084fc;font-weight:800;' : ''}">${formatLapTime(entry.q2)}${q2Purp ? ' <span class="best-dot"></span>' : ''}</span>`
        : (stageInfo.reachedQ2 ? noTimeBadge('Q2') : '<span style="color:var(--text-muted);">—</span>');

      const q3Str = entry.q3
        ? `<span style="${q3Purp ? 'color:#c084fc;font-weight:800;' : ''}">${formatLapTime(entry.q3)}${q3Purp ? ' <span class="best-dot"></span>' : ''}</span>`
        : (stageInfo.reachedQ3 ? noTimeBadge('Q3') : '<span style="color:var(--text-muted);">—</span>');

      const poleRef = bestQ3 < Infinity ? bestQ3 : p1Best;
      let qGapHtml = '<span style="color:var(--text-muted);">—</span>';

      if (position === 1 && (entry.q3 || entry.q2 || entry.q1)) {
        qGapHtml = '<span style="color:#ffd700;font-size:0.74rem;font-weight:800;">POLE</span>';
      } else if (stageInfo.reachedQ3) {
        if (entry.q3 && poleRef && entry.q3 >= poleRef) {
          const delta = entry.q3 - poleRef;
          const pct = Math.min(100, Math.max(4, (delta / 1.8) * 100));
          qGapHtml = `
            <div class="inline-gap-cell">
              <span class="mono" style="font-size:0.75rem;color:var(--text-secondary);">+${delta.toFixed(3)}s</span>
              <div class="inline-gap-track"><div class="inline-gap-fill" style="width:${pct.toFixed(1)}%;background:${teamColor};"></div></div>
            </div>
          `;
        } else {
          // Advanced to Q3, but did not set a timed lap in Q3
          qGapHtml = `
            <div class="inline-gap-cell" title="Reached Q3 but set no lap time">
              <span class="quali-no-time-pill q3">NO TIME (Q3)</span>
            </div>
          `;
        }
      } else if (stageInfo.reachedQ2) {
        if (entry.q2) {
          const segRef = bestQ2 < Infinity ? bestQ2 : poleRef;
          const delta = (segRef && entry.q2 >= segRef) ? (entry.q2 - segRef) : null;
          const pct = delta !== null ? Math.min(100, Math.max(4, (delta / 2.2) * 100)) : 0;
          qGapHtml = `
            <div class="inline-gap-cell" title="${delta !== null ? `+${delta.toFixed(3)}s to Q2 P1` : 'Eliminated in Q2'}">
              <span class="mono" style="font-size:0.74rem;color:var(--text-muted);">${delta !== null ? `+${delta.toFixed(3)}s` : ''} <span style="opacity:0.75;font-size:0.74rem;">(OUT Q2)</span></span>
              ${delta !== null ? `<div class="inline-gap-track"><div class="inline-gap-fill" style="width:${pct.toFixed(1)}%;background:${teamColor};opacity:0.65;"></div></div>` : ''}
            </div>
          `;
        } else {
          // Advanced to Q2 from Q1, but did not set a timed lap in Q2!
          qGapHtml = `
            <div class="inline-gap-cell" title="Reached Q2 but set no lap time">
              <span class="quali-no-time-pill q2">NO TIME (OUT Q2)</span>
            </div>
          `;
        }
      } else {
        // Eliminated in Q1
        if (entry.q1) {
          const segRef = bestQ1 < Infinity ? bestQ1 : poleRef;
          const delta = (segRef && entry.q1 >= segRef) ? (entry.q1 - segRef) : null;
          const pct = delta !== null ? Math.min(100, Math.max(4, (delta / 2.5) * 100)) : 0;
          qGapHtml = `
            <div class="inline-gap-cell" title="${delta !== null ? `+${delta.toFixed(3)}s to Q1 P1` : 'Eliminated in Q1'}">
              <span class="mono" style="font-size:0.74rem;color:var(--text-muted);">${delta !== null ? `+${delta.toFixed(3)}s` : ''} <span style="opacity:0.75;font-size:0.74rem;">(OUT Q1)</span></span>
              ${delta !== null ? `<div class="inline-gap-track"><div class="inline-gap-fill" style="width:${pct.toFixed(1)}%;background:${teamColor};opacity:0.55;"></div></div>` : ''}
            </div>
          `;
        } else {
          qGapHtml = `
            <div class="inline-gap-cell" title="Out in Q1 without a lap time">
              <span class="quali-no-time-pill q1">${isDNS ? 'DNS (OUT Q1)' : 'NO TIME (OUT Q1)'}</span>
            </div>
          `;
        }
      }

      rowContent = `
        <td class="mono" style="font-size:0.8rem;">${q1Str}</td>
        <td class="mono" style="font-size:0.8rem;">${q2Str}</td>
        <td class="mono" style="font-size:0.8rem;">${q3Str}</td>
        <td style="text-align:center;min-width:130px;">${qGapHtml}</td>
      `;
    } else {
      const bestLap = entry.bestLap || driverBestLaps.get(driver_number);
      const isFastest = position === 1;
      let gapText = '<span style="color:var(--text-muted);">—</span>';
      if (position === 1 && bestLap) {
        gapText = '<span style="color:#ffd700;font-size:0.74rem;font-weight:700;">P1</span>';
      } else if (bestLap && p1Best) {
        const delta = bestLap - p1Best;
        const pct = Math.min(100, Math.max(4, (delta / 2.5) * 100));
        gapText = `
          <div class="inline-gap-cell">
            <span style="color:var(--text-secondary);font-size:0.8rem;font-family:'Archivo', sans-serif;">+${delta.toFixed(3)}s</span>
            <div class="inline-gap-track"><div class="inline-gap-fill" style="width:${pct.toFixed(1)}%;background:${teamColor};"></div></div>
          </div>
        `;
      }

      rowContent = `
        <td class="mono ${isFastest ? 'fastest-lap' : ''}" style="font-size:0.8rem;">${bestLap ? formatLapTime(bestLap) : '—'} ${isFastest ? '<span class="best-dot" role="img" aria-label="Fastest" title="Fastest"></span>' : ''}</td>
        <td style="text-align:center;min-width:125px;">${gapText}</td>
      `;
    }

    html += `
      <tr class="clickable-driver-row ${rowFavClass}" data-driver-number="${driver_number}" style="cursor:pointer;" title="Open this driver's session">
        <td><span class="position-badge ${posClass}">${displayPos}</span></td>
        <td>
          <div class="driver-cell">
            <div class="team-color-bar" style="background:${teamColor}"></div>
            <img class="driver-headshot" src="${photoAt(d.headshot_url, 38)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide" style="width:32px;height:32px;">
            <div class="driver-info">
              <div class="driver-name" style="display:flex;align-items:center;gap:6px;">
                <span>${d.full_name || d.name_acronym}</span>
                ${isFavD ? '<i class="ic ic-starred fav-inline-star" title="Pinned Favorite Driver" role="img" aria-label="Pinned Favorite Driver"></i>' : ''}
              </div>
            </div>
          </div>
        </td>
        <td style="color:var(--text-muted);font-size:0.8rem;">${d.team_name}</td>
        ${rowContent}
        <td class="mono" style="font-size:0.8rem;color:var(--text-muted);">${lapCount}</td>
      </tr>
    `;

    const rowRank = idx + 1;
    if (isQuali && order.length > q3Cutoff && (rowRank === q3Cutoff || (order.length > q2Cutoff && rowRank === q2Cutoff))) {
      const label = rowRank === q3Cutoff
        ? `Top ${q3Cutoff} go to Q3`
        : `Top ${q2Cutoff} go to Q2`;
      html += `<tr class="quali-cutoff-row"><td colspan="8"><span>${label}</span></td></tr>`;
    }
  }

  html += '</tbody></table></div>';
  container.innerHTML = html;

  bindDriverRowClicks(container);
}

/**
 * Bind driver row click events for deep-dive modal
 */
function bindDriverRowClicks(container) {
  const rows = container.querySelectorAll('.clickable-driver-row');
  rows.forEach(row => {
    row.addEventListener('click', () => {
      const dn = parseInt(row.dataset.driverNumber, 10);
      showRaceDriverDetail(dn);
    });
  });
}


// ── Lazy-Load Tab Wrappers ──

async function loadAndRenderStartingGrid(container) {
  const view = snapshotView();
  if (raceDataCache.startingGrid !== null) {
    renderStartingGrid(container);
    return;
  }
  container.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const [startingGrid, laps] = await Promise.all([
      fetchStartingGridForCurrentSession(),
      raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)).catch(() => [])
    ]);
    if (!isStillOpen(view)) return;
    raceDataCache.startingGrid = startingGrid || [];
    if (!raceDataCache.laps && laps) raceDataCache.laps = laps;
    renderStartingGrid(container);
  } catch (e) {
    console.warn('[Starting Grid] Failed to load starting grid:', e);
    if (!isStillOpen(view)) return;
    raceDataCache.startingGrid = [];
    renderStartingGrid(container);
  }
}

function renderStartingGrid(container) {
  if (!raceDataCache) return;
  const { sessions, currentSessionType, driverMap, startingGrid, laps } = raceDataCache;
  const isSprintMode = currentSessionType === 'Sprint' || currentSessionType === 'Sprint Qualifying' || currentSessionType === 'Sprint Shootout';
  const raceLabel = isSprintMode ? 'Sprint' : 'Grand Prix';
  const qualiLabel = isSprintMode ? 'Sprint Qualifying' : 'Qualifying';

  const raceSess = isSprintMode ? sessions?.['Sprint'] : sessions?.['Race'];
  const qualiSess = isSprintMode
    ? (sessions?.['Sprint Qualifying'] || sessions?.['Sprint Shootout'])
    : sessions?.['Qualifying'];

  // Gather Qualifying order (either from compiled qualiSess, or currentSessionType if viewing Quali)
  let qualiOrder = [];
  if (qualiSess && Array.isArray(qualiSess.results) && qualiSess.results.length > 0) {
    qualiOrder = qualiSess.results;
  } else if (isQualifyingSession(currentSessionType) && Array.isArray(raceDataCache.order) && raceDataCache.order.length > 0) {
    qualiOrder = raceDataCache.order;
  } else if (isQualifyingSession(currentSessionType) && Array.isArray(laps) && laps.length > 0) {
    qualiOrder = buildQualifyingOrder(laps, driverMap, currentSessionType);
  }

  // Gather Race/Sprint finishing order
  let raceOrder = [];
  if (raceSess && Array.isArray(raceSess.results) && raceSess.results.length > 0) {
    raceOrder = raceSess.results;
  } else if (isRaceSession(currentSessionType) && Array.isArray(raceDataCache.order) && raceDataCache.order.length > 0) {
    raceOrder = raceDataCache.order;
  }

  // Build lookup maps (with acronym bridge in case driver_number differed or driverMap needs cross-session lookup)
  const qualiByDriver = new Map();
  const qualiDriversList = qualiSess?.drivers || [];
  for (const q of qualiOrder) {
    if (!q || q.driver_number == null) continue;
    qualiByDriver.set(Number(q.driver_number), q);
    const qDrv = qualiDriversList.find(d => Number(d.driver_number) === Number(q.driver_number));
    if (qDrv?.name_acronym && driverMap) {
      for (const [dn, rDrv] of driverMap.entries()) {
        if (rDrv.name_acronym === qDrv.name_acronym && !qualiByDriver.has(Number(dn))) {
          qualiByDriver.set(Number(dn), q);
        }
      }
    }
  }

  const finishByDriver = new Map();
  for (const r of raceOrder) {
    if (r && r.driver_number != null) {
      finishByDriver.set(Number(r.driver_number), r);
    }
  }

  const hasOfficialGrid = Array.isArray(startingGrid) && startingGrid.length > 0;
  let gridSourceLabel = 'Starting Grid';
  let isProvisional = false;

  // Build unified grid entries list
  const gridEntries = [];
  const seenDrivers = new Set();

  if (hasOfficialGrid) {
    const srcTag = startingGrid[0]?.source;
    gridSourceLabel = srcTag === 'fia_ergast'
      ? 'Starting grid, penalties included'
      : 'Starting grid, penalties included';

    for (const sg of startingGrid) {
      const dn = Number(sg.driver_number);
      seenDrivers.add(dn);
      const qEntry = qualiByDriver.get(dn) || null;
      const fEntry = finishByDriver.get(dn) || null;
      const qPos = (qEntry && typeof qEntry.position === 'number' && qEntry.status !== 'DNS') ? qEntry.position : null;
      const gPos = (typeof sg.position === 'number' && sg.position > 0 && !sg.is_pit_lane) ? sg.position : null;
      const isPitLane = Boolean(sg.is_pit_lane || gPos === null);
      const lapTime = sg.lap_duration || qEntry?.bestLap || qEntry?.q3 || qEntry?.q2 || qEntry?.q1 || null;

      // gridDelta: positive = promoted on grid (e.g. Quali P5 -> Grid P3 = +2); negative = penalized/dropped (e.g. Quali P2 -> Grid P7 = -5)
      let gridDelta = null;
      if (qPos !== null && gPos !== null) {
        gridDelta = qPos - gPos;
      }

      gridEntries.push({
        driver_number: dn,
        gridPos: gPos,
        isPitLane,
        qualiPos: qPos,
        gridDelta,
        lapTime,
        finishPos: (fEntry && typeof fEntry.position === 'number' && fEntry.status === 'FINISHED') ? fEntry.position : null,
        finishStatus: fEntry?.status || null,
        finishPoints: fEntry?.points || 0
      });
    }

    // Check if any driver from raceOrder or qualiOrder was omitted from /starting_grid (e.g. Pit Lane start or late withdrawal)
    for (const r of raceOrder) {
      const dn = Number(r.driver_number);
      if (seenDrivers.has(dn)) continue;
      seenDrivers.add(dn);
      const qEntry = qualiByDriver.get(dn) || null;
      const qPos = (qEntry && typeof qEntry.position === 'number' && qEntry.status !== 'DNS') ? qEntry.position : null;
      gridEntries.push({
        driver_number: dn,
        gridPos: null,
        isPitLane: r.status !== 'DNS',
         isDns: r.status === 'DNS',
        qualiPos: qPos,
        gridDelta: null,
        lapTime: qEntry?.bestLap || qEntry?.q3 || qEntry?.q2 || qEntry?.q1 || null,
        finishPos: (typeof r.position === 'number' && r.status === 'FINISHED') ? r.position : null,
        finishStatus: r.status || null,
        finishPoints: r.points || 0
      });
    }
  } else if (qualiOrder.length > 0) {
    isProvisional = true;
    gridSourceLabel = `Provisional grid, based on ${qualiLabel}`;
    for (const q of qualiOrder) {
      const dn = Number(q.driver_number);
      seenDrivers.add(dn);
      const fEntry = finishByDriver.get(dn) || null;
      const gPos = (typeof q.position === 'number' && q.status !== 'DNS') ? q.position : null;
      gridEntries.push({
        driver_number: dn,
        gridPos: gPos,
        isPitLane: false,
        isDns: q.status === 'DNS',
        qualiPos: gPos,
        gridDelta: 0,
        lapTime: q.bestLap || q.q3 || q.q2 || q.q1 || null,
        finishPos: (fEntry && typeof fEntry.position === 'number' && fEntry.status === 'FINISHED') ? fEntry.position : null,
        finishStatus: fEntry?.status || null,
        finishPoints: fEntry?.points || 0
      });
    }
  }

  if (gridEntries.length === 0) {
    container.innerHTML = `
      <div class="no-data">
        <div class="no-data-icon"><i class="ic ic-grid" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div>
        <div class="no-data-text">No starting grid for this ${raceLabel} yet</div>
      </div>
    `;
    return;
  }

  // Sort: numbered grid slots ascending (1..20), followed by Pit Lane / DNS starters
  gridEntries.sort((a, b) => {
    if (a.gridPos !== null && b.gridPos === null) return -1;
    if (a.gridPos === null && b.gridPos !== null) return 1;
    if (a.gridPos !== null && b.gridPos !== null) return a.gridPos - b.gridPos;
    return (a.qualiPos || 99) - (b.qualiPos || 99);
  });

  const resolveDrv = (dn) => {
    if (driverMap && driverMap.has(dn)) return driverMap.get(dn);
    const qDrv = qualiDriversList.find(d => Number(d.driver_number) === Number(dn));
    if (qDrv) return qDrv;
    return { driver_number: dn, name_acronym: `#${dn}`, full_name: `Driver #${dn}`, team_name: '—', team_colour: '666666' };
  };

  // Compute KPI telemetry metrics
  const poleEntry = gridEntries.find(e => e.gridPos === 1) || gridEntries[0];
  const p2Entry = gridEntries.find(e => e.gridPos === 2) || null;
  const poleDrv = poleEntry ? resolveDrv(poleEntry.driver_number) : null;
  const p2Drv = p2Entry ? resolveDrv(p2Entry.driver_number) : null;
  const isFrontRowLockout = Boolean(poleDrv && p2Drv && poleDrv.team_name && poleDrv.team_name !== '—' && poleDrv.team_name === p2Drv.team_name);
  const frontRowGap = (poleEntry?.lapTime && p2Entry?.lapTime && p2Entry.lapTime >= poleEntry.lapTime)
    ? `+${(p2Entry.lapTime - poleEntry.lapTime).toFixed(3)}s`
    : null;

  const penalizedList = gridEntries.filter(e => (e.gridDelta !== null && e.gridDelta < 0) || (e.isPitLane && !e.isDns && e.qualiPos !== null));
  const promotedList = gridEntries.filter(e => e.gridDelta !== null && e.gridDelta > 0);
  const changedCount = penalizedList.length + promotedList.length;

  // Biggest Grid-to-Finish climber in Race/Sprint
  let biggestClimber = null;
  for (const e of gridEntries) {
    if (e.gridPos !== null && e.finishPos !== null) {
      const gain = e.gridPos - e.finishPos;
      if (gain > 0 && (!biggestClimber || gain > biggestClimber.gain)) {
        biggestClimber = { entry: e, drv: resolveDrv(e.driver_number), gain };
      }
    }
  }

  const viewMode = raceDataCache.gridViewMode || 'formation';
  const filterMode = raceDataCache.gridFilterMode || 'all';

  const filteredEntries = gridEntries.filter(e => {
    if (filterMode === 'changed') {
      return (e.gridDelta !== null && e.gridDelta !== 0) || (e.isPitLane && !e.isDns);
    }
    if (filterMode === 'top10') {
      return e.gridPos !== null && e.gridPos <= 10;
    }
    return true;
  });

  const penaltySummaryPills = penalizedList.slice(0, 4).map(e => {
    const d = resolveDrv(e.driver_number);
    const label = e.isPitLane ? `${d.name_acronym} (PIT)` : `${d.name_acronym} (${e.gridDelta})`;
    return `<span class="sg-mini-pill penalty">${label}</span>`;
  }).join(' ');

  let poleConversionSub = 'Race result pending';
  if (poleEntry && poleEntry.finishPos !== null) {
    poleConversionSub = poleEntry.finishPos === 1
      ? '<span style="color:#2ecc71;font-weight:700;">Won from pole</span>'
      : `Finished P${poleEntry.finishPos} (${poleEntry.finishPos > 1 ? '▼' + (poleEntry.finishPos - 1) : '—'})`;
  } else if (poleEntry && poleEntry.finishStatus && poleEntry.finishStatus !== 'FINISHED') {
    poleConversionSub = `Pole sitter: ${poleEntry.finishStatus}`;
  }

  let html = `
    <!-- Starting Grid Telemetry KPI Strip -->
    <div class="rd-telemetry-kpi-grid" style="margin-bottom: 16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-crown" style="color:#ffd700;" aria-hidden="true"></i> Pole</div>
        <div class="rd-kpi-val" style="display:flex;align-items:center;gap:6px;">
          ${poleDrv ? `${getDriverFlagImg(poleDrv.name_acronym)} <span>${poleDrv.full_name || poleDrv.name_acronym}</span>` : '—'}
        </div>
        <div class="rd-kpi-sub">${poleDrv?.team_name || ''}${poleEntry?.lapTime ? ` • <span class="mono" style="color:#a855f7;font-weight:700;">${formatLapTime(poleEntry.lapTime)}</span>` : ''}${poleEntry?.qualiPos && poleEntry.qualiPos !== 1 ? ` • <span style="color:#2ecc71;">Qualified P${poleEntry.qualiPos}</span>` : ''}</div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-grid" aria-hidden="true"></i> Second on the grid</div>
        <div class="rd-kpi-val" style="display:flex;align-items:center;gap:6px;">
          ${p2Drv ? `${getDriverFlagImg(p2Drv.name_acronym)} <span>${p2Drv.full_name || p2Drv.name_acronym}</span>` : '—'}
        </div>
        <div class="rd-kpi-sub">${isFrontRowLockout ? `<span style="color:#ffd700;font-weight:700;">${poleDrv.team_name} fills the front row</span>` : (p2Drv?.team_name || '—')}${frontRowGap ? ` • <span class="mono">${frontRowGap}</span>` : ''}</div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gavel" aria-hidden="true"></i> Penalties</div>
        <div class="rd-kpi-val">${penalizedList.length > 0 ? `${penalizedList.length} driver${penalizedList.length > 1 ? 's' : ''}` : 'None'}</div>
        <div class="rd-kpi-sub" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
          ${penalizedList.length > 0 ? penaltySummaryPills : '<span style="color:#2ecc71;">Grid matches Qualifying order</span>'}
        </div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-flag" aria-hidden="true"></i> From pole</div>
        <div class="rd-kpi-val" style="font-size:0.92rem;">${poleConversionSub}</div>
        <div class="rd-kpi-sub">${biggestClimber ? `Top Gain: <strong>${biggestClimber.drv.name_acronym}</strong> (P${biggestClimber.entry.gridPos} → P${biggestClimber.entry.finishPos}, <span style="color:#2ecc71;font-weight:700;">▲${biggestClimber.gain}</span>)` : ''}</div>
      </div>
    </div>

    <!-- Starting Grid Controls Toolbar -->
    <div class="sg-toolbar">
      <div class="sg-source-badge ${isProvisional ? 'provisional' : 'official'}">
        <i class="ic ic-${isProvisional ? 'clock' : 'shield'}" aria-hidden="true"></i>
        <span>${gridSourceLabel}</span>
      </div>

      <div class="sg-controls-right">
        <div class="sg-filter-pills" id="sg-filter-pills">
          <button type="button" class="sg-pill ${filterMode === 'all' ? 'active' : ''}" data-filter="all">All (${gridEntries.length})</button>
          <button type="button" class="sg-pill ${filterMode === 'changed' ? 'active' : ''}" data-filter="changed">
            <i class="ic ic-updown" aria-hidden="true"></i> Moved (${changedCount})
          </button>
          <button type="button" class="sg-pill ${filterMode === 'top10' ? 'active' : ''}" data-filter="top10">Top 10</button>
        </div>

        <div class="sg-view-toggle" id="sg-view-toggle">
          <button type="button" class="sg-view-btn ${viewMode === 'formation' ? 'active' : ''}" data-view="formation" title="2x2 Staggered Track Grid">
            <i class="ic ic-grid" aria-hidden="true"></i> Track Grid
          </button>
          <button type="button" class="sg-view-btn ${viewMode === 'table' ? 'active' : ''}" data-view="table" title="Compare qualifying and grid">
            <i class="ic ic-list" aria-hidden="true"></i> Table
          </button>
        </div>
      </div>
    </div>
  `;

  const formatQualiShiftBadge = (entry) => {
    if (entry.isDns) {
      return `<span class="sg-shift-badge dns">Did not start</span>`;
    }
    if (entry.isPitLane) {
      const qText = entry.qualiPos ? `Quali P${entry.qualiPos} • ` : '';
      return `<span class="sg-shift-badge penalty"><i class="ic ic-wrench" aria-hidden="true"></i> ${qText}Pit Lane Start</span>`;
    }
    if (entry.qualiPos === null) {
      return `<span class="sg-shift-badge neutral">No Quali Time</span>`;
    }
    if (entry.gridDelta < 0) {
      const drop = Math.abs(entry.gridDelta);
      return `<span class="sg-shift-badge penalty" title="Qualified P${entry.qualiPos}, moved back ${drop} place${drop > 1 ? 's' : ''} by a penalty"><i class="ic ic-down" aria-hidden="true"></i> Quali P${entry.qualiPos} (▼${drop} Penalty)</span>`;
    }
    if (entry.gridDelta > 0) {
      return `<span class="sg-shift-badge promoted" title="Qualified P${entry.qualiPos}, moved up ${entry.gridDelta} place${entry.gridDelta > 1 ? 's' : ''} because of others' penalties"><i class="ic ic-up" aria-hidden="true"></i> Quali P${entry.qualiPos} (▲${entry.gridDelta} Promoted)</span>`;
    }
    return `<span class="sg-shift-badge neutral">Quali P${entry.qualiPos} (—)</span>`;
  };

  const formatFinishOutcomeBadge = (entry) => {
    if (!entry.finishStatus && entry.finishPos === null) return '';
    if (entry.finishStatus && entry.finishStatus !== 'FINISHED') {
      return `<span class="sg-finish-pill dnf">${raceLabel}: ${entry.finishStatus}</span>`;
    }
    if (entry.finishPos !== null) {
      let deltaHtml = '';
      if (entry.gridPos !== null) {
        const diff = entry.gridPos - entry.finishPos;
        if (diff > 0) deltaHtml = ` <strong style="color:#2ecc71;">▲${diff}</strong>`;
        else if (diff < 0) deltaHtml = ` <strong style="color:var(--f1-red);">▼${Math.abs(diff)}</strong>`;
      } else if (entry.isPitLane) {
        deltaHtml = ` <strong style="color:#2ecc71;">from PIT</strong>`;
      }
      return `<span class="sg-finish-pill">Finished <strong>P${entry.finishPos}</strong>${deltaHtml}</span>`;
    }
    return '';
  };

  if (filteredEntries.length === 0) {
    html += `
      <div class="no-data" style="padding:28px;">
        <div class="no-data-text">No drivers here. The grid matches ${qualiLabel}.</div>
      </div>
    `;
  } else if (viewMode === 'formation') {
    const onGridEntries = filteredEntries.filter(e => e.gridPos !== null && !e.isPitLane);
    const pitLaneEntries = filteredEntries.filter(e => e.gridPos === null || e.isPitLane);

    // Pair into rows of 2 (Left = odd index / pole side, Right = even index / staggered side)
    const pairs = [];
    if (filterMode === 'all' || filterMode === 'top10') {
      const maxPos = onGridEntries.reduce((m, e) => Math.max(m, e.gridPos || 0), 0);
      const byGridPos = new Map(onGridEntries.map(e => [e.gridPos, e]));
      const totalRows = Math.ceil(maxPos / 2);
      for (let r = 1; r <= totalRows; r++) {
        const leftEntry = byGridPos.get(r * 2 - 1) || null;
        const rightEntry = byGridPos.get(r * 2) || null;
        if (leftEntry || rightEntry) {
          pairs.push({ rowNum: r, left: leftEntry, right: rightEntry });
        }
      }
    } else {
      // Filtered mode (e.g. Grid Shifts only): pair sequentially while keeping true gridPos numbers
      for (let i = 0; i < onGridEntries.length; i += 2) {
        const leftEntry = onGridEntries[i];
        const rightEntry = onGridEntries[i + 1] || null;
        const rowNum = Math.ceil((leftEntry.gridPos || (i + 1)) / 2);
        pairs.push({ rowNum, left: leftEntry, right: rightEntry });
      }
    }

    const renderSlotCard = (entry, side) => {
      if (!entry) {
        return `<div class="sg-slot-card empty ${side}"><span>Vacant Grid Slot</span></div>`;
      }
      const d = resolveDrv(entry.driver_number);
      const teamColor = getTeamColor(d.team_colour);
      const { isFavD, isFavT } = isDriverOrTeamFavorite(d);
      const favClass = isFavD ? 'fav-driver-row' : (isFavT ? 'fav-team-row' : '');
      const isPole = entry.gridPos === 1;
      const gapToPole = (!isPole && poleEntry?.lapTime && entry.lapTime && entry.lapTime >= poleEntry.lapTime)
        ? `+${(entry.lapTime - poleEntry.lapTime).toFixed(3)}s`
        : '';

      return `
        <div class="sg-slot-card ${side} ${isPole ? 'is-pole' : ''} ${entry.gridDelta < 0 ? 'has-penalty' : ''} ${favClass} clickable-driver-row" data-driver-number="${entry.driver_number}" style="--sg-team-color:${teamColor};" title="Open ${d.full_name || d.name_acronym}'s session">
          <div class="sg-slot-bracket"></div>
          <div class="sg-slot-top">
            <div class="sg-pos-pill ${isPole ? 'pole' : (entry.gridPos <= 3 ? 'front' : '')}">
              <span>P${entry.gridPos}</span>
              ${isPole ? '<span class="sg-pole-tag">POLE</span>' : ''}
            </div>
            <div class="sg-lap-box mono">
              ${entry.lapTime ? `<span class="sg-lap-val">${formatLapTime(entry.lapTime)}</span>` : '<span class="sg-lap-muted">No Q Time</span>'}
              ${gapToPole ? `<span class="sg-lap-gap">${gapToPole}</span>` : ''}
            </div>
          </div>

          <div class="sg-driver-main">
            <img class="sg-driver-avatar" src="${photoAt(d.headshot_url, 38)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide">
            <div class="sg-driver-meta">
              <div class="sg-driver-name-line">
                ${getDriverFlagImg(d.name_acronym)}
                <span class="sg-driver-name">${d.full_name || d.name_acronym}</span>
                ${isFavD ? '<i class="ic ic-starred fav-inline-star" title="Pinned Favorite Driver" role="img" aria-label="Pinned Favorite Driver"></i>' : ''}
              </div>
              <div class="sg-driver-team-line">
                <span class="sg-team-dot" style="background:${teamColor};"></span>
                <span>${d.team_name}</span>
                <span class="sg-car-num mono">#${entry.driver_number}</span>
              </div>
            </div>
          </div>

          <div class="sg-slot-footer">
            ${formatQualiShiftBadge(entry)}
            ${formatFinishOutcomeBadge(entry)}
          </div>
        </div>
      `;
    };

    html += `
      <div class="sg-formation-track">
        <div class="sg-start-line-banner">
          <div class="sg-checkered-strip"></div>
          <span><i class="ic ic-lights" style="margin-right:6px;" aria-hidden="true"></i> ${raceLabel} starting grid</span>
          <div class="sg-checkered-strip"></div>
        </div>
        <div class="sg-rows-container">
          ${pairs.map(p => `
            <div class="sg-grid-row">
              <div class="sg-row-label">ROW ${p.rowNum}</div>
              <div class="sg-row-pair">
                ${renderSlotCard(p.left, 'left-slot')}
                ${renderSlotCard(p.right, 'right-slot')}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    if (pitLaneEntries.length > 0) {
      html += `
        <div class="sg-pitlane-box">
          <div class="sg-pitlane-header">
            <i class="ic ic-garage" aria-hidden="true"></i>
            <span>Started from the pit lane or not at all (${pitLaneEntries.length})</span>
          </div>
          <div class="sg-pitlane-grid">
            ${pitLaneEntries.map(entry => {
              const d = resolveDrv(entry.driver_number);
              const teamColor = getTeamColor(d.team_colour);
              return `
                <div class="sg-slot-card pit-slot clickable-driver-row" data-driver-number="${entry.driver_number}" style="--sg-team-color:${teamColor};">
                  <div class="sg-slot-top">
                    <div class="sg-pos-pill pit">${entry.isDns ? 'DNS' : 'PIT LANE'}</div>
                    <div class="sg-lap-box mono">${entry.lapTime ? formatLapTime(entry.lapTime) : '—'}</div>
                  </div>
                  <div class="sg-driver-main">
                    <img class="sg-driver-avatar" src="${photoAt(d.headshot_url, 38)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide">
                    <div class="sg-driver-meta">
                      <div class="sg-driver-name-line">
                        ${getDriverFlagImg(d.name_acronym)}
                        <span class="sg-driver-name">${d.full_name || d.name_acronym}</span>
                      </div>
                      <div class="sg-driver-team-line">
                        <span class="sg-team-dot" style="background:${teamColor};"></span>
                        <span>${d.team_name}</span>
                        <span class="sg-car-num mono">#${entry.driver_number}</span>
                      </div>
                    </div>
                  </div>
                  <div class="sg-slot-footer">
                    ${formatQualiShiftBadge(entry)}
                    ${formatFinishOutcomeBadge(entry)}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }
  } else {
    // Table View
    html += `
      <div style="overflow-x:auto;">
        <table class="results-table">
          <thead>
            <tr>
              <th>Grid</th>
              <th>Driver</th>
              <th>Team</th>
              <th style="text-align:center;">${qualiLabel} Pos</th>
              <th>Quali → Grid Shift</th>
              <th>Qualifying Lap</th>
              <th style="text-align:center;">${raceLabel} Finish</th>
              <th style="text-align:center;">Grid → Finish</th>
            </tr>
          </thead>
          <tbody>
            ${filteredEntries.map(entry => {
              const d = resolveDrv(entry.driver_number);
              const teamColor = getTeamColor(d.team_colour);
              const { isFavD, isFavT } = isDriverOrTeamFavorite(d);
              const rowFavClass = isFavD ? 'fav-driver-row' : (isFavT ? 'fav-team-row' : '');
              const posClass = entry.gridPos === 1 ? 'p1' : entry.gridPos === 2 ? 'p2' : entry.gridPos === 3 ? 'p3' : '';
              const gridDisplay = entry.gridPos !== null ? entry.gridPos : (entry.isDns ? 'DNS' : 'PIT');

              let raceGainHtml = '<span style="color:var(--text-muted);">—</span>';
              if (entry.finishPos !== null && entry.gridPos !== null) {
                const diff = entry.gridPos - entry.finishPos;
                if (diff > 0) raceGainHtml = `<span style="color:#2ecc71;font-weight:700;">▲${diff}</span>`;
                else if (diff < 0) raceGainHtml = `<span style="color:var(--f1-red);font-weight:700;">▼${Math.abs(diff)}</span>`;
                else raceGainHtml = `<span style="color:var(--text-muted);">—</span>`;
              }

              const finishDisplay = entry.finishPos !== null
                ? `<strong>P${entry.finishPos}</strong>`
                : (entry.finishStatus ? `<span style="color:var(--f1-red);font-weight:700;">${entry.finishStatus}</span>` : '—');

              return `
                <tr class="clickable-driver-row ${rowFavClass}" data-driver-number="${entry.driver_number}" style="cursor:pointer;">
                  <td><span class="position-badge ${posClass}">${gridDisplay}</span></td>
                  <td>
                    <div class="driver-cell">
                      <div class="team-color-bar" style="background:${teamColor}"></div>
                      <img class="driver-headshot" src="${photoAt(d.headshot_url, 38)}" alt="${d.name_acronym}" loading="lazy" data-img-error="hide" style="width:32px;height:32px;">
                      <div class="driver-info">
                        <div class="driver-name" style="display:flex;align-items:center;gap:6px;">
                          ${getDriverFlagImg(d.name_acronym)}
                          <span>${d.full_name || d.name_acronym}</span>
                          ${isFavD ? '<i class="ic ic-starred fav-inline-star" aria-hidden="true"></i>' : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td style="color:var(--text-muted);font-size:0.8rem;">${d.team_name}</td>
                  <td class="mono" style="text-align:center;font-weight:700;">${entry.qualiPos ? 'P' + entry.qualiPos : '—'}</td>
                  <td>${formatQualiShiftBadge(entry)}</td>
                  <td class="mono" style="font-size:0.8rem;">${entry.lapTime ? formatLapTime(entry.lapTime) : '—'}</td>
                  <td class="mono" style="text-align:center;">${finishDisplay}</td>
                  <td class="mono" style="text-align:center;">${raceGainHtml}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  container.innerHTML = html;

  // Wire filter pills & view mode switcher
  container.querySelectorAll('#sg-filter-pills .sg-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      raceDataCache.gridFilterMode = btn.dataset.filter;
      renderStartingGrid(container);
    });
  });

  container.querySelectorAll('#sg-view-toggle .sg-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      raceDataCache.gridViewMode = btn.dataset.view;
      renderStartingGrid(container);
    });
  });

  bindDriverRowClicks(container);
}

async function loadAndRenderGaps(container) {
  if (!raceDataCache) return;
  const { currentSessionType, sessions, driverMap } = raceDataCache;
  const isRace = isRaceSession(currentSessionType);
  const isQuali = isQualifyingSession(currentSessionType);
  const isSprintMode = currentSessionType === 'Sprint' || currentSessionType === 'Sprint Qualifying' || currentSessionType === 'Sprint Shootout';

  // If currently on Race/Sprint, resolve the weekend's Qualifying / Sprint Qualifying session data & laps
  if (isRace) {
    const targetQualiName = isSprintMode
      ? (sessions?.['Sprint Qualifying'] ? 'Sprint Qualifying' : (sessions?.['Sprint Shootout'] ? 'Sprint Shootout' : 'Qualifying'))
      : 'Qualifying';
    const qualiSess = sessions?.[targetQualiName];

    if (!raceDataCache.qualiGapsOrder) {
      container.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
      try {
        let qOrder = qualiSess?.results ? [...qualiSess.results] : [];
        const hasSegmentTimes = qOrder.some(r => r.hasOfficialSegments);
        if (qualiSess?.session_key && !hasSegmentTimes) {
          const [apiOrder, qLaps] = await Promise.all([
            getFinishingOrder(qualiSess.session_key).catch(() => qOrder),
            getLaps({ session_key: qualiSess.session_key }).catch(() => [])
          ]);
          qOrder = mergeQualifyingOrderWithTelemetry(qOrder, apiOrder, qLaps, driverMap, targetQualiName);
          if (qualiSess) qualiSess.results = qOrder;
        }
        raceDataCache.qualiGapsOrder = qOrder;
        raceDataCache.qualiGapsSessionName = targetQualiName;
        raceDataCache.qualiGapsDrivers = qualiSess?.drivers || [];
      } catch (e) {
        console.warn('[Quali Gaps] Failed to load qualifying gaps:', e);
        raceDataCache.qualiGapsOrder = [];
      }
    }
    renderGaps(container);
    return;
  }

  // Currently on Qualifying or Practice session: ensure official API segment times & laps are loaded
  const hasTimes = (raceDataCache.order || []).some(r => r.q1 || r.q2 || r.q3 || r.bestLap);
  if (!hasTimes) {
    container.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
    try {
      const [apiOrder, laps] = await Promise.all([
        isQuali ? getFinishingOrder(raceDataCache.sessionKey).catch(() => raceDataCache.order) : Promise.resolve(raceDataCache.order),
        raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)).catch(() => [])
      ]);
      raceDataCache.laps = laps;
      if (isQuali) {
        raceDataCache.order = mergeQualifyingOrderWithTelemetry(raceDataCache.order, apiOrder, laps, driverMap, currentSessionType);
      } else if (!raceDataCache.order || raceDataCache.order.length === 0) {
        raceDataCache.order = buildQualifyingOrder(laps, driverMap, currentSessionType);
      }
    } catch (e) {
      console.warn('[Pace Gaps] Failed to fetch session laps:', e);
    }
  }
  renderGaps(container);
}

function renderGaps(container) {
  if (!raceDataCache) return;
  const { currentSessionType, driverMap, laps } = raceDataCache;
  const isRace = isRaceSession(currentSessionType);
  const isPractice = !isRace && !isQualifyingSession(currentSessionType);

  const activeSessionLabel = isRace
    ? (raceDataCache.qualiGapsSessionName || 'Qualifying')
    : currentSessionType;
  const isQualiMode = !isPractice;

  // Resolve order & driver lookup
  let sourceOrder = isRace ? (raceDataCache.qualiGapsOrder || []) : (raceDataCache.order || []);
  const extraDrivers = isRace ? (raceDataCache.qualiGapsDrivers || []) : [];

  // If Practice or Qualifying order is missing bestLap, compute from laps
  if (sourceOrder.length === 0 && laps && laps.length > 0) {
    sourceOrder = buildQualifyingOrder(laps, driverMap, activeSessionLabel);
  } else if (isPractice && laps && laps.length > 0) {
    const bestMap = new Map();
    for (const l of laps) {
      if (l.lap_duration > 0) {
        const prev = bestMap.get(l.driver_number);
        if (!prev || l.lap_duration < prev) bestMap.set(l.driver_number, l.lap_duration);
      }
    }
    sourceOrder = sourceOrder.map(e => ({
      ...e,
      bestLap: e.bestLap || bestMap.get(e.driver_number) || null
    }));
  }

  const resolveDrv = (dn) => {
    if (driverMap && driverMap.has(Number(dn))) return driverMap.get(Number(dn));
    const ext = extraDrivers.find(d => Number(d.driver_number) === Number(dn));
    if (ext) return ext;
    return { driver_number: dn, name_acronym: `#${dn}`, full_name: `Driver #${dn}`, team_name: '—', team_colour: '666666' };
  };

  const hasAnyTime = sourceOrder.some(e => e.q1 || e.q2 || e.q3 || e.bestLap);
  if (!sourceOrder || sourceOrder.length === 0 || !hasAnyTime) {
    container.innerHTML = `
      <div class="no-data">
        <div class="no-data-icon"><i class="ic ic-analysis" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div>
        <div class="no-data-text">No lap times to compare for ${activeSessionLabel}</div>
      </div>
    `;
    return;
  }

  // Check if Q1/Q2/Q3 segment times exist
  const hasSegments = isQualiMode && sourceOrder.some(e => e.q1 || e.q2 || e.q3);
  let segMode = raceDataCache.gapsSegmentMode || 'overall';
  if (!hasSegments && (segMode === 'q3' || segMode === 'q2' || segMode === 'q1' || segMode === 'evolution')) {
    segMode = 'overall';
  }

  // Dynamically resolve Q3 and Q2 elimination cutoffs (e.g. Top 10 / Top 16 in 22-car 2026 grid, Top 10 / Top 15 in 20-car grid)
  const { q3Cutoff, q2Cutoff } = resolveQualifyingCutoffs(sourceOrder, driverMap, laps);

  // Compute segment reference bests & full segment participant lists (including drivers who advanced to Q2/Q3 but set NO TIME)
  const q1Valid = sourceOrder.filter(e => e.q1 && e.q1 > 0).sort((a, b) => a.q1 - b.q1);
  const q2Valid = sourceOrder.filter(e => e.q2 && e.q2 > 0).sort((a, b) => a.q2 - b.q2);
  const q3Valid = sourceOrder.filter(e => e.q3 && e.q3 > 0).sort((a, b) => a.q3 - b.q3);

  const q3NoTimeEntries = sourceOrder.filter((e, idx) => {
    const pos = typeof e.position === 'number' ? e.position : (idx + 1);
    const st = getDriverQualiStage(e, pos, q3Cutoff, q2Cutoff);
    return st.reachedQ3 && !st.hasStageTime;
  });
  const q2NoTimeEntries = sourceOrder.filter((e, idx) => {
    const pos = typeof e.position === 'number' ? e.position : (idx + 1);
    const st = getDriverQualiStage(e, pos, q3Cutoff, q2Cutoff);
    return st.reachedQ2 && !(e.q2 && e.q2 > 0);
  });
  const q1NoTimeEntries = sourceOrder.filter(e => !(e.q1 && e.q1 > 0));

  const q3ParticipantsCount = q3Valid.length + q3NoTimeEntries.length;
  const q2ParticipantsCount = q2Valid.length + q2NoTimeEntries.length;
  const q1ParticipantsCount = q1Valid.length + q1NoTimeEntries.length;

  const bestQ1 = q1Valid.length > 0 ? q1Valid[0].q1 : null;
  const bestQ2 = q2Valid.length > 0 ? q2Valid[0].q2 : null;
  const bestQ3 = q3Valid.length > 0 ? q3Valid[0].q3 : null;

  // Pole margin (P1 vs P2 in Q3 or overall)
  const overallWithTime = sourceOrder
    .map(e => ({ ...e, time: e.q3 || e.q2 || e.q1 || e.bestLap || null }))
    .filter(e => e.time && e.time > 0);
  const poleTime = q3Valid.length > 0 ? q3Valid[0].q3 : (overallWithTime[0]?.time || null);
  const p1Entry = q3Valid.length > 0 ? q3Valid[0] : overallWithTime[0];
  const p2Entry = q3Valid.length > 1 ? q3Valid[1] : overallWithTime[1];
  const poleMargin = (p1Entry && p2Entry && p2Entry.time !== undefined)
    ? ((q3Valid.length > 1 ? (q3Valid[1].q3 - q3Valid[0].q3) : (p2Entry.time - p1Entry.time)))
    : (q3Valid.length > 1 ? (q3Valid[1].q3 - q3Valid[0].q3) : null);

  // Cut for Q3 (P{q3Cutoff} vs P{q3Cutoff+1} in Q2) & Cut for Q2 (P{q2Cutoff} vs P{q2Cutoff+1} in Q1)
  const q3BubbleMargin = (q2Valid.length > q3Cutoff) ? (q2Valid[q3Cutoff].q2 - q2Valid[q3Cutoff - 1].q2) : null;
  const q2BubbleMargin = (q1Valid.length > q2Cutoff) ? (q1Valid[q2Cutoff].q1 - q1Valid[q2Cutoff - 1].q1) : null;

  // Check if the bubble elimination spot was decided by a driver who set NO TIME in Q2 or Q1
  const q3BubbleInDrv = q2Valid.length >= q3Cutoff ? resolveDrv(q2Valid[q3Cutoff - 1].driver_number) : null;
  const q3BubbleOutNoTimeDrv = (q3BubbleMargin === null && q2NoTimeEntries.length > 0) ? resolveDrv(q2NoTimeEntries[0].driver_number) : null;
  const q2BubbleInDrv = q1Valid.length >= q2Cutoff ? resolveDrv(q1Valid[q2Cutoff - 1].driver_number) : null;
  const q2BubbleOutNoTimeDrv = (q2BubbleMargin === null && q1NoTimeEntries.length > 0) ? resolveDrv(q1NoTimeEntries[0].driver_number) : null;

  // Track evolution: average improvement from Q1 to Q3 among Q3 drivers
  const evoDrivers = sourceOrder.filter(e => e.q1 > 0 && e.q3 > 0);
  let avgEvoGain = null;
  let bestEvoDriver = null;
  if (evoDrivers.length > 0) {
    let sumGain = 0;
    for (const e of evoDrivers) {
      const gain = e.q1 - e.q3; // positive = faster in Q3 than Q1
      sumGain += gain;
      if (!bestEvoDriver || gain > bestEvoDriver.gain) {
        bestEvoDriver = { drv: resolveDrv(e.driver_number), gain, q1: e.q1, q3: e.q3 };
      }
    }
    avgEvoGain = sumGain / evoDrivers.length;
  }

  // Top-10 spread
  const p10Ref = q3Valid.length >= 2 ? q3Valid[q3Valid.length - 1].q3 : (overallWithTime[Math.min(q3Cutoff - 1, overallWithTime.length - 1)]?.time || null);
  const topSpread = (poleTime && p10Ref && p10Ref >= poleTime) ? (p10Ref - poleTime) : null;

  const p1Drv = p1Entry ? resolveDrv(p1Entry.driver_number) : null;
  const p2Drv = p2Entry ? resolveDrv(p2Entry.driver_number) : null;

  const q3BubbleTitle = (q3BubbleMargin !== null || q3BubbleOutNoTimeDrv)
    ? `Cut for Q3 (P${q3Cutoff}/P${q3Cutoff + 1})`
    : `Top-${q3Cutoff} Field Spread`;
  const q3BubbleVal = q3BubbleMargin !== null
    ? `+${q3BubbleMargin.toFixed(3)}s`
    : (q3BubbleOutNoTimeDrv ? 'No Q2 Lap' : (topSpread !== null ? `+${topSpread.toFixed(3)}s` : '—'));
  const q3BubbleSub = q3BubbleMargin !== null
    ? `<strong>${resolveDrv(q2Valid[q3Cutoff - 1].driver_number).name_acronym}</strong> (IN) vs <strong>${resolveDrv(q2Valid[q3Cutoff].driver_number).name_acronym}</strong> (OUT)`
    : (q3BubbleOutNoTimeDrv && q3BubbleInDrv
        ? `<strong>${q3BubbleInDrv.name_acronym}</strong> (IN) • <strong>${q3BubbleOutNoTimeDrv.name_acronym}</strong> (No Time in Q2)`
        : `P1 to Top-${q3Cutoff} spread`);

  const q2BubbleTitle = (q2BubbleMargin !== null || q2BubbleOutNoTimeDrv)
    ? `Cut for Q2 (P${q2Cutoff}/P${q2Cutoff + 1})`
    : 'First to last';
  const q2BubbleVal = q2BubbleMargin !== null
    ? `+${q2BubbleMargin.toFixed(3)}s`
    : (q2BubbleOutNoTimeDrv ? 'No Q1 Lap' : (overallWithTime.length > 1 ? `+${(overallWithTime[overallWithTime.length - 1].time - overallWithTime[0].time).toFixed(3)}s` : '—'));
  const q2BubbleSub = q2BubbleMargin !== null
    ? `<strong>${resolveDrv(q1Valid[q2Cutoff - 1].driver_number).name_acronym}</strong> (IN) vs <strong>${resolveDrv(q1Valid[q2Cutoff].driver_number).name_acronym}</strong> (OUT)`
    : (q2BubbleOutNoTimeDrv && q2BubbleInDrv
        ? `<strong>${q2BubbleInDrv.name_acronym}</strong> (P${q2Cutoff} IN) • <strong>${q2BubbleOutNoTimeDrv.name_acronym}</strong> (No Time in Q1)`
        : `Across ${overallWithTime.length} classified cars`);

  let html = `
    <!-- Qualifying / Pace Gap KPI Telemetry Strip -->
    <div class="rd-telemetry-kpi-grid" style="margin-bottom: 16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gaps" aria-hidden="true"></i> ${isPractice ? 'P1 vs P2 Margin' : 'Pole Margin (P1 vs P2)'}</div>
        <div class="rd-kpi-value mono" style="color:#ffd700;">${poleMargin !== null && poleMargin >= 0 ? `+${poleMargin.toFixed(3)}s` : '—'}</div>
        <div class="rd-kpi-sub">${p1Drv && p2Drv ? `<strong>${p1Drv.name_acronym}</strong> (${formatLapTime(poleTime)}) vs <strong>${p2Drv.name_acronym}</strong>` : (p1Drv ? p1Drv.full_name : activeSessionLabel)}</div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gaps" aria-hidden="true"></i> ${q3BubbleTitle}</div>
        <div class="rd-kpi-value mono">${q3BubbleVal}</div>
        <div class="rd-kpi-sub">${q3BubbleSub}</div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gaps" aria-hidden="true"></i> ${q2BubbleTitle}</div>
        <div class="rd-kpi-value mono">${q2BubbleVal}</div>
        <div class="rd-kpi-sub">${q2BubbleSub}</div>
      </div>

      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-laps" aria-hidden="true"></i> ${avgEvoGain !== null ? 'Average gain, Q1 to Q3' : 'Fastest lap'}</div>
        <div class="rd-kpi-value mono" style="color:#c084fc;">${avgEvoGain !== null ? `${avgEvoGain >= 0 ? '-' : '+'}${Math.abs(avgEvoGain).toFixed(3)}s` : (poleTime ? formatLapTime(poleTime) : '—')}</div>
        <div class="rd-kpi-sub">${bestEvoDriver ? `Max jump: <strong>${bestEvoDriver.drv.name_acronym}</strong> (-${bestEvoDriver.gain.toFixed(3)}s in Q3)` : activeSessionLabel}</div>
      </div>
    </div>

    <!-- Segment & Visualization Mode Switcher -->
    <div class="sg-toolbar" style="margin-bottom: 16px;">
      <div class="sg-source-badge official">
        <i class="ic ic-stopwatch" aria-hidden="true"></i>
        <span>${activeSessionLabel} Pace &amp; Gap Visualizer${hasSegments ? ` • Top ${q2Cutoff} Q2 / Top ${q3Cutoff} Q3` : ''}</span>
      </div>

      <div class="sg-controls-right">
        <div class="sg-filter-pills" id="qg-segment-pills">
          <button type="button" class="sg-pill ${segMode === 'overall' ? 'active' : ''}" data-seg="overall">Overall Ladder</button>
          ${hasSegments ? `
            <button type="button" class="sg-pill ${segMode === 'q3' ? 'active' : ''}" data-seg="q3">Q3 Shootout (${q3ParticipantsCount})</button>
            <button type="button" class="sg-pill ${segMode === 'q2' ? 'active' : ''}" data-seg="q2">Q2 Cutoff (${q2ParticipantsCount})</button>
            <button type="button" class="sg-pill ${segMode === 'q1' ? 'active' : ''}" data-seg="q1">Q1 All (${q1ParticipantsCount})</button>
            <button type="button" class="sg-pill ${segMode === 'evolution' ? 'active' : ''}" data-seg="evolution">Q1→Q3 Evolution</button>
          ` : ''}
          <button type="button" class="sg-pill ${segMode === 'teammates' ? 'active' : ''}" data-seg="teammates">Teammate Deltas</button>
        </div>
      </div>
    </div>
  `;

  if (segMode === 'teammates') {
    // Group drivers by constructor and compare their fastest comparable qualifying segment (Q3 > Q2 > Q1 > bestLap)
    const byTeam = new Map();
    for (const entry of sourceOrder) {
      const d = resolveDrv(entry.driver_number);
      if (!d.team_name || d.team_name === '—' || d.team_name === '?') continue;
      if (!byTeam.has(d.team_name)) byTeam.set(d.team_name, []);
      byTeam.get(d.team_name).push({ entry, drv: d });
    }

    const pairs = [];
    for (const [teamName, members] of byTeam.entries()) {
      if (members.length < 2) continue;
      const [m1, m2] = members;
      let sharedSeg = 'Best';
      let t1 = null, t2 = null;
      if (m1.entry.q3 > 0 && m2.entry.q3 > 0) {
        sharedSeg = 'Q3'; t1 = m1.entry.q3; t2 = m2.entry.q3;
      } else if (m1.entry.q2 > 0 && m2.entry.q2 > 0) {
        sharedSeg = 'Q2'; t1 = m1.entry.q2; t2 = m2.entry.q2;
      } else if (m1.entry.q1 > 0 && m2.entry.q1 > 0) {
        sharedSeg = 'Q1'; t1 = m1.entry.q1; t2 = m2.entry.q1;
      } else {
        t1 = m1.entry.q3 || m1.entry.q2 || m1.entry.q1 || m1.entry.bestLap || null;
        t2 = m2.entry.q3 || m2.entry.q2 || m2.entry.q1 || m2.entry.bestLap || null;
        sharedSeg = hasSegments ? 'Q1' : 'Best';
      }
      if (!t1 && !t2) continue;

      if (t1 && t2) {
        const faster = t1 <= t2 ? { ...m1, time: t1 } : { ...m2, time: t2 };
        const slower = t1 <= t2 ? { ...m2, time: t2 } : { ...m1, time: t1 };
        const gap = slower.time - faster.time;
        pairs.push({
          teamName,
          teamColor: getTeamColor(faster.drv.team_colour),
          sharedSeg,
          faster,
          slower,
          gap,
          hasBothTimes: true
        });
      } else {
        const faster = t1 ? { ...m1, time: t1 } : { ...m2, time: t2 };
        const slower = t1 ? { ...m2, time: null } : { ...m1, time: null };
        pairs.push({
          teamName,
          teamColor: getTeamColor(faster.drv.team_colour),
          sharedSeg,
          faster,
          slower,
          gap: Infinity,
          hasBothTimes: false
        });
      }
    }

    pairs.sort((a, b) => a.gap - b.gap);
    const validPairGaps = pairs.filter(p => p.hasBothTimes).map(p => Math.min(p.gap, 1.8));
    const maxTeamGap = Math.max(0.6, ...validPairGaps);

    html += `
      <div class="qg-ladder-card">
        <div class="qg-section-subtitle">
          <span>Gap between teammates in the last part of qualifying both reached, closest first</span>
        </div>
        <div class="qg-teammate-list">
          ${pairs.map(p => {
            const pct = p.hasBothTimes ? Math.min(100, Math.max(4, (p.gap / maxTeamGap) * 100)) : 0;
            return `
              <div class="qg-tm-row" style="--qg-color:${p.teamColor};">
                <div class="qg-tm-header">
                  <div class="qg-tm-team">
                    <span class="sg-team-dot" style="background:${p.teamColor};"></span>
                    <strong>${p.teamName}</strong>
                    <span class="qg-seg-tag">${p.sharedSeg}</span>
                  </div>
                  <div class="qg-tm-delta mono">${p.hasBothTimes ? `+<span>${p.gap.toFixed(3)}s</span>` : '<span style="color:var(--text-muted);font-size:0.74rem;">NO TIME</span>'}</div>
                </div>
                <div class="qg-tm-duel-grid">
                  <div class="qg-tm-driver faster clickable-driver-row" data-driver-number="${p.faster.entry.driver_number}">
                    <span class="qg-pos-chip">P${p.faster.entry.position}</span>
                    ${getDriverFlagImg(p.faster.drv.name_acronym)}
                    <strong>${p.faster.drv.name_acronym}</strong>
                    <span class="mono qg-tm-time">${formatLapTime(p.faster.time)}</span>
                  </div>
                  <div class="qg-tm-bar-wrap">
                    ${p.hasBothTimes ? `<div class="qg-tm-bar-fill" style="width:${pct.toFixed(1)}%;background:${p.teamColor};"></div>` : ''}
                  </div>
                  <div class="qg-tm-driver slower clickable-driver-row" data-driver-number="${p.slower.entry.driver_number}">
                    <span class="qg-pos-chip muted">P${p.slower.entry.position}</span>
                    ${getDriverFlagImg(p.slower.drv.name_acronym)}
                    <strong>${p.slower.drv.name_acronym}</strong>
                    <span class="mono qg-tm-time muted">${p.slower.time ? formatLapTime(p.slower.time) : 'NO TIME'}</span>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  } else if (segMode === 'evolution') {
    const evoRows = sourceOrder
      .filter((e, idx) => {
        const pos = typeof e.position === 'number' ? e.position : (idx + 1);
        const st = getDriverQualiStage(e, pos, q3Cutoff, q2Cutoff);
        return st.reachedQ2 && e.q1 > 0;
      })
      .map(e => {
        const finalTime = e.q3 || e.q2 || null;
        const totalImprovement = finalTime ? (e.q1 - finalTime) : null; // positive = improved (faster)
        const noTimeSeg = !e.q3 && e.position <= q3Cutoff ? 'Q3' : (!e.q2 ? 'Q2' : null);
        return { entry: e, drv: resolveDrv(e.driver_number), totalImprovement, finalTime, noTimeSeg };
      })
      .sort((a, b) => {
        if (a.totalImprovement === null && b.totalImprovement !== null) return 1;
        if (a.totalImprovement !== null && b.totalImprovement === null) return -1;
        return (b.totalImprovement || 0) - (a.totalImprovement || 0);
      });

    const maxImp = Math.max(0.5, ...evoRows.filter(r => r.totalImprovement !== null).map(r => Math.abs(r.totalImprovement)));

    html += `
      <div class="qg-ladder-card">
        <div class="qg-section-subtitle">
          <span>Time gained between Q1 and each driver's last part of qualifying</span>
        </div>
        <div class="qg-ladder-rows">
          ${evoRows.map(r => {
            const teamColor = getTeamColor(r.drv.team_colour);
            const imp = r.totalImprovement;
            const hasImp = imp !== null;
            const pct = hasImp ? Math.min(100, Math.max(5, (Math.abs(imp) / maxImp) * 100)) : 0;
            const isFaster = hasImp && imp >= 0;
            return `
              <div class="qg-row clickable-driver-row" data-driver-number="${r.entry.driver_number}">
                <div class="qg-row-left">
                  <span class="qg-pos-chip">P${r.entry.position}</span>
                  <span class="qg-team-bar" style="background:${teamColor};"></span>
                  ${getDriverFlagImg(r.drv.name_acronym)}
                  <span class="qg-drv-code">${r.drv.name_acronym}</span>
                  <span class="qg-drv-team">${r.drv.team_name}</span>
                </div>
                <div class="qg-bar-stage">
                  <div class="qg-bar-track">
                    ${hasImp ? `<div class="qg-bar-fill" style="width:${pct.toFixed(1)}%;background:${isFaster ? teamColor : 'var(--f1-red)'};"></div>` : ''}
                  </div>
                </div>
                <div class="qg-row-right mono">
                  ${hasImp
                    ? `
                      <span style="color:${isFaster ? '#2ecc71' : 'var(--f1-red)'};font-weight:800;">${isFaster ? '-' : '+'}${Math.abs(imp).toFixed(3)}s</span>
                      <span class="qg-interval-sub">Q1 ${formatLapTime(r.entry.q1)} → ${r.entry.q3 ? 'Q3 ' + formatLapTime(r.entry.q3) : 'Q2 ' + formatLapTime(r.entry.q2)}${r.noTimeSeg ? ` (${r.noTimeSeg} No Time)` : ''}</span>
                    `
                    : `
                      <span class="quali-no-time-pill q2">NO ${r.noTimeSeg || 'Q2'} TIME</span>
                      <span class="qg-interval-sub">Q1 ${formatLapTime(r.entry.q1)} → Advanced to Q2</span>
                    `
                  }
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  } else {
    // Visual Gap Ladder for 'overall', 'q3', 'q2', or 'q1'
    let ladderItems = [];
    let refTime = null;
    let cutoffIndex = null;
    let cutoffLabel = '';

    if (segMode === 'q3') {
      const timed = q3Valid.map((e, idx) => ({
        entry: e,
        rank: idx + 1,
        time: e.q3,
        segTag: 'Q3',
        noTimeNote: null
      }));
      const untimed = q3NoTimeEntries.map((e, idx) => ({
        entry: e,
        rank: timed.length + idx + 1,
        time: null,
        segTag: 'Q3 • NO TIME',
        noTimeNote: e.q2 ? `No Q3 Lap (Q2: ${formatLapTime(e.q2)})` : 'No Q3 Lap'
      }));
      ladderItems = [...timed, ...untimed];
      refTime = bestQ3;
    } else if (segMode === 'q2') {
      // Determine which drivers officially advanced to Q3 so the Q2 ladder keeps Q3 qualifiers & Q2-eliminated drivers clear
      const timed = q2Valid.map((e, idx) => {
        const rank = idx + 1;
        const advQ3 = rank <= q3Cutoff || Boolean(e.q3);
        return {
          entry: e,
          rank,
          time: e.q2,
          segTag: advQ3 ? 'ADV Q3' : 'OUT Q2',
          noTimeNote: null
        };
      });
      const untimed = q2NoTimeEntries.map((e, idx) => ({
        entry: e,
        rank: timed.length + idx + 1,
        time: null,
        segTag: 'OUT Q2 • NO TIME',
        noTimeNote: e.q1 ? `No Q2 Lap (Q1: ${formatLapTime(e.q1)})` : 'No Q2 Lap'
      }));
      ladderItems = [...timed, ...untimed];
      refTime = bestQ2;
      if (ladderItems.length > q3Cutoff) {
        cutoffIndex = q3Cutoff;
        if (q2Valid.length > q3Cutoff) {
          const margin = q2Valid[q3Cutoff].q2 - q2Valid[q3Cutoff - 1].q2;
          cutoffLabel = `Cut for Q3: P${q3Cutoff} (${formatLapTime(q2Valid[q3Cutoff - 1].q2)}) vs P${q3Cutoff + 1} (+${margin.toFixed(3)}s)`;
        } else {
          cutoffLabel = `Top ${q3Cutoff} go to Q3`;
        }
      }
    } else if (segMode === 'q1') {
      const timed = q1Valid.map((e, idx) => {
        const rank = idx + 1;
        const advQ2 = rank <= q2Cutoff || Boolean(e.q2) || Boolean(e.q3);
        return {
          entry: e,
          rank,
          time: e.q1,
          segTag: advQ2 ? 'ADV Q2' : 'OUT Q1',
          noTimeNote: null
        };
      });
      const untimed = q1NoTimeEntries.map((e, idx) => ({
        entry: e,
        rank: timed.length + idx + 1,
        time: null,
        segTag: e.status === 'DNS' ? 'DNS' : 'OUT Q1 • NO TIME',
        noTimeNote: 'No Q1 Timed Lap'
      }));
      ladderItems = [...timed, ...untimed];
      refTime = bestQ1;
      if (ladderItems.length > q2Cutoff) {
        cutoffIndex = q2Cutoff;
        if (q1Valid.length > q2Cutoff) {
          const margin = q1Valid[q2Cutoff].q1 - q1Valid[q2Cutoff - 1].q1;
          cutoffLabel = `Cut for Q2: P${q2Cutoff} (${formatLapTime(q1Valid[q2Cutoff - 1].q1)}) vs P${q2Cutoff + 1} (+${margin.toFixed(3)}s)`;
        } else {
          cutoffLabel = `Top ${q2Cutoff} go to Q2`;
        }
      }
    } else {
      // Overall mode: all drivers ranked by official qualifying/session position
      // Respect each driver's true knockout stage (so a driver who advanced to Q2 or Q3 without setting a lap
      // is badged as Q2 • NO TIME or Q3 • NO TIME rather than mislabeled as Q1 or Q2).
      ladderItems = sourceOrder.map((e, idx) => {
        const rank = typeof e.position === 'number' ? e.position : (idx + 1);
        if (!hasSegments) {
          const time = e.bestLap || e.q3 || e.q2 || e.q1 || null;
          return { entry: e, rank, time, segTag: isPractice ? 'BEST' : 'LAP', noTimeNote: null };
        }
        const st = getDriverQualiStage(e, rank, q3Cutoff, q2Cutoff);
        if (st.reachedQ3) {
          return {
            entry: e,
            rank,
            time: st.hasStageTime ? e.q3 : null,
            segTag: st.hasStageTime ? 'Q3' : 'Q3 • NO TIME',
            noTimeNote: !st.hasStageTime ? (e.q2 ? `No Q3 Lap (Q2: ${formatLapTime(e.q2)})` : 'No Q3 Lap') : null
          };
        }
        if (st.reachedQ2) {
          return {
            entry: e,
            rank,
            time: st.hasStageTime ? e.q2 : null,
            segTag: st.hasStageTime ? 'Q2' : 'Q2 • NO TIME',
            noTimeNote: !st.hasStageTime ? (e.q1 ? `No Q2 Lap (Q1: ${formatLapTime(e.q1)})` : 'No Q2 Lap') : null
          };
        }
        return {
          entry: e,
          rank,
          time: st.hasStageTime ? e.q1 : null,
          segTag: st.hasStageTime ? 'Q1' : (e.status === 'DNS' ? 'DNS' : 'Q1 • NO TIME'),
          noTimeNote: !st.hasStageTime ? 'No Q1 Timed Lap' : null
        };
      });
      const validTimes = ladderItems.map(i => i.time).filter(t => t && t > 0);
      refTime = poleTime || (validTimes.length > 0 ? Math.min(...validTimes) : null);
    }

    // Compute max delta (cap outlier laps at 3.5s so normal field spread fills the visual bar nicely)
    const deltas = ladderItems
      .map(item => (item.time && refTime) ? Math.max(0, item.time - refTime) : null)
      .filter(d => d !== null);
    const nonOutlierDeltas = deltas.filter(d => d <= 3.5);
    const scaleMax = Math.max(0.5, ...(nonOutlierDeltas.length > 1 ? nonOutlierDeltas : (deltas.length > 0 ? deltas : [1.0])));

    let rowsHtml = '';
    for (let i = 0; i < ladderItems.length; i++) {
      if (cutoffIndex !== null && i === cutoffIndex) {
        rowsHtml += `<div class="qg-cutoff-divider"><span>${cutoffLabel}</span></div>`;
      }
      if (segMode === 'overall' && hasSegments && ladderItems.length > q3Cutoff && (i === q3Cutoff || (ladderItems.length > q2Cutoff && i === q2Cutoff))) {
        const divText = i === q3Cutoff
          ? `Top ${q3Cutoff} go to Q3`
          : `Top ${q2Cutoff} go to Q2`;
        rowsHtml += `<div class="qg-cutoff-divider subtle"><span>${divText}</span></div>`;
      }

      const item = ladderItems[i];
      const d = resolveDrv(item.entry.driver_number);
      const teamColor = getTeamColor(d.team_colour);
      const { isFavD, isFavT } = isDriverOrTeamFavorite(d);
      const favClass = isFavD ? 'fav-driver-row' : (isFavT ? 'fav-team-row' : '');

      const deltaToP1 = (item.time && refTime) ? (item.time - refTime) : null;
      const prevTime = i > 0 ? ladderItems[i - 1].time : null;
      const intervalAhead = (i > 0 && item.time && prevTime && item.time >= prevTime) ? (item.time - prevTime) : null;

      const isLeader = i === 0 && item.time;
      const barPct = isLeader
        ? 2.5
        : (deltaToP1 !== null ? Math.min(100, Math.max(3.5, (Math.min(Math.max(0, deltaToP1), scaleMax) / scaleMax) * 100)) : 0);

      const segBadgeClass = item.segTag.startsWith('Q3') || item.segTag.startsWith('ADV')
        ? 'q3'
        : (item.segTag.startsWith('Q2') || item.segTag.startsWith('OUT Q2') ? 'q2' : 'q1');

      rowsHtml += `
        <div class="qg-row ${favClass} clickable-driver-row" data-driver-number="${item.entry.driver_number}" title="Open ${d.full_name || d.name_acronym}'s session">
          <div class="qg-row-left">
            <span class="qg-pos-chip ${item.rank <= 3 ? 'p' + item.rank : ''}">P${item.rank}</span>
            <span class="qg-team-bar" style="background:${teamColor};"></span>
            ${getDriverFlagImg(d.name_acronym)}
            <span class="qg-drv-code">${d.name_acronym}</span>
            <span class="qg-drv-team">${d.team_name}</span>
            ${hasSegments ? `<span class="qg-seg-badge ${segBadgeClass}">${item.segTag}</span>` : ''}
          </div>

          <div class="qg-bar-stage">
            <div class="qg-bar-track">
              ${item.time ? `
                <div class="qg-bar-fill ${isLeader ? 'leader' : ''}" style="width:${barPct.toFixed(1)}%;background:${isLeader ? '#ffd700' : teamColor};"></div>
              ` : ''}
            </div>
          </div>

          <div class="qg-row-right mono">
            ${isLeader
              ? `<span class="qg-leader-pill">P1 • ${formatLapTime(item.time)}</span>`
              : (item.time && deltaToP1 !== null
                  ? `
                    <span class="qg-delta-main">${deltaToP1 >= 0 ? '+' : ''}${deltaToP1.toFixed(3)}s</span>
                    <span class="qg-interval-sub">${formatLapTime(item.time)}${intervalAhead !== null ? ` (${intervalAhead >= 0 ? '+' : ''}${intervalAhead.toFixed(3)}s)` : ''}</span>
                  `
                  : `<span style="color:var(--text-muted);font-size:0.74rem;">${item.noTimeNote || 'No Time'}</span>`)
            }
          </div>
        </div>
      `;
    }

    html += `
      <div class="qg-ladder-card">
        <div class="qg-section-subtitle">
          <span><i class="ic ic-gaps" style="margin-right:6px;" aria-hidden="true"></i> Gap to Benchmark (Bar Length) • Lap Time &amp; Interval to Car Ahead in Parentheses</span>
          <span class="mono" style="color:var(--text-muted);font-size:0.74rem;">Benchmark: ${refTime ? formatLapTime(refTime) : '—'}</span>
        </div>
        <div class="qg-ladder-rows">
          ${rowsHtml}
        </div>
      </div>
    `;
  }

  container.innerHTML = html;

  container.querySelectorAll('#qg-segment-pills .sg-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      raceDataCache.gapsSegmentMode = btn.dataset.seg;
      renderGaps(container);
    });
  });

  bindDriverRowClicks(container);
}

/** Older races: about 13 small downloads, so show how far along it is. */
async function loadHistoricalLaps(container, view) {
  const cache = raceDataCache;
  container.innerHTML = '<div class="no-data" role="status"><div class="no-data-text" id="old-laps-progress">Loading every lap of this race. This takes about 10 seconds the first time, then it\'s saved.</div><progress id="old-laps-bar" max="100" value="0"></progress></div>';
  const laps = await getHistoricalLaps(view.sessionKey, (done, total) => {
    const bar = container.querySelector('#old-laps-bar');
    if (bar && isStillOpen(view) && total) bar.value = (done / total) * 100;
  });
  if (laps.length && raceDataCache === cache && cache.sessionKey === view.sessionKey) cache.fullLaps = laps;
  return laps;
}

async function loadAndRenderTelemetry(container) {
  const view = snapshotView();
  if (!raceDataCache.laps) {
    container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
    const laps = await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)).catch(() => []);
    if (!isStillOpen(view)) return;
    raceDataCache.laps = laps;
  }
  raceDataCache.telemetry = raceDataCache.telemetry || {};
  renderTelemetry(container, {
    sessionKey: raceDataCache.sessionKey,
    laps: raceDataCache.laps,
    order: raceDataCache.order,
    driverMap: raceDataCache.driverMap,
    state: raceDataCache.telemetry
  });
}

async function loadAndRenderLapTimes(container) {
  const view = snapshotView();
  const old = getHistoricalDetail(raceDataCache.sessionKey);
  if (old ? raceDataCache.fullLaps : raceDataCache.laps) {
    renderLapTimes(container);
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const laps = old ? await loadHistoricalLaps(container, view) : await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType));
    if (!isStillOpen(view)) return;
    raceDataCache.laps = laps;
    renderLapTimes(container);
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Lap times could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderPositions(container) {
  const view = snapshotView();
  const old = getHistoricalDetail(raceDataCache.sessionKey);
  if (old ? raceDataCache.fullLaps : raceDataCache.laps) {
    renderPositions(container);
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const laps = old ? await loadHistoricalLaps(container, view) : await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType));
    if (!isStillOpen(view)) return;
    raceDataCache.laps = laps;
    renderPositions(container);
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Positions could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderStrategy(container) {
  const view = snapshotView();
  if (getHistoricalDetail(raceDataCache.sessionKey)) {
    if (!raceDataCache.fullPits) {
      container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
      const pits = await getHistoricalPits(view.sessionKey).catch(() => null);
      if (!isStillOpen(view)) return;
      if (!pits) {
        container.innerHTML = '<div class="no-data"><div class="no-data-text">Pit stops could not be loaded. Open this tab again in a minute.</div></div>';
        return;
      }
      raceDataCache.fullPits = pits;
    }
    renderHistoricalPits(container);
    return;
  }
  if (raceDataCache.stints && raceDataCache.pits) {
    renderStrategy(container);
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const [stints, pits, laps] = await Promise.all([
      getStints({ session_key: raceDataCache.sessionKey }),
      loadPits(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)),
      raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType))
    ]);
    if (!isStillOpen(view)) return;
    raceDataCache.stints = stints;
    raceDataCache.pits = pits;
    raceDataCache.laps = laps;
    renderStrategy(container);
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Tyre strategies could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderOvertakes(container) {
  const view = snapshotView();
  if (raceDataCache.overtakes && raceDataCache.laps) {
    raceDataCache.overtakes = enrichOvertakesWithLaps(raceDataCache.overtakes, raceDataCache.laps);
    renderOvertakes(container);
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const [overtakes, laps] = await Promise.all([
      raceDataCache.overtakes ? Promise.resolve(raceDataCache.overtakes) : getOvertakes({ session_key: raceDataCache.sessionKey }),
      raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType))
    ]);
    if (!isStillOpen(view)) return;
    raceDataCache.laps = laps;
    raceDataCache.overtakes = enrichOvertakesWithLaps(overtakes, laps);
    renderOvertakes(container);
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Overtakes could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

// ── Tab Renderers ──

function getOrCreateGlobalTooltip() {
  let tooltip = document.getElementById('global-chart-tooltip');
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.id = 'global-chart-tooltip';
    tooltip.style = `
      display: none;
      position: fixed;
      z-index: 99999;
      pointer-events: none;
      padding: 10px 12px;
      border-radius: 6px;
      border: 1px solid rgba(255,255,255,0.08);
      background: rgba(15, 15, 26, 0.96);
      box-shadow: 0 10px 32px rgba(0,0,0,0.75);
      font-family: inherit;
      font-size: 0.75rem;
      min-width: 140px;
    `;
    document.body.appendChild(tooltip);
  }
  return tooltip;
}

function initInteractiveChart(canvas, tooltip, chartType, isEnlarged = false) {
  const { laps, order, driverMap } = raceDataCache;
  const isLap = chartType === 'laptimes';

  const selected = isLap 
    ? raceDataCache.selectedLapDrivers 
    : raceDataCache.selectedPositionDrivers;

  const zoom = isLap 
    ? (raceDataCache.lapTimesZoom || { start: 1, end: null })
    : (raceDataCache.positionsZoom || { start: 1, end: null });

  const maxLap = Math.max(...laps.map(l => l.lap_number).filter(n => !isNaN(n)), 1);
  const start = zoom.start || 1;
  const end = zoom.end || maxLap;

  // Build X-axis labels for the zoomed range
  const xLabels = [];
  for (let l = start; l <= end; l++) {
    xLabels.push(l);
  }
  const maxLen = xLabels.length;

  // Build cumulative position rankings if positions chart
  let positionsByLap = null;
  if (!isLap) {
    const allDriversInSession = [...new Set(laps.map(l => l.driver_number))];
    const driverCumTime = new Map();
    for (const dn of allDriversInSession) {
      const dLaps = laps.filter(l => l.driver_number === dn).sort((a, b) => a.lap_number - b.lap_number);
      let cumTime = 0;
      const cumArr = [];
      for (const l of dLaps) {
        cumTime += (l.lap_duration || 200);
        cumArr.push({ lap: l.lap_number, cumTime, pos: l.position || null });
      }
      driverCumTime.set(dn, cumArr);
    }

    positionsByLap = new Map();
    for (const dn of allDriversInSession) {
      positionsByLap.set(dn, new Array(maxLap).fill(null));
    }

    for (let lap = 1; lap <= maxLap; lap++) {
      const rankings = [];
      for (const dn of allDriversInSession) {
        const cumArr = driverCumTime.get(dn);
        const entry = cumArr.find(c => c.lap === lap);
        if (entry) {
          rankings.push({ dn, cumTime: entry.cumTime, pos: entry.pos });
        }
      }
      rankings.sort((a, b) => (a.pos && b.pos ? a.pos - b.pos : a.cumTime - b.cumTime));
      rankings.forEach((r, idx) => {
        const arr = positionsByLap.get(r.dn);
        if (arr) arr[lap - 1] = idx + 1;
      });
    }
  }

  function getFilteredDatasets() {
    return Array.from(selected).map(driver_number => {
      const d = driverMap.get(driver_number) || {};
      let rawData = [];
      if (isLap) {
        const cleanMode = raceDataCache.cleanPaceMode !== false;
        let sessionBest = Infinity;
        if (cleanMode) {
          for (const sl of laps) {
            if (sl.lap_duration > 0 && !sl.is_pit_out_lap && sl.lap_number > 1 && sl.lap_duration < sessionBest) {
              sessionBest = sl.lap_duration;
            }
          }
        }
        const outlierCap = sessionBest < Infinity ? sessionBest * 1.14 : Infinity;
        const driverLaps = laps.filter(l => l.driver_number === driver_number);
        rawData = new Array(maxLap).fill(null);
        for (const l of driverLaps) {
          if (l.lap_duration && !l.is_pit_out_lap && l.lap_number > 1) {
            if (!cleanMode || l.lap_duration <= outlierCap) {
              rawData[l.lap_number - 1] = l.lap_duration;
            }
          }
        }
      } else {
        rawData = positionsByLap.get(driver_number) || [];
      }

      // Slice the data to the zoomed range [start - 1, end - 1]
      const slicedData = rawData.slice(start - 1, end);

      return {
        label: d.name_acronym || `#${driver_number}`,
        driver_number,
        data: slicedData,
        color: getTeamColor(d.team_colour),
        alpha: isLap ? 0.7 : 0.85,
      };
    });
  }

  function draw(hoveredIndex = undefined) {
    const datasets = withTeammateDashes(getFilteredDatasets());
    const drawFunc = isLap ? drawLineChart : drawPositionChart;
    drawFunc(canvas, datasets, { xLabel: 'Lap', hoveredIndex, xLabels });
  }

  // Bind mouse hover tooltip
  if (canvas && tooltip) {
    const onMouseMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const padLeft = 60;
      const padRight = 20;
      const plotW = rect.width - padLeft - padRight;

      if (mouseX >= padLeft && mouseX <= rect.width - padRight) {
        const plotX = mouseX - padLeft;
        const ratio = plotX / plotW;
        const hoveredIndex = Math.round(ratio * (maxLen - 1));

        if (hoveredIndex >= 0 && hoveredIndex < maxLen) {
          draw(hoveredIndex);

          // Get actual lap number from xLabels
          const lapNumber = xLabels[hoveredIndex];
          const datasets = getFilteredDatasets();

          const lapValues = datasets
            .map(ds => {
              const val = ds.data[hoveredIndex];
              return {
                label: ds.label,
                color: ds.color,
                val
              };
            })
            .filter(item => item.val != null)
            .sort((a, b) => a.val - b.val);

          if (lapValues.length > 0) {
            let tooltipHtml = `<div style="font-weight:700; border-bottom:1px solid rgba(255,255,255,0.08); padding-bottom:4px; margin-bottom:6px; color:#fff;">Lap ${lapNumber}</div>`;
            tooltipHtml += `<div style="display:flex; flex-direction:column; gap:4px;">`;
            lapValues.forEach(item => {
              const valStr = isLap ? formatLapTime(item.val) : `P${item.val}`;
              tooltipHtml += `<div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
                <span style="display:inline-flex; align-items:center; gap:6px;">
                  <span style="width:6px; height:6px; background:${item.color}; border-radius:50%; display:inline-block;"></span>
                  <span style="color:var(--text-secondary);font-weight:600;">${item.label}</span>
                </span>
                <span style="font-family:\'Archivo\', sans-serif; color:#fff; font-weight:700;">${valStr}</span>
              </div>`;
            });
            tooltipHtml += `</div>`;

            tooltip.innerHTML = tooltipHtml;
            tooltip.style.display = 'block';

            // Position tooltip globally relative to viewport to avoid z-index & overflow clipping!
            const tooltipRect = tooltip.getBoundingClientRect();
            let tooltipX = e.clientX + 15;
            let tooltipY = e.clientY + 15;

            // Prevent tooltip from overflowing the viewport boundaries
            if (tooltipX + tooltipRect.width > window.innerWidth) {
              tooltipX = e.clientX - tooltipRect.width - 15;
            }
            if (tooltipY + tooltipRect.height > window.innerHeight) {
              tooltipY = e.clientY - tooltipRect.height - 15;
            }

            tooltip.style.left = `${tooltipX}px`;
            tooltip.style.top = `${tooltipY}px`;
          } else {
            tooltip.style.display = 'none';
          }
        } else {
          tooltip.style.display = 'none';
          draw(undefined);
        }
      } else {
        tooltip.style.display = 'none';
        draw(undefined);
      }
    };

    const onMouseLeave = () => {
      tooltip.style.display = 'none';
      draw(undefined);
    };

    // Remove old listeners by replacing canvas
    const newCanvas = canvas.cloneNode(true);
    canvas.parentNode.replaceChild(newCanvas, canvas);
    canvas = newCanvas;

    canvas.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mouseleave', onMouseLeave);

    // Initial draw
    draw(undefined);
  }
}

function openEnlargedChartModal(chartType) {
  const isLap = chartType === 'laptimes';
  const { laps, order, driverMap } = raceDataCache;

  const selected = isLap 
    ? raceDataCache.selectedLapDrivers 
    : raceDataCache.selectedPositionDrivers;

  const zoom = isLap 
    ? raceDataCache.lapTimesZoom 
    : raceDataCache.positionsZoom;

  const maxLap = Math.max(...laps.map(l => l.lap_number).filter(n => !isNaN(n)), 1);

  // Create full screen overlay modal
  const modal = document.createElement('div');
  modal.id = 'enlarged-chart-modal';
  modal.style = `
    position: fixed;
    top: 0; left: 0; width: 100vw; height: 100vh;
    background: rgba(10, 10, 18, 0.98);
    z-index: 10000;
    display: flex;
    flex-direction: column;
    padding: 24px;
    box-sizing: border-box;
    font-family: inherit;
  `;

  // Get unique drivers
  const allDriversInSession = [...new Set(laps.map(l => l.driver_number))];
  const sessionDriversSorted = order
    .filter(o => allDriversInSession.includes(o.driver_number))
    .map(o => o.driver_number);
  for (const dn of allDriversInSession) {
    if (!sessionDriversSorted.includes(dn)) {
      sessionDriversSorted.push(dn);
    }
  }

  // Generate selector pills HTML
  const pillsHtml = sessionDriversSorted.map(dn => {
    const d = driverMap.get(dn) || {};
    const acronym = d.name_acronym || `#${dn}`;
    const color = getTeamColor(d.team_colour);
    const isChecked = selected.has(dn);
    const activeStyle = isChecked 
      ? `background:${color}22; border-color:${color}; color:#fff; font-weight:700;` 
      : `background:rgba(255,255,255,0.01); border-color:rgba(255,255,255,0.06); color:var(--text-muted);`;

    return `<button class="modal-driver-filter-pill" data-driver="${dn}" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border:1px solid; border-radius:100px; font-family:inherit; font-size:0.75rem; transition:all var(--transition-fast); ${activeStyle}">
      <span style="width:8px; height:8px; background:${color}; border-radius:50%; display:inline-block;"></span>
      ${acronym}
    </button>`;
  }).join('');

  // Dropdown options
  let startOptionsHtml = '';
  let endOptionsHtml = '';
  for (let l = 1; l <= maxLap; l++) {
    startOptionsHtml += `<option value="${l}" ${zoom.start === l ? 'selected' : ''}>Lap ${l}</option>`;
    endOptionsHtml += `<option value="${l}" ${zoom.end === l ? 'selected' : ''}>Lap ${l}</option>`;
  }

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 20px; border-bottom:1px solid rgba(255,255,255,0.08); padding-bottom:12px;">
      <div style="font-family:'Archivo',sans-serif; font-size:1.5rem; font-weight:800; color:#fff;">
        ${isLap ? 'Lap Times' : 'Position Changes'} — Enlarged Focus View
      </div>
      <button id="modal-close-btn" style="background:none; border:none; color:#fff; font-size:1.8rem; cursor:pointer; outline:none; transition:color 150ms ease;">
        <i class="ic ic-close" aria-hidden="true"></i>
      </button>
    </div>

    <div style="display:flex; align-items:center; gap:20px; margin-bottom:16px; flex-wrap:wrap; font-size:0.8rem; border-bottom:1px dashed rgba(255,255,255,0.06); padding-bottom:12px;">
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="color:var(--text-muted); font-weight:600;"><i class="ic ic-zoom" aria-hidden="true"></i> Zoom Focus Section:</span>
        <select id="modal-zoom-start" style="background:var(--bg-secondary); border:1px solid var(--border-subtle); color:#fff; border-radius:4px; padding:4px 10px; font-family:inherit; outline:none; cursor:pointer;">
          ${startOptionsHtml}
        </select>
        <span style="color:var(--text-muted);">to</span>
        <select id="modal-zoom-end" style="background:var(--bg-secondary); border:1px solid var(--border-subtle); color:#fff; border-radius:4px; padding:4px 10px; font-family:inherit; outline:none; cursor:pointer;">
          ${endOptionsHtml}
        </select>
      </div>
      <button id="modal-zoom-reset" style="background:none; border:none; color:var(--f1-red); font-family:inherit; cursor:pointer; font-weight:700; padding:0; display:inline-flex; align-items:center; gap:4px; outline:none;">
        <i class="ic ic-undo" aria-hidden="true"></i> Reset Zoom Focus
      </button>
    </div>

    <div style="font-size:0.8rem; color:var(--text-muted); margin-bottom:12px; font-weight:600;">Filter drivers on chart:</div>
    <div class="modal-pills-container" style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:20px; overflow-y:auto; max-height:80px; padding:4px 0;">
      ${pillsHtml}
    </div>

    <div style="flex:1; width:100%; min-height:0; position:relative; display:flex; justify-content:center;">
      <canvas id="modal-chart-canvas" style="width:100%; height:100%; cursor:crosshair;"></canvas>
    </div>
  `;

  document.body.appendChild(modal);

  const canvas = document.getElementById('modal-chart-canvas');
  const tooltip = getOrCreateGlobalTooltip();

  const drawModal = () => {
    initInteractiveChart(document.getElementById('modal-chart-canvas'), tooltip, chartType, true);
  };

  const close = () => {
    document.removeEventListener('keydown', onEsc);
    modal.remove();
    tooltip.style.display = 'none';
    
    // Re-draw standard page view to refresh it
    const pageContent = document.getElementById('race-detail-content');
    if (isLap) renderLapTimes(pageContent);
    else renderPositions(pageContent);
  };

  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onEsc);

  document.getElementById('modal-close-btn').addEventListener('click', close);

  // Wire modal pills clicking
  modal.querySelectorAll('.modal-driver-filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const dn = parseInt(pill.dataset.driver, 10);
      if (selected.has(dn)) {
        if (selected.size > 1) selected.delete(dn);
      } else {
        selected.add(dn);
      }
      
      // Update pill classes styling
      modal.querySelectorAll('.modal-driver-filter-pill').forEach(p => {
        const pDn = parseInt(p.dataset.driver, 10);
        const pColor = getTeamColor(driverMap.get(pDn).team_colour);
        const isChecked = selected.has(pDn);
        p.style.cssText = isChecked 
          ? `cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border:1px solid; border-radius:100px; font-family:inherit; font-size:0.75rem; transition:all var(--transition-fast); background:${pColor}22; border-color:${pColor}; color:#fff; font-weight:700;` 
          : `cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border:1px solid; border-radius:100px; font-family:inherit; font-size:0.75rem; transition:all var(--transition-fast); background:rgba(255,255,255,0.01); border-color:rgba(255,255,255,0.06); color:var(--text-muted);`;
      });
      drawModal();
    });
  });

  // Wire modal zoom changes
  const mStart = document.getElementById('modal-zoom-start');
  const mEnd = document.getElementById('modal-zoom-end');
  const mReset = document.getElementById('modal-zoom-reset');

  const onModalZoomChange = () => {
    let sVal = parseInt(mStart.value, 10);
    let eVal = parseInt(mEnd.value, 10);
    if (sVal > eVal) {
      eVal = sVal;
      mEnd.value = sVal;
    }
    zoom.start = sVal;
    zoom.end = eVal;
    drawModal();
  };

  mStart.addEventListener('change', onModalZoomChange);
  mEnd.addEventListener('change', onModalZoomChange);

  mReset.addEventListener('click', () => {
    zoom.start = 1;
    zoom.end = maxLap;
    mStart.value = 1;
    mEnd.value = maxLap;
    drawModal();
  });

  // Trigger initial draw
  drawModal();
}

function renderLapTimes(container) {
  const { laps, order, driverMap } = raceDataCache;

  if (!laps || laps.length === 0) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">No lap times for this session</div></div>';
    return;
  }

  const allDriversInSession = [...new Set(laps.map(l => l.driver_number))];
  const sessionDriversSorted = order
    .filter(o => allDriversInSession.includes(o.driver_number))
    .map(o => o.driver_number);
  for (const dn of allDriversInSession) {
    if (!sessionDriversSorted.includes(dn)) {
      sessionDriversSorted.push(dn);
    }
  }

  if (raceDataCache.cleanPaceMode === undefined) {
    raceDataCache.cleanPaceMode = true;
  }

  // Default: top 8 + any pinned favorite driver/team
  if (!raceDataCache.selectedLapDrivers) {
    const initial = new Set(sessionDriversSorted.slice(0, 8));
    for (const dn of sessionDriversSorted) {
      const d = driverMap.get(dn);
      if (d && (isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name))) {
        initial.add(dn);
      }
    }
    raceDataCache.selectedLapDrivers = initial;
  }
  const selected = raceDataCache.selectedLapDrivers;
  const maxLap = Math.max(...laps.map(l => l.lap_number).filter(n => !isNaN(n)), 1);

  if (!raceDataCache.lapTimesZoom) {
    raceDataCache.lapTimesZoom = { start: 1, end: maxLap };
  }
  const zoom = raceDataCache.lapTimesZoom;

  // Compute Session Pace & Consistency Stats
  let sessionBestLap = Infinity;
  let sessionBestDriver = null;
  let sessionBestLapNum = null;
  for (const l of laps) {
    if (l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1 && l.lap_duration < sessionBestLap) {
      sessionBestLap = l.lap_duration;
      sessionBestDriver = l.driver_number;
      sessionBestLapNum = l.lap_number;
    }
  }
  const cleanCutoff = sessionBestLap < Infinity ? sessionBestLap * 1.12 : Infinity;
  let totalCleanCount = 0;

  const paceStats = [];
  for (const dn of sessionDriversSorted) {
    const d = driverMap.get(dn) || {};
    const dClean = laps
      .filter(l => l.driver_number === dn && l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1 && l.lap_duration <= cleanCutoff)
      .map(l => l.lap_duration)
      .sort((a, b) => a - b);
    totalCleanCount += dClean.length;
    if (dClean.length === 0) continue;

    const best = dClean[0];
    const mid = Math.floor(dClean.length / 2);
    const median = dClean.length % 2 !== 0 ? dClean[mid] : (dClean[mid - 1] + dClean[mid]) / 2;
    const avg = dClean.reduce((a, b) => a + b, 0) / dClean.length;
    let stdDev = null;
    if (dClean.length >= 4) {
      const variance = dClean.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / dClean.length;
      stdDev = Math.sqrt(variance);
    }
    const finishPos = order.find(o => o.driver_number === dn)?.position || 99;
    paceStats.push({ dn, d, count: dClean.length, best, median, avg, stdDev, finishPos });
  }

  const minSample = Math.max(3, Math.floor(maxLap * 0.25));
  const qualifiedPace = paceStats.filter(p => p.count >= minSample);
  const bestMedianEntry = (qualifiedPace.length > 0 ? qualifiedPace : paceStats).slice().sort((a, b) => a.median - b.median)[0] || null;
  const mostConsistentEntry = qualifiedPace.filter(p => p.stdDev !== null).sort((a, b) => a.stdDev - b.stdDev)[0] || null;
  const flDrv = sessionBestDriver ? driverMap.get(sessionBestDriver) : null;

  const pillsHtml = sessionDriversSorted.map(dn => {
    const d = driverMap.get(dn) || {};
    const acronym = d.name_acronym || `#${dn}`;
    const color = getTeamColor(d.team_colour);
    const isChecked = selected.has(dn);
    const { isFavD } = isDriverOrTeamFavorite(d);
    const activeStyle = isChecked
      ? `background:${color}22; border-color:${color}; color:#fff; font-weight:700;`
      : `background:rgba(255,255,255,0.01); border-color:rgba(255,255,255,0.06); color:var(--text-muted);`;

    return `<button class="driver-filter-pill" data-driver="${dn}" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border:1px solid; border-radius:100px; font-family:inherit; font-size:0.74rem; transition:all var(--transition-fast); ${activeStyle}">
      <span style="width:8px; height:8px; background:${color}; border-radius:50%; display:inline-block;"></span>
      ${acronym}${isFavD ? ' <i class="ic ic-starred" aria-hidden="true"></i>' : ''}
    </button>`;
  }).join('');

  let startOptionsHtml = '';
  let endOptionsHtml = '';
  for (let l = 1; l <= maxLap; l++) {
    startOptionsHtml += `<option value="${l}" ${zoom.start === l ? 'selected' : ''}>Lap ${l}</option>`;
    endOptionsHtml += `<option value="${l}" ${zoom.end === l ? 'selected' : ''}>Lap ${l}</option>`;
  }

  const fastestMedianRef = bestMedianEntry ? bestMedianEntry.median : null;
  const paceTableRows = paceStats.slice().sort((a, b) => a.median - b.median).map((p, idx) => {
    const color = getTeamColor(p.d.team_colour);
    const { isFavD, isFavT } = isDriverOrTeamFavorite(p.d);
    const delta = fastestMedianRef !== null ? (p.median - fastestMedianRef) : 0;
    const deltaStr = idx === 0 ? '<span style="color:#39b54a;font-weight:800;">Fastest</span>' : `+${delta.toFixed(3)}s/lap`;
    const stdStr = p.stdDev !== null ? `±${p.stdDev.toFixed(3)}s` : '—';
    const stdColor = p.stdDev !== null ? (p.stdDev < 0.45 ? '#39b54a' : p.stdDev < 0.85 ? '#fbbf24' : 'var(--text-secondary)') : 'var(--text-muted)';
    return `
      <tr class="clickable-driver-row ${isFavD ? 'fav-pinned-row' : (isFavT ? 'fav-team-member-row' : '')}" data-driver-number="${p.dn}" style="cursor:pointer;">
        <td class="mono" style="font-size:0.76rem;color:var(--text-muted);">${idx + 1}</td>
        <td>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="width:3px;height:16px;border-radius:2px;background:${color};display:inline-block;"></span>
            <strong style="font-size:0.82rem;">${p.d.name_acronym || `#${p.dn}`}</strong>
            ${isFavD ? '<i class="ic ic-starred fav-inline-star" aria-hidden="true"></i>' : ''}
            <span style="font-size:0.74rem;color:var(--text-muted);">${p.finishPos < 99 ? `(P${p.finishPos})` : ''}</span>
          </div>
        </td>
        <td class="mono" style="font-size:0.78rem;">${formatLapTime(p.best)}</td>
        <td class="mono" style="font-size:0.8rem;font-weight:700;color:var(--text-primary);">${formatLapTime(p.median)}</td>
        <td class="mono" style="font-size:0.76rem;color:var(--text-secondary);">${deltaStr}</td>
        <td class="mono" style="font-size:0.76rem;color:${stdColor};font-weight:700;">${stdStr}</td>
        <td class="mono" style="font-size:0.75rem;color:var(--text-muted);">${p.count}</td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-stopwatch" aria-hidden="true"></i> Fastest Lap</div>
        <div class="rd-kpi-val mono" style="color:#c084fc;">${sessionBestLap < Infinity ? formatLapTime(sessionBestLap) : '—'}</div>
        <div class="rd-kpi-sub">${flDrv ? `${flDrv.name_acronym} • Lap ${sessionBestLapNum}` : '—'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-speed" aria-hidden="true"></i> Best typical lap</div>
        <div class="rd-kpi-val mono" style="color:#39b54a;">${bestMedianEntry ? formatLapTime(bestMedianEntry.median) : '—'}</div>
        <div class="rd-kpi-sub">${bestMedianEntry ? `${bestMedianEntry.d.name_acronym} (${bestMedianEntry.count} clean laps)` : '—'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-target" aria-hidden="true"></i> Most Consistent</div>
        <div class="rd-kpi-val mono" style="color:#38bdf8;">${mostConsistentEntry ? `±${mostConsistentEntry.stdDev.toFixed(2)}s` : '—'}</div>
        <div class="rd-kpi-sub">${mostConsistentEntry ? `${mostConsistentEntry.d.name_acronym} • Smallest variation` : 'Smallest variation between laps'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-filter" aria-hidden="true"></i> Clean laps</div>
        <div class="rd-kpi-val">${totalCleanCount}</div>
        <div class="rd-kpi-sub">Without pit and safety car laps</div>
      </div>
    </div>

    <div class="chart-container" style="position: relative;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: var(--space-xs); flex-wrap:wrap; gap:10px;">
        <div class="chart-title" style="margin-bottom:0;">Pace lap by lap</div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <button type="button" id="laptimes-clean-toggle" class="rd-mini-chip ${raceDataCache.cleanPaceMode ? 'active' : ''}" title="Hide slow laps, such as those behind the safety car">
            <i class="ic ic-laps" aria-hidden="true"></i> Clean Pace Scale
          </button>
          <button id="laptimes-enlarge-btn" class="rd-mini-chip">
            <i class="ic ic-expand" aria-hidden="true"></i> Enlarge Chart
          </button>
        </div>
      </div>

      <div class="rd-chart-toolbar">
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span style="color:var(--text-muted); font-weight:600;"><i class="ic ic-zoom" aria-hidden="true"></i> Lap Range:</span>
          <select id="laptimes-zoom-start" class="rd-mini-select">${startOptionsHtml}</select>
          <span style="color:var(--text-muted);">to</span>
          <select id="laptimes-zoom-end" class="rd-mini-select">${endOptionsHtml}</select>
          <button id="laptimes-zoom-reset" class="rd-text-reset-btn"><i class="ic ic-undo" aria-hidden="true"></i> Reset</button>
        </div>
        <div class="rd-preset-pills">
          <span style="color:var(--text-muted);font-weight:600;">Quick Pick:</span>
          <button type="button" class="rd-preset-btn" data-lap-preset="podium">Podium</button>
          <button type="button" class="rd-preset-btn" data-lap-preset="top5">Top 5</button>
          <button type="button" class="rd-preset-btn" data-lap-preset="top10">Top 10</button>
          <button type="button" class="rd-preset-btn" data-lap-preset="favs"><i class="ic ic-starred" aria-hidden="true"></i> Favorites</button>
          <button type="button" class="rd-preset-btn" data-lap-preset="all">All</button>
        </div>
      </div>

      <div class="driver-filter-pills-container" style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:20px; max-height:86px; overflow-y:auto; padding:4px 0;">
        ${pillsHtml}
      </div>
      <canvas class="chart-canvas" id="laptimes-chart" style="cursor: crosshair;"></canvas>
    </div>

    ${paceStats.length > 0 ? `
      <div class="chart-container" style="margin-top:18px;">
        <div class="chart-title" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <span><i class="ic ic-podium" style="margin-right:6px;" aria-hidden="true"></i> Clean Race Pace &amp; Consistency Ranking</span>
          <span style="font-size:0.74rem;font-weight:500;color:var(--text-muted);">Sorted by typical clean lap. Open a driver for details.</span>
        </div>
        <div style="overflow-x:auto;">
          <table class="results-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Driver</th>
                <th>Best Lap</th>
                <th>Median Pace</th>
                <th>Pace Delta</th>
                <th>Consistency (σ)</th>
                <th>Clean Laps</th>
              </tr>
            </thead>
            <tbody>${paceTableRows}</tbody>
          </table>
        </div>
      </div>
    ` : ''}
  `;

  const canvas = document.getElementById('laptimes-chart');
  const tooltip = getOrCreateGlobalTooltip();

  container.querySelectorAll('.driver-filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const dn = parseInt(pill.dataset.driver, 10);
      if (selected.has(dn)) {
        if (selected.size > 1) selected.delete(dn);
      } else {
        selected.add(dn);
      }
      renderLapTimes(container);
    });
  });

  container.querySelectorAll('[data-lap-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.lapPreset;
      selected.clear();
      if (mode === 'podium') sessionDriversSorted.slice(0, 3).forEach(dn => selected.add(dn));
      else if (mode === 'top5') sessionDriversSorted.slice(0, 5).forEach(dn => selected.add(dn));
      else if (mode === 'top10') sessionDriversSorted.slice(0, 10).forEach(dn => selected.add(dn));
      else if (mode === 'favs') {
        sessionDriversSorted.forEach(dn => {
          const d = driverMap.get(dn);
          if (d && (isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name))) selected.add(dn);
        });
        if (selected.size === 0) sessionDriversSorted.slice(0, 3).forEach(dn => selected.add(dn));
      } else {
        sessionDriversSorted.forEach(dn => selected.add(dn));
      }
      renderLapTimes(container);
    });
  });

  document.getElementById('laptimes-clean-toggle')?.addEventListener('click', () => {
    raceDataCache.cleanPaceMode = !raceDataCache.cleanPaceMode;
    renderLapTimes(container);
  });

  const zStart = document.getElementById('laptimes-zoom-start');
  const zEnd = document.getElementById('laptimes-zoom-end');
  const zReset = document.getElementById('laptimes-zoom-reset');

  const onZoomChange = () => {
    let sVal = parseInt(zStart.value, 10);
    let eVal = parseInt(zEnd.value, 10);
    if (sVal > eVal) {
      eVal = sVal;
      zEnd.value = sVal;
    }
    zoom.start = sVal;
    zoom.end = eVal;
    initInteractiveChart(document.getElementById('laptimes-chart'), tooltip, 'laptimes');
  };

  zStart.addEventListener('change', onZoomChange);
  zEnd.addEventListener('change', onZoomChange);

  zReset.addEventListener('click', () => {
    zoom.start = 1;
    zoom.end = maxLap;
    zStart.value = 1;
    zEnd.value = maxLap;
    initInteractiveChart(document.getElementById('laptimes-chart'), tooltip, 'laptimes');
  });

  document.getElementById('laptimes-enlarge-btn')?.addEventListener('click', () => {
    openEnlargedChartModal('laptimes');
  });

  bindDriverRowClicks(container);
  initInteractiveChart(canvas, tooltip, 'laptimes');
}

function renderPositions(container) {
  const { laps, order, driverMap } = raceDataCache;

  if (!laps || laps.length === 0) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">No positions for this session</div></div>';
    return;
  }

  const allDriversInSession = [...new Set(laps.map(l => l.driver_number))];
  const sessionDriversSorted = order
    .filter(o => allDriversInSession.includes(o.driver_number))
    .map(o => o.driver_number);
  for (const dn of allDriversInSession) {
    if (!sessionDriversSorted.includes(dn)) {
      sessionDriversSorted.push(dn);
    }
  }

  if (!raceDataCache.selectedPositionDrivers) {
    const initial = new Set(sessionDriversSorted.slice(0, 10));
    for (const dn of sessionDriversSorted) {
      const d = driverMap.get(dn);
      if (d && (isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name))) initial.add(dn);
    }
    raceDataCache.selectedPositionDrivers = initial;
  }
  const selected = raceDataCache.selectedPositionDrivers;
  const maxLap = Math.max(...laps.map(l => l.lap_number).filter(n => !isNaN(n)), 1);

  if (!raceDataCache.positionsZoom) {
    raceDataCache.positionsZoom = { start: 1, end: maxLap };
  }
  const zoom = raceDataCache.positionsZoom;

  // Compute lap-by-lap positions for Laps Led & Movers analytics
  const driverCumTime = new Map();
  for (const dn of allDriversInSession) {
    const dLaps = laps.filter(l => l.driver_number === dn).sort((a, b) => a.lap_number - b.lap_number);
    let cumTime = 0;
    const cumArr = [];
    for (const l of dLaps) {
      cumTime += (l.lap_duration || 200);
      cumArr.push({ lap: l.lap_number, cumTime, pos: l.position || null });
    }
    driverCumTime.set(dn, cumArr);
  }

  const lapsLedMap = new Map();
  const driverPeakPos = new Map();
  let leadSwaps = 0;
  let prevLeader = null;

  for (let lap = 1; lap <= maxLap; lap++) {
    const rankings = [];
    for (const dn of allDriversInSession) {
      const entry = driverCumTime.get(dn)?.find(c => c.lap === lap);
      if (entry) rankings.push({ dn, cumTime: entry.cumTime, pos: entry.pos });
    }
    rankings.sort((a, b) => (a.pos && b.pos ? a.pos - b.pos : a.cumTime - b.cumTime));
    if (rankings.length > 0) {
      const leaderDn = rankings[0].dn;
      lapsLedMap.set(leaderDn, (lapsLedMap.get(leaderDn) || 0) + 1);
      if (prevLeader !== null && prevLeader !== leaderDn) leadSwaps++;
      prevLeader = leaderDn;
    }
    rankings.forEach((r, idx) => {
      const pos = idx + 1;
      const curBest = driverPeakPos.get(r.dn);
      if (!curBest || pos < curBest) driverPeakPos.set(r.dn, pos);
    });
  }

  const gridMap = computeStartingGridMap();
  const moversList = [];
  for (const o of order) {
    if (o.status === 'DNS') continue;
    const startP = gridMap.get(o.driver_number) || null;
    const finishP = o.position;
    const peakP = driverPeakPos.get(o.driver_number) || finishP;
    const net = (startP && o.status === 'FINISHED' && typeof finishP === 'number') ? (startP - finishP) : 0;
    moversList.push({ dn: o.driver_number, startP, finishP, peakP, status: o.status, net });
  }
  const topGainer = moversList.filter(m => m.status === 'FINISHED').slice().sort((a, b) => b.net - a.net)[0] || null;
  const topDropper = moversList.filter(m => m.status === 'FINISHED').slice().sort((a, b) => a.net - b.net)[0] || null;

  const leadersSorted = Array.from(lapsLedMap.entries()).sort((a, b) => b[1] - a[1]);
  const topLeader = leadersSorted[0] ? { d: driverMap.get(leadersSorted[0][0]), laps: leadersSorted[0][1] } : null;

  // Build Laps Led Proportional Strip
  let lapsLedBarHtml = '';
  if (leadersSorted.length > 0) {
    const totalLed = leadersSorted.reduce((s, [, c]) => s + c, 0) || 1;
    const segs = leadersSorted.map(([dn, count]) => {
      const d = driverMap.get(dn) || {};
      const col = getTeamColor(d.team_colour);
      const pct = ((count / totalLed) * 100).toFixed(1);
      return `<div class="rd-laps-led-seg" style="width:${pct}%;background:${col};" title="${d.full_name || d.name_acronym}: Led ${count} of ${totalLed} laps (${pct}%)">
        <span>${d.name_acronym || `#${dn}`} (${count}L)</span>
      </div>`;
    }).join('');
    lapsLedBarHtml = `
      <div class="rd-laps-led-card">
        <div class="rd-laps-led-header">
          <span><i class="ic ic-crown" style="color:#ffd700;margin-right:6px;" aria-hidden="true"></i> Laps Led Distribution</span>
          <span style="color:var(--text-muted);font-size:0.74rem;">${leadersSorted.length} Leader${leadersSorted.length !== 1 ? 's' : ''} • ${leadSwaps} Lead Swap${leadSwaps !== 1 ? 's' : ''}</span>
        </div>
        <div class="rd-laps-led-track">${segs}</div>
      </div>
    `;
  }

  const pillsHtml = sessionDriversSorted.map(dn => {
    const d = driverMap.get(dn) || {};
    const acronym = d.name_acronym || `#${dn}`;
    const color = getTeamColor(d.team_colour);
    const isChecked = selected.has(dn);
    const { isFavD } = isDriverOrTeamFavorite(d);
    const activeStyle = isChecked
      ? `background:${color}22; border-color:${color}; color:#fff; font-weight:700;`
      : `background:rgba(255,255,255,0.01); border-color:rgba(255,255,255,0.06); color:var(--text-muted);`;

    return `<button class="driver-pos-filter-pill" data-driver="${dn}" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border:1px solid; border-radius:100px; font-family:inherit; font-size:0.74rem; transition:all var(--transition-fast); ${activeStyle}">
      <span style="width:8px; height:8px; background:${color}; border-radius:50%; display:inline-block;"></span>
      ${acronym}${isFavD ? ' <i class="ic ic-starred" aria-hidden="true"></i>' : ''}
    </button>`;
  }).join('');

  let startOptionsHtml = '';
  let endOptionsHtml = '';
  for (let l = 1; l <= maxLap; l++) {
    startOptionsHtml += `<option value="${l}" ${zoom.start === l ? 'selected' : ''}>Lap ${l}</option>`;
    endOptionsHtml += `<option value="${l}" ${zoom.end === l ? 'selected' : ''}>Lap ${l}</option>`;
  }

  const gainD = topGainer ? driverMap.get(topGainer.dn) : null;
  const dropD = topDropper ? driverMap.get(topDropper.dn) : null;

  container.innerHTML = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-crown" style="color:#ffd700;" aria-hidden="true"></i> Most Laps Led</div>
        <div class="rd-kpi-val">${topLeader ? `${topLeader.d?.name_acronym || '—'} (${topLeader.laps}L)` : '—'}</div>
        <div class="rd-kpi-sub">${leadersSorted.length} different leader${leadersSorted.length === 1 ? '' : 's'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-swap" aria-hidden="true"></i> Lead Changes</div>
        <div class="rd-kpi-val">${leadSwaps}</div>
        <div class="rd-kpi-sub">Counted at the end of each lap</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-up" aria-hidden="true"></i> Biggest Climber</div>
        <div class="rd-kpi-val" style="color:#39b54a;">${topGainer && topGainer.net > 0 ? `${gainD?.name_acronym} +${topGainer.net}` : '—'}</div>
        <div class="rd-kpi-sub">${topGainer && topGainer.net > 0 ? `P${topGainer.startP} → P${topGainer.finishP}` : 'Grid vs Finish'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-down" aria-hidden="true"></i> Biggest Drop</div>
        <div class="rd-kpi-val" style="color:${topDropper && topDropper.net < 0 ? '#f87171' : 'var(--text-primary)'};">${topDropper && topDropper.net < 0 ? `${dropD?.name_acronym} ${topDropper.net}` : '—'}</div>
        <div class="rd-kpi-sub">${topDropper && topDropper.net < 0 ? `P${topDropper.startP} → P${topDropper.finishP}` : 'Classified Finishers'}</div>
      </div>
    </div>

    ${lapsLedBarHtml}

    <div class="chart-container" style="position: relative;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: var(--space-xs); flex-wrap:wrap; gap:12px;">
        <div class="chart-title" style="margin-bottom:0;">Position on every lap</div>
        <button id="positions-enlarge-btn" class="rd-mini-chip">
          <i class="ic ic-expand" aria-hidden="true"></i> Enlarge Chart
        </button>
      </div>

      <div class="rd-chart-toolbar">
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span style="color:var(--text-muted); font-weight:600;"><i class="ic ic-zoom" aria-hidden="true"></i> Lap Range:</span>
          <select id="positions-zoom-start" class="rd-mini-select">${startOptionsHtml}</select>
          <span style="color:var(--text-muted);">to</span>
          <select id="positions-zoom-end" class="rd-mini-select">${endOptionsHtml}</select>
          <button id="positions-zoom-reset" class="rd-text-reset-btn"><i class="ic ic-undo" aria-hidden="true"></i> Reset</button>
        </div>
        <div class="rd-preset-pills">
          <span style="color:var(--text-muted);font-weight:600;">Quick Pick:</span>
          <button type="button" class="rd-preset-btn" data-pos-preset="podium">Podium</button>
          <button type="button" class="rd-preset-btn" data-pos-preset="top10">Top 10</button>
          <button type="button" class="rd-preset-btn" data-pos-preset="movers">Biggest Movers</button>
          <button type="button" class="rd-preset-btn" data-pos-preset="favs"><i class="ic ic-starred" aria-hidden="true"></i> Favorites</button>
          <button type="button" class="rd-preset-btn" data-pos-preset="all">All</button>
        </div>
      </div>

      <div class="driver-filter-pills-container" style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:20px; max-height:86px; overflow-y:auto; padding:4px 0;">
        ${pillsHtml}
      </div>
      <canvas class="chart-canvas" id="positions-chart" style="cursor: crosshair;"></canvas>
    </div>
  `;

  const canvas = document.getElementById('positions-chart');
  const tooltip = getOrCreateGlobalTooltip();

  container.querySelectorAll('.driver-pos-filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const dn = parseInt(pill.dataset.driver, 10);
      if (selected.has(dn)) {
        if (selected.size > 1) selected.delete(dn);
      } else {
        selected.add(dn);
      }
      renderPositions(container);
    });
  });

  container.querySelectorAll('[data-pos-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.posPreset;
      selected.clear();
      if (mode === 'podium') sessionDriversSorted.slice(0, 3).forEach(dn => selected.add(dn));
      else if (mode === 'top10') sessionDriversSorted.slice(0, 10).forEach(dn => selected.add(dn));
      else if (mode === 'movers') {
        moversList.slice().sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 6).forEach(m => selected.add(m.dn));
        if (selected.size === 0) sessionDriversSorted.slice(0, 5).forEach(dn => selected.add(dn));
      } else if (mode === 'favs') {
        sessionDriversSorted.forEach(dn => {
          const d = driverMap.get(dn);
          if (d && (isFavoriteDriver(d.name_acronym) || isFavoriteTeam(d.team_name))) selected.add(dn);
        });
        if (selected.size === 0) sessionDriversSorted.slice(0, 3).forEach(dn => selected.add(dn));
      } else {
        sessionDriversSorted.forEach(dn => selected.add(dn));
      }
      renderPositions(container);
    });
  });

  const zStart = document.getElementById('positions-zoom-start');
  const zEnd = document.getElementById('positions-zoom-end');
  const zReset = document.getElementById('positions-zoom-reset');

  const onZoomChange = () => {
    let sVal = parseInt(zStart.value, 10);
    let eVal = parseInt(zEnd.value, 10);
    if (sVal > eVal) {
      eVal = sVal;
      zEnd.value = sVal;
    }
    zoom.start = sVal;
    zoom.end = eVal;
    initInteractiveChart(document.getElementById('positions-chart'), tooltip, 'positions');
  };

  zStart.addEventListener('change', onZoomChange);
  zEnd.addEventListener('change', onZoomChange);

  zReset.addEventListener('click', () => {
    zoom.start = 1;
    zoom.end = maxLap;
    zStart.value = 1;
    zEnd.value = maxLap;
    initInteractiveChart(document.getElementById('positions-chart'), tooltip, 'positions');
  });

  document.getElementById('positions-enlarge-btn')?.addEventListener('click', () => {
    openEnlargedChartModal('positions');
  });

  initInteractiveChart(canvas, tooltip, 'positions');
}

/** Older races have pit stops but no tyre data, so show when and how long, nothing more. */
function renderHistoricalPits(container) {
  const { fullPits: pits, order, driverMap, laps } = raceDataCache;
  if (!pits.length) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">No pit stops recorded for this race</div></div>';
    return;
  }
  const name = (dn) => driverMap.get(dn)?.name_acronym || `#${dn}`;
  const lapsDone = new Map();
  for (const l of laps || []) lapsDone.set(l.driver_number, Math.max(lapsDone.get(l.driver_number) || 0, l.lap_number || 0));
  const raceLaps = Math.max(...lapsDone.values(), ...pits.map(p => p.lap_number), 1);
  const LONG = 60; // a red flag or a long repair, not a normal stop
  const normal = pits.filter(p => p.lane_duration > 0 && p.lane_duration < LONG).sort((a, b) => a.lane_duration - b.lane_duration);
  const seconds = (p) => !(p.lane_duration > 0) ? '—' : p.lane_duration < LONG ? `${p.lane_duration.toFixed(1)}s` : `${Math.floor(p.lane_duration / 60)}m ${String(Math.floor(p.lane_duration % 60)).padStart(2, '0')}s`;
  const byDriver = new Map();
  for (const p of pits) {
    if (!byDriver.has(p.driver_number)) byDriver.set(p.driver_number, []);
    byDriver.get(p.driver_number).push(p);
  }
  const busiest = [...byDriver].sort((a, b) => b[1].length - a[1].length)[0];
  const avg = normal.length ? normal.reduce((s, p) => s + p.lane_duration, 0) / normal.length : null;

  container.innerHTML = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Quickest pit visit</div><div class="rd-kpi-val">${normal[0] ? seconds(normal[0]) : '—'}</div><div class="rd-kpi-sub">${normal[0] ? `${name(normal[0].driver_number)}, lap ${normal[0].lap_number}` : ''}</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Average</div><div class="rd-kpi-val">${avg ? `${avg.toFixed(1)}s` : '—'}</div><div class="rd-kpi-sub">In the pit lane</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Total stops</div><div class="rd-kpi-val">${pits.length}</div><div class="rd-kpi-sub">By ${byDriver.size} drivers</div></div>
      <div class="rd-kpi-tile"><div class="rd-kpi-label">Most stops</div><div class="rd-kpi-val">${busiest[1].length}</div><div class="rd-kpi-sub">${name(busiest[0])}</div></div>
    </div>
    <div class="op-list">
      ${(order || []).map(o => {
        const stops = (byDriver.get(o.driver_number) || []).sort((a, b) => a.lap_number - b.lap_number);
        const total = Math.min(raceLaps, lapsDone.get(o.driver_number) || raceLaps);
        if (!stops.length && total < 2) return '';
        return `<div class="op-row" style="--team:${getTeamColor(driverMap.get(o.driver_number)?.team_colour)}">
          <b>${name(o.driver_number)}</b>
          <div class="op-main">
            <div class="op-track" aria-hidden="true"><span style="width:${(total / raceLaps) * 100}%"></span>${stops.map(p => `<i style="left:${(p.lap_number / raceLaps) * 100}%"></i>`).join('')}</div>
            <div class="op-stops">${stops.length ? stops.map(p => `<span>Lap ${p.lap_number} <b>${seconds(p)}</b></span>`).join('') : '<span>No stops</span>'}</div>
          </div>
        </div>`;
      }).join('')}
    </div>
    <p class="tl-note">Times cover the whole trip through the pit lane, not just the tyre change. Long ones are usually red flags or repairs. Tyre types aren't recorded for seasons before 2023.</p>`;
}

function renderStrategy(container) {
  const { stints, pits, order, driverMap, laps } = raceDataCache;

  if (!stints || stints.length === 0) {
    container.innerHTML = '<div class="no-data"><div class="no-data-icon"><i class="ic ic-tyre" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div><div class="no-data-text">No tyre data for this session</div></div>';
    return;
  }

  const maxLapFromLaps = (laps && laps.length > 0) ? Math.max(...laps.map(l => l.lap_number || 0).filter(n => !isNaN(n)), 1) : 1;
  const maxLapFromStints = Math.max(...stints.map(s => s.lap_end || s.lap_start || 1), 1);
  const maxLap = Math.max(maxLapFromLaps, maxLapFromStints, 1);

  const driverOrder = order && order.length > 0
    ? order.map(o => o.driver_number)
    : [...new Set(stints.map(s => s.driver_number))];

  // Session best lap for clean stint pace cutoff
  let sessionBest = Infinity;
  if (laps) {
    for (const l of laps) {
      if (l.lap_duration > 0 && !l.is_pit_out_lap && l.lap_number > 1 && l.lap_duration < sessionBest) {
        sessionBest = l.lap_duration;
      }
    }
  }
  const cleanPaceCap = sessionBest < Infinity ? sessionBest * 1.12 : Infinity;

  // Index laps & pits by driver
  const lapsByDriver = new Map();
  if (laps) {
    for (const l of laps) {
      if (!lapsByDriver.has(l.driver_number)) lapsByDriver.set(l.driver_number, []);
      lapsByDriver.get(l.driver_number).push(l);
    }
  }

  const pitsByDriver = new Map();
  const validPitRecords = [];
  if (pits) {
    for (const p of pits) {
      if (!pitsByDriver.has(p.driver_number)) pitsByDriver.set(p.driver_number, []);
      pitsByDriver.get(p.driver_number).push(p);

      const stopSec = p.stop_duration ? parseFloat(p.stop_duration) : NaN;
      const laneSec = parseFloat(p.lane_duration ?? p.pit_duration);
      const primaryDur = (!isNaN(stopSec) && stopSec > 1.2 && stopSec < 60)
        ? stopSec
        : ((!isNaN(laneSec) && laneSec > 8 && laneSec < 120) ? laneSec : null);

      if (primaryDur !== null) {
        validPitRecords.push({
          ...p,
          primaryDur,
          isStationary: !isNaN(stopSec) && stopSec > 1.2 && stopSec < 60,
          stopSec: !isNaN(stopSec) ? stopSec : null,
          laneSec: !isNaN(laneSec) ? laneSec : null
        });
      }
    }
  }
  validPitRecords.sort((a, b) => a.primaryDur - b.primaryDur);
  const fastestPit = validPitRecords[0] || null;

  // Aggregate compound stats & longest stint
  const compoundStats = new Map();
  let longestStint = null;
  let totalStintLapsAll = 0;

  const normalizeCompound = (raw) => {
    const u = (raw || 'UNKNOWN').toUpperCase();
    if (u.includes('SOFT')) return 'SOFT';
    if (u.includes('MED')) return 'MEDIUM';
    if (u.includes('HARD')) return 'HARD';
    if (u.includes('INTER')) return 'INTERMEDIATE';
    if (u.includes('WET') || u.includes('RAIN')) return 'WET';
    return u;
  };

  // Precompute rich stint objects per driver
  const richStintsByDriver = new Map();

  for (const dn of driverOrder) {
    const rawDriverStints = stints
      .filter(s => s.driver_number === dn)
      .sort((a, b) => (a.stint_number || 0) - (b.stint_number || 0));
    if (rawDriverStints.length === 0) continue;

    const dLaps = lapsByDriver.get(dn) || [];
    const dPits = (pitsByDriver.get(dn) || []).slice().sort((a, b) => a.lap_number - b.lap_number);

    const enriched = rawDriverStints.map((s, idx) => {
      const lapStart = Math.max(1, s.lap_start || 1);
      const lapEnd = Math.max(lapStart, s.lap_end || maxLap);
      const stintLen = lapEnd - lapStart + 1;
      const comp = normalizeCompound(s.compound);
      const compoundClass = getCompoundClass(comp);
      const ageAtStart = typeof s.tyre_age_at_start === 'number' ? s.tyre_age_at_start : 0;
      const isUsed = ageAtStart > 0 || s.tyre_new === false || s.tyre_new === 'false' || s.tyre_new === 0;

      // Compute clean pace within stint
      const sLaps = dLaps.filter(l =>
        l.lap_number >= lapStart &&
        l.lap_number <= lapEnd &&
        l.lap_duration > 0 &&
        !l.is_pit_out_lap &&
        l.lap_number > 1 &&
        l.lap_duration <= cleanPaceCap
      );
      const avgPace = sLaps.length > 0 ? (sLaps.reduce((a, b) => a + b.lap_duration, 0) / sLaps.length) : null;
      let bestStintLap = null;
      let bestStintLapNum = null;
      for (const sl of sLaps) {
        if (!bestStintLap || sl.lap_duration < bestStintLap) {
          bestStintLap = sl.lap_duration;
          bestStintLapNum = sl.lap_number;
        }
      }

      // Compute pace degradation slope (early half vs late half of clean laps if >= 6 clean laps)
      let degPerLap = null;
      if (sLaps.length >= 6) {
        const sortedSLaps = sLaps.slice().sort((a, b) => a.lap_number - b.lap_number);
        const third = Math.max(2, Math.floor(sortedSLaps.length / 3));
        const earlyAvg = sortedSLaps.slice(0, third).reduce((a, b) => a + b.lap_duration, 0) / third;
        const lateAvg = sortedSLaps.slice(-third).reduce((a, b) => a + b.lap_duration, 0) / third;
        const lapSpan = Math.max(1, sortedSLaps[sortedSLaps.length - 1].lap_number - sortedSLaps[0].lap_number);
        degPerLap = (lateAvg - earlyAvg) / lapSpan;
      }

      // Match pit stop at end of this stint (if another stint follows)
      let pitAtEnd = null;
      if (idx < rawDriverStints.length - 1) {
        pitAtEnd = dPits.find(p => Math.abs((p.lap_number || 0) - lapEnd) <= 2) || null;
      }

      // Update global compound stats
      totalStintLapsAll += stintLen;
      if (!compoundStats.has(comp)) {
        compoundStats.set(comp, {
          comp,
          compoundClass,
          stintCount: 0,
          totalLaps: 0,
          maxLen: 0,
          maxDriver: null,
          bestLap: Infinity,
          bestDriver: null,
          cleanSum: 0,
          cleanCount: 0
        });
      }
      const cs = compoundStats.get(comp);
      cs.stintCount++;
      cs.totalLaps += stintLen;
      if (stintLen > cs.maxLen) {
        cs.maxLen = stintLen;
        cs.maxDriver = dn;
      }
      for (const sl of sLaps) {
        cs.cleanSum += sl.lap_duration;
        cs.cleanCount++;
        if (sl.lap_duration < cs.bestLap) {
          cs.bestLap = sl.lap_duration;
          cs.bestDriver = dn;
        }
      }

      if (!longestStint || stintLen > longestStint.stintLen) {
        longestStint = { dn, comp, stintLen, lapStart, lapEnd };
      }

      return {
        stintNumber: s.stint_number || (idx + 1),
        comp,
        compoundClass,
        lapStart,
        lapEnd,
        stintLen,
        isUsed,
        ageAtStart,
        avgPace,
        bestStintLap,
        bestStintLapNum,
        degPerLap,
        pitAtEnd
      };
    });

    richStintsByDriver.set(dn, enriched);
  }

  // Sort compounds by total laps descending
  const compoundList = Array.from(compoundStats.values()).sort((a, b) => b.totalLaps - a.totalLaps);
  const dominantComp = compoundList[0] || null;
  const totalStopsCount = pits ? pits.length : 0;
  const activeDriversCount = Math.max(1, richStintsByDriver.size);
  const avgStopsPerCar = (totalStopsCount / activeDriversCount).toFixed(1);

  const fpDrv = fastestPit ? driverMap.get(fastestPit.driver_number) : null;
  const fpStr = fastestPit
    ? `${fastestPit.primaryDur.toFixed(2)}s`
    : '—';
  const fpSub = fastestPit
    ? `${fpDrv?.name_acronym || `#${fastestPit.driver_number}`} • Lap ${fastestPit.lap_number}${fastestPit.isStationary ? ' (Stop)' : ' (Pit Lane)'}`
    : 'No pit stops recorded';

  const longDrv = longestStint ? driverMap.get(longestStint.dn) : null;

  // Lap ruler ticks
  const tickLaps = [1];
  if (maxLap >= 8) {
    tickLaps.push(Math.round(maxLap * 0.25));
    tickLaps.push(Math.round(maxLap * 0.5));
    tickLaps.push(Math.round(maxLap * 0.75));
  }
  if (maxLap > 1) tickLaps.push(maxLap);

  let html = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-stopwatch" aria-hidden="true"></i> Fastest Pit Stop</div>
        <div class="rd-kpi-val mono" style="color:#fbbf24;">${fpStr}</div>
        <div class="rd-kpi-sub">${fpSub}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-wrench" aria-hidden="true"></i> Total Pit Stops</div>
        <div class="rd-kpi-val">${totalStopsCount}</div>
        <div class="rd-kpi-sub">${avgStopsPerCar} stops per driver</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-tyre" aria-hidden="true"></i> Most used tyre</div>
        <div class="rd-kpi-val">${dominantComp ? dominantComp.comp : '—'}</div>
        <div class="rd-kpi-sub">${dominantComp ? `${Math.round((dominantComp.totalLaps / Math.max(1, totalStintLapsAll)) * 100)}% of laps (${dominantComp.totalLaps}L)` : '—'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-tyre" aria-hidden="true"></i> Longest Stint</div>
        <div class="rd-kpi-val">${longestStint ? `${longestStint.stintLen} Laps` : '—'}</div>
        <div class="rd-kpi-sub">${longestStint ? `${longDrv?.name_acronym || `#${longestStint.dn}`} on ${longestStint.comp}` : '—'}</div>
      </div>
    </div>

    <div class="chart-container">
      <div class="strategy-header-bar">
        <div>
          <div class="chart-title" style="margin-bottom:2px;">Tyres and pit stops</div>
          <div style="font-size:0.74rem;color:var(--text-muted);">Open a row to see that driver’s race.</div>
        </div>
        <div class="strategy-legend-pills">
          <span class="strat-legend-item"><span class="strat-dot soft">S</span> Soft</span>
          <span class="strat-legend-item"><span class="strat-dot medium">M</span> Medium</span>
          <span class="strat-legend-item"><span class="strat-dot hard">H</span> Hard</span>
          <span class="strat-legend-item"><span class="strat-dot intermediate">I</span> Inter</span>
          <span class="strat-legend-item"><span class="strat-dot wet">W</span> Wet</span>
          <span class="strat-legend-item" title="Striped: the tyres were already used"><span class="strat-dot used-demo"></span> Used tyres</span>
        </div>
      </div>

      <!-- Lap Ruler Scale -->
      <div class="strategy-ruler-row">
        <div class="strategy-driver-col ruler-spacer">DRIVER / STOPS</div>
        <div class="strategy-ruler-track">
          ${tickLaps.map((tl, idx) => {
            const pct = maxLap > 1 ? ((tl - 1) / (maxLap - 1)) * 100 : 0;
            const align = idx === 0 ? 'transform:translateX(0);' : (idx === tickLaps.length - 1 ? 'transform:translateX(-100%);' : 'transform:translateX(-50%);');
            return `<span class="strategy-ruler-tick" style="left:${pct}%;${align}">L${tl}</span>`;
          }).join('')}
        </div>
      </div>

      <div class="strategy-timeline enhanced">
  `;

  for (const dn of driverOrder) {
    const driverStints = richStintsByDriver.get(dn);
    if (!driverStints || driverStints.length === 0) continue;

    const d = driverMap.get(dn) || {};
    const teamColor = getTeamColor(d.team_colour);
    const { isFavD, isFavT } = isDriverOrTeamFavorite(d);
    const orderEntry = order ? order.find(o => o.driver_number === dn) : null;
    const posStr = orderEntry
      ? (orderEntry.status === 'DNS' ? 'DNS' : orderEntry.status === 'DSQ' ? 'DSQ' : orderEntry.status === 'DNF' ? 'DNF' : `P${orderEntry.position}`)
      : '';
    const dPits = pitsByDriver.get(dn) || [];
    const stopsCount = dPits.length > 0 ? dPits.length : Math.max(0, driverStints.length - 1);

    html += `
      <div class="strategy-row enhanced ${isFavD ? 'fav-pinned-strat' : (isFavT ? 'fav-team-strat' : '')}" data-driver-number="${dn}" title="Open ${d.full_name || d.name_acronym}'s race">
        <div class="strategy-driver-col">
          <span class="strat-pos-pill ${orderEntry?.position <= 3 && orderEntry?.status === 'FINISHED' ? `p${orderEntry.position}` : ''}">${posStr || '—'}</span>
          <span class="strat-team-bar" style="background:${teamColor}"></span>
          <span class="strategy-driver">${d.name_acronym || `#${dn}`}${isFavD ? ' <i class="ic ic-starred fav-inline-star" aria-hidden="true"></i>' : ''}</span>
          <span class="strat-stops-badge">${stopsCount}S</span>
        </div>
        <div class="strategy-bar-container enhanced">
    `;

    driverStints.forEach((stint, sIdx) => {
      const widthPct = Math.max(2.5, (stint.stintLen / maxLap) * 100);
      const compChar = stint.comp[0] || '?';
      const usedClass = stint.isUsed ? 'used-tyre' : '';
      const pitDurStr = stint.pitAtEnd
        ? (stint.pitAtEnd.stop_duration ? `${parseFloat(stint.pitAtEnd.stop_duration).toFixed(2)}s stop` : ((stint.pitAtEnd.lane_duration ?? stint.pitAtEnd.pit_duration) ? `${parseFloat(stint.pitAtEnd.lane_duration ?? stint.pitAtEnd.pit_duration).toFixed(2)}s pit lane` : `Lap ${stint.pitAtEnd.lap_number}`))
        : '';

      const tooltipPayload = encodeURIComponent(JSON.stringify({
        driver: d.full_name || d.name_acronym || `#${dn}`,
        team: d.team_name || '',
        color: teamColor,
        pos: posStr,
        stintNum: stint.stintNumber,
        comp: stint.comp,
        isUsed: stint.isUsed,
        age: stint.ageAtStart,
        lapStart: stint.lapStart,
        lapEnd: stint.lapEnd,
        len: stint.stintLen,
        avgPace: stint.avgPace ? formatLapTime(stint.avgPace) : null,
        bestLap: stint.bestStintLap ? `${formatLapTime(stint.bestStintLap)} (L${stint.bestStintLapNum})` : null,
        deg: stint.degPerLap !== null ? `${stint.degPerLap >= 0 ? '+' : ''}${stint.degPerLap.toFixed(3)}s/lap` : null,
        pitInfo: stint.pitAtEnd ? `Lap ${stint.pitAtEnd.lap_number} (${pitDurStr})` : null
      }));

      html += `
        <div class="strategy-stint enhanced ${stint.compoundClass} ${usedClass}" style="width:${widthPct}%" data-stint-tip="${tooltipPayload}">
          ${stint.stintLen >= 3 ? `<span class="stint-comp-tag">${compChar}</span><span class="stint-laps-num">${stint.stintLen}</span>` : `<span class="stint-laps-num">${compChar}</span>`}
        </div>
      `;

      if (sIdx < driverStints.length - 1) {
        html += `<div class="strat-pit-divider" title="Pit Stop around Lap ${stint.lapEnd}${pitDurStr ? ` • ${pitDurStr}` : ''}"></div>`;
      }
    });

    html += `</div></div>`;
  }

  html += `</div></div>`;

  // Secondary Grid: Fastest pit stops + Compound Performance Breakdown
  const topPits = validPitRecords.slice(0, 8);
  const bestPitDur = topPits[0]?.primaryDur || 1;

  const pitRowsHtml = topPits.length > 0 ? topPits.map((p, idx) => {
    const d = driverMap.get(p.driver_number) || {};
    const col = getTeamColor(d.team_colour);
    const { isFavD } = isDriverOrTeamFavorite(d);
    const delta = idx === 0 ? 'FASTEST' : `+${(p.primaryDur - bestPitDur).toFixed(2)}s`;
    const barPct = Math.max(35, Math.min(100, (bestPitDur / p.primaryDur) * 100));

    // Identify compound transition around this pit lap
    const dStints = richStintsByDriver.get(p.driver_number) || [];
    let transitionHtml = '';
    const beforeStint = dStints.find(s => Math.abs(s.lapEnd - p.lap_number) <= 2);
    const afterStint = dStints.find(s => Math.abs(s.lapStart - p.lap_number) <= 2 && s !== beforeStint);
    if (beforeStint && afterStint) {
      transitionHtml = `<span class="pit-trans-pill"><span class="strat-dot ${beforeStint.compoundClass}">${beforeStint.comp[0]}</span> → <span class="strat-dot ${afterStint.compoundClass}">${afterStint.comp[0]}</span></span>`;
    }

    return `
      <div class="pit-leader-row ${isFavD ? 'fav-pinned-strat' : ''}">
        <span class="pit-rank ${idx === 0 ? 'p1' : ''}">${idx + 1}</span>
        <span class="strat-team-bar" style="background:${col}"></span>
        <div class="pit-driver-meta">
          <div style="font-weight:700;font-size:0.82rem;color:var(--text-primary);">${d.name_acronym || `#${p.driver_number}`}${isFavD ? ' <i class="ic ic-starred fav-inline-star" aria-hidden="true"></i>' : ''} <span style="font-weight:500;color:var(--text-muted);font-size:0.74rem;">Lap ${p.lap_number}</span></div>
          <div class="pit-speed-bar-wrap"><div class="pit-speed-bar" style="width:${barPct}%;background:${idx === 0 ? '#fbbf24' : col};"></div></div>
        </div>
        ${transitionHtml}
        <div style="text-align:right;">
          <div class="mono" style="font-size:0.84rem;font-weight:800;color:${idx === 0 ? '#fbbf24' : 'var(--text-primary)'};">${p.primaryDur.toFixed(2)}s</div>
          <div class="mono" style="font-size:0.74rem;color:${idx === 0 ? '#39b54a' : 'var(--text-muted)'};font-weight:700;">${delta}</div>
        </div>
      </div>
    `;
  }).join('') : '<div style="color:var(--text-muted);font-size:0.8rem;padding:12px 0;">No timed pit stops recorded for this session.</div>';

  const compoundCardsHtml = compoundList.map(cs => {
    const sharePct = Math.round((cs.totalLaps / Math.max(1, totalStintLapsAll)) * 100);
    const avgLen = (cs.totalLaps / Math.max(1, cs.stintCount)).toFixed(1);
    const avgCleanPace = cs.cleanCount > 0 ? formatLapTime(cs.cleanSum / cs.cleanCount) : '—';
    const bestLapStr = cs.bestLap < Infinity ? formatLapTime(cs.bestLap) : '—';
    const bestDrv = cs.bestDriver ? driverMap.get(cs.bestDriver)?.name_acronym : '';
    const maxDrv = cs.maxDriver ? driverMap.get(cs.maxDriver)?.name_acronym : '';

    return `
      <div class="compound-stat-card">
        <div class="compound-card-top">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="strat-dot lg ${cs.compoundClass}">${cs.comp[0]}</span>
            <div>
              <div style="font-weight:800;font-size:0.86rem;color:var(--text-primary);">${cs.comp}</div>
              <div style="font-size:0.74rem;color:var(--text-muted);">${cs.stintCount} Stint${cs.stintCount !== 1 ? 's' : ''} • ${cs.totalLaps} Laps</div>
            </div>
          </div>
          <span class="compound-share-badge">${sharePct}%</span>
        </div>
        <div class="compound-metrics-row">
          <div><span>Avg / Max Stint</span><strong>${avgLen}L / ${cs.maxLen}L${maxDrv ? ` (${maxDrv})` : ''}</strong></div>
          <div><span>Avg Clean Pace</span><strong class="mono">${avgCleanPace}</strong></div>
          <div><span>Fastest Lap</span><strong class="mono">${bestLapStr}${bestDrv ? ` (${bestDrv})` : ''}</strong></div>
        </div>
      </div>
    `;
  }).join('');

  html += `
    <div class="strategy-bottom-grid">
      <div class="chart-container" style="margin-bottom:0;">
        <div class="chart-title"><i class="ic ic-stopwatch" style="margin-right:6px;" aria-hidden="true"></i> Fastest pit stops</div>
        <div class="pit-leaderboard-list">${pitRowsHtml}</div>
      </div>
      <div class="chart-container" style="margin-bottom:0;">
        <div class="chart-title"><i class="ic ic-tyre" style="margin-right:6px;" aria-hidden="true"></i> Pace by tyre</div>
        <div class="compound-cards-stack">${compoundCardsHtml}</div>
      </div>
    </div>
  `;

  container.innerHTML = html;

  // Bind rich hover tooltips on stint bars
  const tooltip = getOrCreateGlobalTooltip();
  container.querySelectorAll('[data-stint-tip]').forEach(el => {
    el.addEventListener('mousemove', (e) => {
      try {
        const info = JSON.parse(decodeURIComponent(el.dataset.stintTip));
        const tyreState = info.isUsed ? `Used (${info.age > 0 ? `${info.age} laps before` : 'lightly'})` : 'New';
        tooltip.innerHTML = `
          <div style="border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:5px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <strong style="color:#fff;font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;">
              <span style="width:8px;height:8px;border-radius:50%;background:${info.color};display:inline-block;"></span>
              ${info.driver}
            </strong>
            <span style="font-size:0.74rem;color:var(--text-muted);font-weight:700;">${info.pos}</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:3px;font-size:0.74rem;">
            <div><span style="color:var(--text-muted);">Stint #${info.stintNum}:</span> <strong style="color:#fff;">${info.comp}</strong> <span style="color:var(--text-secondary);">(${tyreState})</span></div>
            <div><span style="color:var(--text-muted);">Range:</span> <strong class="mono" style="color:#fff;">Lap ${info.lapStart} → ${info.lapEnd} (${info.len} Laps)</strong></div>
            ${info.avgPace ? `<div><span style="color:var(--text-muted);">Avg Clean Pace:</span> <strong class="mono" style="color:#39b54a;">${info.avgPace}</strong></div>` : ''}
            ${info.bestLap ? `<div><span style="color:var(--text-muted);">Best Stint Lap:</span> <strong class="mono" style="color:#c084fc;">${info.bestLap}</strong></div>` : ''}
            ${info.deg ? `<div><span style="color:var(--text-muted);">Pace Trend:</span> <strong class="mono" style="color:#38bdf8;">${info.deg}</strong></div>` : ''}
            ${info.pitInfo ? `<div style="margin-top:2px;padding-top:3px;border-top:1px dashed rgba(255,255,255,0.08);"><span style="color:#fbbf24;"><i class="ic ic-wrench" aria-hidden="true"></i> Pit Stop:</span> <strong class="mono" style="color:#fff;">${info.pitInfo}</strong></div>` : ''}
          </div>
        `;
        tooltip.style.display = 'block';
        const rect = tooltip.getBoundingClientRect();
        let tx = e.clientX + 14;
        let ty = e.clientY + 14;
        if (tx + rect.width > window.innerWidth) tx = e.clientX - rect.width - 14;
        if (ty + rect.height > window.innerHeight) ty = e.clientY - rect.height - 14;
        tooltip.style.left = `${tx}px`;
        tooltip.style.top = `${ty}px`;
      } catch { /* ignore */ }
    });
    el.addEventListener('mouseleave', () => {
      tooltip.style.display = 'none';
    });
  });

  // Clicking a strategy row opens the driver race deep-dive modal
  container.querySelectorAll('.strategy-row.enhanced[data-driver-number]').forEach(row => {
    row.addEventListener('click', () => {
      tooltip.style.display = 'none';
      showRaceDriverDetail(parseInt(row.dataset.driverNumber, 10));
    });
  });
}

function renderOvertakes(container) {
  if (raceDataCache.overtakes && raceDataCache.laps) {
    raceDataCache.overtakes = enrichOvertakesWithLaps(raceDataCache.overtakes, raceDataCache.laps);
  }
  const { overtakes, driverMap } = raceDataCache;

  if (!overtakes || overtakes.length === 0) {
    container.innerHTML = '<div class="no-data"><div class="no-data-icon"><i class="ic ic-car" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div><div class="no-data-text">No overtakes for this session</div></div>';
    return;
  }

  if (!raceDataCache.overtakeFilterMode) raceDataCache.overtakeFilterMode = 'all';
  if (!raceDataCache.overtakeDriverFilter) raceDataCache.overtakeDriverFilter = 'all';

  const sorted = [...overtakes].sort((a, b) => {
    const timeA = new Date(a.date).getTime();
    const timeB = new Date(b.date).getTime();
    if (timeA !== timeB) return timeA - timeB;
    return (a.lap_number || 0) - (b.lap_number || 0);
  });

  // Compute overtake analytics
  const madeMap = new Map();
  const lostMap = new Map();
  const byLapMap = new Map();
  let podiumPasses = 0;

  for (const ot of sorted) {
    madeMap.set(ot.overtaking_driver_number, (madeMap.get(ot.overtaking_driver_number) || 0) + 1);
    lostMap.set(ot.overtaken_driver_number, (lostMap.get(ot.overtaken_driver_number) || 0) + 1);
    if (ot.lap_number) {
      byLapMap.set(ot.lap_number, (byLapMap.get(ot.lap_number) || 0) + 1);
    }
    if (ot.position <= 3) podiumPasses++;
  }

  const allInvolved = new Set([...madeMap.keys(), ...lostMap.keys()]);
  const balanceList = Array.from(allInvolved).map(dn => {
    const made = madeMap.get(dn) || 0;
    const lost = lostMap.get(dn) || 0;
    return { dn, d: driverMap.get(dn) || {}, made, lost, net: made - lost };
  }).sort((a, b) => b.made - a.made || b.net - a.net);

  const topAttacker = balanceList[0] || null;
  const bestNet = balanceList.slice().sort((a, b) => b.net - a.net)[0] || null;
  const busiestLap = Array.from(byLapMap.entries()).sort((a, b) => b[1] - a[1])[0] || null;

  // Apply active filters
  const mode = raceDataCache.overtakeFilterMode;
  const drvFilter = raceDataCache.overtakeDriverFilter;
  const filteredFeed = sorted.filter(ot => {
    if (drvFilter !== 'all') {
      const targetDn = parseInt(drvFilter, 10);
      if (ot.overtaking_driver_number !== targetDn && ot.overtaken_driver_number !== targetDn) return false;
    }
    if (mode === 'podium') return ot.position <= 3;
    if (mode === 'points') return ot.position <= 10;
    if (mode === 'favs') {
      const d1 = driverMap.get(ot.overtaking_driver_number);
      const d2 = driverMap.get(ot.overtaken_driver_number);
      return (d1 && (isFavoriteDriver(d1.name_acronym) || isFavoriteTeam(d1.team_name))) ||
             (d2 && (isFavoriteDriver(d2.name_acronym) || isFavoriteTeam(d2.team_name)));
    }
    return true;
  });

  const driverSelectOptions = balanceList.map(item => {
    const acr = item.d.name_acronym || `#${item.dn}`;
    const name = item.d.full_name || acr;
    return `<option value="${item.dn}" ${String(drvFilter) === String(item.dn) ? 'selected' : ''}>${acr} — ${name} (${item.made}▲ / ${item.lost}▼)</option>`;
  }).join('');

  const topMoversChips = balanceList.slice(0, 6).map(item => {
    const col = getTeamColor(item.d.team_colour);
    const netStr = item.net > 0 ? `+${item.net}` : `${item.net}`;
    const netCol = item.net > 0 ? '#39b54a' : (item.net < 0 ? '#f87171' : 'var(--text-muted)');
    return `
      <button type="button" class="ot-balance-chip ${String(drvFilter) === String(item.dn) ? 'active' : ''}" data-ot-driver-chip="${item.dn}">
        <span style="width:7px;height:7px;border-radius:50%;background:${col};"></span>
        <strong>${item.d.name_acronym || `#${item.dn}`}</strong>
        <span class="mono" style="font-size:0.74rem;color:var(--text-secondary);">${item.made}▲ ${item.lost}▼</span>
        <span class="mono" style="font-size:0.74rem;font-weight:800;color:${netCol};">(${netStr})</span>
      </button>
    `;
  }).join('');

  let html = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-overtake" aria-hidden="true"></i> Total Passes</div>
        <div class="rd-kpi-val">${sorted.length}</div>
        <div class="rd-kpi-sub">${podiumPasses} for a top-3 place</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-overtake" aria-hidden="true"></i> Most overtakes</div>
        <div class="rd-kpi-val">${topAttacker ? `${topAttacker.d.name_acronym || `#${topAttacker.dn}`} (${topAttacker.made})` : '—'}</div>
        <div class="rd-kpi-sub">${topAttacker ? `Lost ${topAttacker.lost} • Net ${topAttacker.net >= 0 ? '+' : ''}${topAttacker.net}` : 'Most passes made'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-positions" aria-hidden="true"></i> Best balance</div>
        <div class="rd-kpi-val" style="color:#39b54a;">${bestNet ? `${bestNet.d.name_acronym || `#${bestNet.dn}`} +${Math.max(0, bestNet.net)}` : '—'}</div>
        <div class="rd-kpi-sub">${bestNet ? `${bestNet.made} made, ${bestNet.lost} lost` : 'Made minus lost'}</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-laps" aria-hidden="true"></i> Busiest lap</div>
        <div class="rd-kpi-val">${busiestLap ? `Lap ${busiestLap[0]}` : '—'}</div>
        <div class="rd-kpi-sub">${busiestLap ? `${busiestLap[1]} overtakes` : '—'}</div>
      </div>
    </div>

    <div class="chart-container">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px;">
        <div class="chart-title" style="margin-bottom:0;">Overtakes (${filteredFeed.length}${filteredFeed.length !== sorted.length ? ` of ${sorted.length}` : ''})</div>
        <select id="ot-driver-select" class="rd-mini-select" style="min-width:190px;">
          <option value="all">All Drivers (${sorted.length} Passes)</option>
          ${driverSelectOptions}
        </select>
      </div>

      <div class="rd-preset-pills" style="margin-bottom:12px;">
        <button type="button" class="rd-preset-btn ${mode === 'all' ? 'active' : ''}" data-ot-mode="all">All</button>
        <button type="button" class="rd-preset-btn ${mode === 'podium' ? 'active' : ''}" data-ot-mode="podium"><i class="ic ic-crown" aria-hidden="true"></i> Lead &amp; Podium</button>
        <button type="button" class="rd-preset-btn ${mode === 'points' ? 'active' : ''}" data-ot-mode="points"><i class="ic ic-target" aria-hidden="true"></i> Points Zone (P1–P10)</button>
        <button type="button" class="rd-preset-btn ${mode === 'favs' ? 'active' : ''}" data-ot-mode="favs"><i class="ic ic-starred" aria-hidden="true"></i> Favorites</button>
      </div>

      <div class="ot-movers-strip">${topMoversChips}</div>

      <div class="overtakes-feed" style="max-height: 480px; overflow-y: auto; display: flex; flex-direction: column; gap: var(--space-sm); padding: var(--space-sm) 0;">
  `;

  if (filteredFeed.length === 0) {
    html += `<div style="text-align:center;color:var(--text-muted);padding:28px 12px;font-size:0.84rem;">No overtakes match this filter.</div>`;
  } else {
    for (const ot of filteredFeed) {
      const overtaker = driverMap.get(ot.overtaking_driver_number);
      const overtaken = driverMap.get(ot.overtaken_driver_number);
      const oName = overtaker ? (overtaker.full_name || overtaker.name_acronym) : `#${ot.overtaking_driver_number}`;
      const tName = overtaken ? (overtaken.full_name || overtaken.name_acronym) : `#${ot.overtaken_driver_number}`;
      const oColor = overtaker ? getTeamColor(overtaker.team_colour) : '#666';
      const isFavO = overtaker && isFavoriteDriver(overtaker.name_acronym);
      const isFavT = overtaken && isFavoriteDriver(overtaken.name_acronym);

      const isLeadChange = ot.position === 1;
      const isPodiumPass = ot.position <= 3 && !isLeadChange;
      const badgeText = isLeadChange ? '<i class="ic ic-crown" aria-hidden="true"></i> Lead' : isPodiumPass ? '<i class="ic ic-podium" aria-hidden="true"></i> Podium' : '';
      const badgeStyle = isLeadChange
        ? 'background: rgba(255, 215, 0, 0.15); border-color: #ffd700; color: #ffd700;'
        : isPodiumPass
          ? 'background: rgba(168, 85, 247, 0.15); border-color: #a855f7; color: #a855f7;'
          : '';

      html += `
        <div class="overtake-item ${isFavO || isFavT ? 'fav-pinned-strat' : ''}" style="border-left: 4px solid ${oColor}; background: var(--bg-card); padding: 12px 16px; border-radius: var(--radius-md); display: flex; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid var(--border-subtle); border-left-color: ${oColor};">
          <div style="display: flex; flex-direction: column; gap: 4px;">
            <div style="font-size: 0.74rem; color: var(--f1-red); font-family: 'Archivo', sans-serif; font-weight: 600; display:flex; align-items:center; gap:8px;">
              <span>${ot.lap_number ? `LAP ${ot.lap_number}` : 'RACE PASS'}</span>
              ${ot.date ? `<span style="color:var(--text-muted);font-weight:500;font-size:0.74rem;">${new Date(ot.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>` : ''}
            </div>
            <div style="font-size: 0.85rem; color: var(--text-primary); line-height: 1.4;">
              <strong>${oName}${isFavO ? ' <i class="ic ic-starred" aria-hidden="true"></i>' : ''}</strong> overtook <strong>${tName}${isFavT ? ' <i class="ic ic-starred" aria-hidden="true"></i>' : ''}</strong>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
            ${badgeText ? `<span style="font-size: 0.74rem; font-weight: 700; padding: 3px 8px; border-radius: 100px; border: 1px solid; ${badgeStyle}">${badgeText}</span>` : ''}
            <div class="overtake-position" style="font-family: 'Archivo', sans-serif; font-weight: 800; font-size: 0.9rem; background: var(--bg-tertiary); border: 1px solid var(--border-subtle); width: 38px; height: 38px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--text-primary);" title="Position gained to P${ot.position}">P${ot.position}</div>
          </div>
        </div>
      `;
    }
  }

  html += '</div></div>';
  container.innerHTML = html;

  document.getElementById('ot-driver-select')?.addEventListener('change', (e) => {
    raceDataCache.overtakeDriverFilter = e.target.value;
    renderOvertakes(container);
  });

  container.querySelectorAll('[data-ot-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      raceDataCache.overtakeFilterMode = btn.dataset.otMode;
      renderOvertakes(container);
    });
  });

  container.querySelectorAll('[data-ot-driver-chip]').forEach(chip => {
    chip.addEventListener('click', () => {
      const target = chip.dataset.otDriverChip;
      raceDataCache.overtakeDriverFilter = String(raceDataCache.overtakeDriverFilter) === String(target) ? 'all' : target;
      renderOvertakes(container);
    });
  });
}

// ── Weather & Environment Renderer ──

async function loadAndRenderWeather(sessionKey, container) {
  if (!container) return;
  const loadId = ++weatherLoadId;
  container.innerHTML = '';
  container.style.display = 'none';

  try {
    const weatherData = await getWeather({ session_key: sessionKey });
    if (loadId !== weatherLoadId || !weatherData || weatherData.length === 0) return;

    // Filter out null/invalid entries
    const validAir = weatherData.map(w => w.air_temperature).filter(v => v !== null && v !== undefined);
    const validTrack = weatherData.map(w => w.track_temperature).filter(v => v !== null && v !== undefined);
    const validHum = weatherData.map(w => w.humidity).filter(v => v !== null && v !== undefined);
    const validWind = weatherData.map(w => w.wind_speed).filter(v => v !== null && v !== undefined);
    const hasRain = weatherData.some(w => w.rainfall === 1 || w.rainfall === true);

    if (validAir.length === 0 && validTrack.length === 0) return;

    const avgAir = validAir.length > 0 ? (validAir.reduce((a, b) => a + b, 0) / validAir.length).toFixed(1) : '–';
    const avgTrack = validTrack.length > 0 ? (validTrack.reduce((a, b) => a + b, 0) / validTrack.length).toFixed(1) : '–';
    const avgHum = validHum.length > 0 ? (validHum.reduce((a, b) => a + b, 0) / validHum.length).toFixed(0) : null;
    const avgWind = validWind.length > 0 ? (validWind.reduce((a, b) => a + b, 0) / validWind.length).toFixed(1) : null;

    container.innerHTML = `
      <div class="weather-item" title="Average Air Temperature"><i class="ic ic-temp" style="margin-right: 5px;" aria-hidden="true"></i>Air: <span>${avgAir}°C</span></div>
      <div class="weather-item" title="Average Track Temperature"><i class="ic ic-road" style="margin-right: 5px;" aria-hidden="true"></i>Track: <span>${avgTrack}°C</span></div>
      ${avgHum ? `<div class="weather-item" title="Average Humidity"><i class="ic ic-drop" style="margin-right: 5px;" aria-hidden="true"></i>Humid: <span>${avgHum}%</span></div>` : ''}
      ${avgWind ? `<div class="weather-item" title="Average Wind Speed"><i class="ic ic-wind" style="margin-right: 5px;" aria-hidden="true"></i>Wind: <span>${avgWind} m/s</span></div>` : ''}
      <div class="weather-item">${hasRain ? '<i class="ic ic-rain" style="margin-right: 5px;" aria-hidden="true"></i><span>Wet</span>' : '<i class="ic ic-sun" style="margin-right: 5px;" aria-hidden="true"></i><span>Dry</span>'}</div>
    `;
    container.style.display = 'flex';
  } catch (err) {
    console.warn('[Race Detail] Failed to render weather:', err);
  }
}

// ── Incidents & Race Control Renderer ──

async function loadAndRenderIncidents(container) {
  const view = snapshotView();
  if (raceDataCache.incidents) {
    renderIncidents(container);
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const incidents = await getRaceControl({ session_key: raceDataCache.sessionKey });
    if (!isStillOpen(view)) return;
    raceDataCache.incidents = incidents;
    renderIncidents(container);
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Race control messages could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

function renderIncidents(container) {
  const { incidents } = raceDataCache;

  if (!incidents || incidents.length === 0) {
    container.innerHTML = '<div class="no-data"><div class="no-data-icon"><i class="ic ic-flagwave" style="font-size:3em; color: var(--border-subtle); margin-bottom: var(--space-xs);" aria-hidden="true"></i></div><div class="no-data-text">No race control messages for this session</div></div>';
    return;
  }

  if (!raceDataCache.incidentCategory) raceDataCache.incidentCategory = 'all';
  if (raceDataCache.incidentQuery === undefined) raceDataCache.incidentQuery = '';

  const sorted = [...incidents].sort((a, b) => new Date(a.date) - new Date(b.date));

  let scCount = 0;
  let flagCount = 0;
  let stewardsCount = 0;

  const classifiedList = sorted.map(inc => {
    const msg = inc.message || '';
    const msgUpper = msg.toUpperCase();
    let catClass = 'incident-info';
    let filterGroup = 'info';
    let icon = '<i class="ic ic-info" style="color: var(--text-muted);" aria-hidden="true"></i>';

    if (inc.flag === 'RED' || msgUpper.includes('RED FLAG') || msgUpper.includes('SUSPENDED')) {
      catClass = 'incident-flag-red';
      filterGroup = 'sc';
      scCount++;
      icon = '<i class="ic ic-flagwave" style="color: var(--f1-red);" aria-hidden="true"></i>';
    } else if (inc.category === 'SafetyCar' || msgUpper.includes('SAFETY CAR') || msgUpper.includes('VSC')) {
      catClass = 'incident-sc';
      filterGroup = 'sc';
      if (msgUpper.includes('DEPLOYED') || msgUpper.includes('ENDING') === false) scCount++;
      icon = '<i class="ic ic-incident" style="color: #ffd000;" aria-hidden="true"></i>';
    } else if (msgUpper.includes('INVESTIGAT') || msgUpper.includes('PENALTY') || msgUpper.includes('STEWARDS') || msgUpper.includes('DELETED')) {
      catClass = 'incident-stewards';
      filterGroup = 'stewards';
      stewardsCount++;
      icon = '<i class="ic ic-gavel" aria-hidden="true"></i>';
    } else if (inc.flag === 'YELLOW' || inc.flag === 'DOUBLE YELLOW' || msgUpper.includes('YELLOW')) {
      catClass = 'incident-flag-yellow';
      filterGroup = 'flags';
      flagCount++;
      icon = '<i class="ic ic-flagwave" style="color: #ffd000;" aria-hidden="true"></i>';
    } else if (inc.flag === 'GREEN' || msgUpper.includes('GREEN FLAG') || msgUpper.includes('CLEAR')) {
      catClass = 'incident-flag-green';
      filterGroup = 'flags';
      icon = '<i class="ic ic-flagwave" style="color: #39b54a;" aria-hidden="true"></i>';
    }

    return { inc, msg, msgUpper, catClass, filterGroup, icon };
  });

  const activeCat = raceDataCache.incidentCategory;
  const query = raceDataCache.incidentQuery.trim().toUpperCase();

  const filtered = classifiedList.filter(item => {
    if (activeCat !== 'all' && item.filterGroup !== activeCat) return false;
    if (query) {
      const lapStr = item.inc.lap_number ? `LAP ${item.inc.lap_number}` : 'PRE-RACE';
      if (!item.msgUpper.includes(query) && !lapStr.includes(query)) return false;
    }
    return true;
  });

  let html = `
    <div class="rd-telemetry-kpi-grid" style="margin-bottom:16px;">
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-signal" aria-hidden="true"></i> Messages</div>
        <div class="rd-kpi-val">${sorted.length}</div>
        <div class="rd-kpi-sub">From FIA race control</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-incident" style="color:#fbbf24;" aria-hidden="true"></i> SC / VSC / Red</div>
        <div class="rd-kpi-val" style="color:${scCount > 0 ? '#fbbf24' : 'var(--text-primary)'};">${scCount}</div>
        <div class="rd-kpi-sub">Safety car and red flags</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-flagwave" style="color:#ffd000;" aria-hidden="true"></i> Yellow flags</div>
        <div class="rd-kpi-val">${flagCount}</div>
        <div class="rd-kpi-sub">Danger on track</div>
      </div>
      <div class="rd-kpi-tile">
        <div class="rd-kpi-label"><i class="ic ic-gavel" aria-hidden="true"></i> Stewards</div>
        <div class="rd-kpi-val" style="color:#38bdf8;">${stewardsCount}</div>
        <div class="rd-kpi-sub">Penalties, investigations, deleted laps</div>
      </div>
    </div>

    <div class="chart-container">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px;">
        <div class="chart-title" style="margin-bottom:0;">Race control messages (${filtered.length}${filtered.length !== sorted.length ? ` of ${sorted.length}` : ''})</div>
        <div class="rd-search-inline">
          <i class="ic ic-search" aria-hidden="true"></i>
          <input type="text" id="inc-search-input" placeholder="Search driver, penalty, lap..." value="${raceDataCache.incidentQuery.replace(/"/g, '&quot;')}">
        </div>
      </div>

      <div class="rd-preset-pills" style="margin-bottom:14px;">
        <button type="button" class="rd-preset-btn ${activeCat === 'all' ? 'active' : ''}" data-inc-cat="all">All (${sorted.length})</button>
        <button type="button" class="rd-preset-btn ${activeCat === 'sc' ? 'active' : ''}" data-inc-cat="sc"><i class="ic ic-incident" aria-hidden="true"></i> SC / VSC / Red</button>
        <button type="button" class="rd-preset-btn ${activeCat === 'stewards' ? 'active' : ''}" data-inc-cat="stewards"><i class="ic ic-gavel" aria-hidden="true"></i> Stewards &amp; Penalties</button>
        <button type="button" class="rd-preset-btn ${activeCat === 'flags' ? 'active' : ''}" data-inc-cat="flags"><i class="ic ic-flagwave" aria-hidden="true"></i> Sector Flags</button>
        <button type="button" class="rd-preset-btn ${activeCat === 'info' ? 'active' : ''}" data-inc-cat="info"><i class="ic ic-info" aria-hidden="true"></i> Track Info</button>
      </div>

      <div class="incidents-feed" style="max-height:520px;overflow-y:auto;">
  `;

  if (filtered.length === 0) {
    html += `<div style="text-align:center;color:var(--text-muted);padding:28px 12px;font-size:0.84rem;">No messages match this filter.</div>`;
  } else {
    filtered.forEach((item, idx) => {
      const { inc, msg, catClass, icon } = item;
      const lapText = inc.lap_number ? `Lap ${inc.lap_number}` : 'Pre-Session';
      const timeStr = new Date(inc.date).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      html += `
        <div class="incident-item ${catClass}" style="animation-delay: ${Math.min(idx * 25, 300)}ms">
          <div class="incident-badge">${icon}</div>
          <div class="incident-card">
            <div class="incident-meta">
              <span class="incident-lap">${lapText}</span>
              <span class="incident-time">${timeStr}</span>
            </div>
            <div class="incident-msg">${msg}</div>
          </div>
        </div>
      `;
    });
  }

  html += '</div></div>';
  container.innerHTML = html;

  container.querySelectorAll('[data-inc-cat]').forEach(btn => {
    btn.addEventListener('click', () => {
      raceDataCache.incidentCategory = btn.dataset.incCat;
      renderIncidents(container);
    });
  });

  const searchEl = document.getElementById('inc-search-input');
  if (searchEl) {
    searchEl.addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      raceDataCache.incidentQuery = e.target.value;
      renderIncidents(container);
      const next = document.getElementById('inc-search-input');
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch { /* ignore */ }
      }
    });
  }
}

// ── Driver pop-up for the open session ──

let activeDriverModalReqId = 0;

/** Load what is missing for one driver, then hand everything to race-driver.js. */
export async function showRaceDriverDetail(driverNumber) {
  if (!raceDataCache) return;
  const cache = raceDataCache;
  const sessionKey = cache.sessionKey;
  const reqId = ++activeDriverModalReqId;
  const order = cache.order || [];
  const driverMap = cache.driverMap || new Map();
  const driverOf = dn => driverMap.get(dn) || { name_acronym: `#${dn}`, full_name: `Driver #${dn}`, team_name: 'Unknown team', team_colour: '666666', headshot_url: '' };
  const idx = order.findIndex(o => o.driver_number === driverNumber);
  const stepTo = o => (o ? { label: surname(driverOf(o.driver_number)), open: () => showRaceDriverDetail(o.driver_number) } : null);

  const sessionType = cache.currentSessionType;
  const isRace = isRaceSession(sessionType);
  const isQuali = isQualifyingSession(sessionType);
  const entry = order[idx] || null;
  const ctx = {
    driver: driverOf(driverNumber), number: driverNumber, entry, order, driverMap, sessionType, isRace, isQuali,
    circuit: cache.meetingInfo?.circuit_short_name || cache.meetingInfo?.country_name || 'this Grand Prix',
    year: Number(cache.meetingInfo?.year) || 2025,
    prev: idx > 0 ? stepTo(order[idx - 1]) : null,
    next: idx >= 0 ? stepTo(order[idx + 1]) : null
  };

  const shown = openRaceDriverLoading(ctx);
  // Closed, moved on to someone else, or another session opened meanwhile
  const isStale = () => reqId !== activeDriverModalReqId || raceDataCache !== cache || cache.sessionKey !== sessionKey || !isProfileOpen(shown);

  try {
    // Laps, stops and tyres are often here already for the whole session; ask only for the rest.
    // An empty answer may be a failed request, so it is not remembered.
    cache.driverTelemetry = cache.driverTelemetry || {};
    const saved = cache.driverTelemetry[driverNumber] = cache.driverTelemetry[driverNumber] || {};
    const ask = { session_key: sessionKey, driver_number: driverNumber };
    const load = async (key, everyone, request) => {
      // Older seasons return every driver's rows, whoever was asked for
      const own = list => (list || []).filter(r => r.driver_number === driverNumber);
      if (everyone?.length) return own(everyone);
      if (!saved[key]?.length) saved[key] = own(await request());
      return saved[key];
    };
    if (!cache.laps?.length && isQuali) {
      const everyLap = await getLaps({ session_key: sessionKey });
      if (isStale()) return;
      cache.laps = everyLap;
    }
    const [stints, pits, laps, positions] = await Promise.all([
      load('stints', cache.stints, () => getStints(ask)),
      load('pits', cache.fullPits || cache.pits, () => loadPits(sessionKey, isRace)),
      load('laps', cache.fullLaps || cache.laps, () => getLaps(ask)),
      isRace ? load('positions', null, () => getPositions(ask)) : []
    ]);

    const [incidents, overtakes] = await Promise.all([
      cache.incidents ? cache.incidents : getRaceControl({ session_key: sessionKey }),
      isRace && !cache.overtakes ? getOvertakes({ session_key: sessionKey }).catch(() => []) : (cache.overtakes || [])
    ]);
    if (isStale()) return;
    cache.incidents = incidents || [];
    if (isRace) cache.overtakes = enrichOvertakesWithLaps(overtakes || [], cache.laps || laps);

    let grid = null;
    if (isRace) {
      const fromPits = (cache.startingGrid || []).some(g => g?.is_pit_lane && Number(g.driver_number) === driverNumber);
      const first = [...positions].sort((a, b) => new Date(a.date) - new Date(b.date))[0];
      grid = fromPits ? 'pit' : (computeStartingGridMap().get(driverNumber) ?? first?.position ?? null);
    }

    let stage = null, partOf = null;
    if (isQuali) {
      const { q3Cutoff, q2Cutoff } = resolveQualifyingCutoffs(order, driverMap, cache.laps);
      stage = getDriverQualiStage(entry || {}, entry?.position ?? 99, q3Cutoff, q2Cutoff);
      const parts = cache.laps ? partitionQualiLaps(cache.laps, driverMap.size) : {};
      const prefix = sessionType === 'Qualifying' ? 'Q' : 'SQ';
      const partByLap = new Map([1, 2, 3].flatMap(n => (parts[`q${n}`] || []).filter(l => l.driver_number === driverNumber).map(l => [l.lap_number, `${prefix}${n}`])));
      partOf = lap => partByLap.get(lap) || '';
    }

    openRaceDriver({
      ...ctx, grid, stage, partOf, laps, pits, stints, positions,
      sessionLaps: cache.laps || [], overtakes: cache.overtakes || [], incidents: cache.incidents, intervals: cache.intervals || []
    });
  } catch (error) {
    console.error('[Race Detail] Driver pop-up failed:', error);
    if (!isStale()) openRaceDriverError(ctx);
  }
}

/**
 * Controller to switch active session detail between any weekend session type.
 * Clears cached telemetry objects so the new session loads fresh telemetry records.
 */
async function switchRaceDetailSession(sessionType) {
  if (!raceDataCache || raceDataCache.currentSessionType === sessionType) return;
  const cache = raceDataCache;
  
  const session = raceDataCache.sessions[sessionType];
  if (!session) return;
  
  const isRace = isRaceSession(sessionType);
  
  const pillsContainer = $('#race-session-pills');
  if (pillsContainer) {
    pillsContainer.querySelectorAll('.session-pill-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.session === sessionType);
    });
  }
  
  raceDataCache.currentSessionType = sessionType;
  raceDataCache.sessionKey = session.session_key;
  raceDataCache.order = session.results || [];
  raceDataCache.resultsLoaded = false;
  
  // Clear lazy-loaded telemetries so they get fetched fresh
  raceDataCache.laps = null;
  raceDataCache.stints = null;
  raceDataCache.pits = null;
  raceDataCache.overtakes = null;
  raceDataCache.incidents = null;
  raceDataCache.intervals = null;
  raceDataCache.startingGrid = null;
  raceDataCache.qualiGapsOrder = null;
  raceDataCache.driverTelemetry = {};
  raceDataCache.telemetry = null;
  raceDataCache.fullLaps = null;
  raceDataCache.fullPits = null;
  raceDataCache.selectedLapDrivers = null;
  raceDataCache.selectedPositionDrivers = null;
  raceDataCache.lapTimesZoom = null;
  raceDataCache.positionsZoom = null;
  raceDataCache.overtakeFilterMode = 'all';
  raceDataCache.overtakeDriverFilter = 'all';
  raceDataCache.incidentCategory = 'all';
  raceDataCache.incidentQuery = '';
  
  // Update tab visibility for new session type
  updateTabVisibility(sessionType);
  
  // Render loading skeleton
  const content = $('#race-detail-content');
  content.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
  
  const weatherBar = $('#race-weather-bar');
  loadAndRenderWeather(session.session_key, weatherBar);
  
  // Fetch fresh drivers for this session
  try {
    const sessionDrivers = await getSessionDrivers(session.session_key);
    if (raceDataCache !== cache || cache.sessionKey !== session.session_key) return;
    if (sessionDrivers && sessionDrivers.length > 0) {
      raceDataCache.drivers = sessionDrivers;
      raceDataCache.driverMap = buildDriverMap(withPhotos(sessionDrivers, cache.meetingInfo.year || new Date(cache.meetingInfo.date_start).getFullYear()));
    }
  } catch (err) {
    console.warn('[Race Detail] Failed to fetch session drivers:', err);
  }
  
  try {
    // Render current active tab layout in skeleton state
    renderTab();
    
    // Background enrichment — fetch laps, pits, overtakes, intervals, and startingGrid
    const [laps, pits, overtakes, intervals, startingGrid] = await Promise.all([
      loadLaps(session.session_key, isRace),
      loadPits(session.session_key, isRace),
      isRace ? getOvertakes({ session_key: session.session_key }) : Promise.resolve([]),
      isRace ? getIntervals({ session_key: session.session_key }) : Promise.resolve([]),
      hasStartingGridTab(sessionType) ? fetchStartingGridForCurrentSession() : Promise.resolve([]),
    ]);
    
    if (raceDataCache && raceDataCache.sessionKey === session.session_key) {
      raceDataCache.laps = raceDataCache.fullLaps || laps;
      raceDataCache.pits = pits;
      raceDataCache.overtakes = enrichOvertakesWithLaps(overtakes, laps);
      raceDataCache.intervals = intervals;
      raceDataCache.startingGrid = startingGrid;
      
      // For qualifying sessions, enrich with official API /session_result [q1, q2, q3] + lap telemetry
      if (isQualifyingSession(sessionType)) {
        const hasApiSegments = (raceDataCache.order || []).some(r => r.hasOfficialSegments);
        const apiOrder = hasApiSegments
          ? raceDataCache.order
          : await getFinishingOrder(session.session_key).catch(() => raceDataCache.order);
        raceDataCache.order = mergeQualifyingOrderWithTelemetry(
          raceDataCache.order,
          apiOrder,
          laps,
          raceDataCache.driverMap,
          sessionType
        );
        if (raceDataCache.sessions && raceDataCache.sessions[sessionType]) {
          raceDataCache.sessions[sessionType].results = raceDataCache.order;
        }
      } else if (!isRace && laps?.length && (!raceDataCache.order || raceDataCache.order.length === 0)) {
        raceDataCache.order = buildQualifyingOrder(laps, raceDataCache.driverMap, sessionType);
      }
      raceDataCache.resultsLoaded = true;
      
      if (currentTab === 'results') {
        renderResults(content);
      } else if (currentTab === 'grid') {
        renderStartingGrid(content);
      } else if (currentTab === 'gaps') {
        loadAndRenderGaps(content);
      } else if (currentTab === 'overtakes') {
        renderOvertakes(content);
      }
    }
  } catch (err) {
    console.warn('[Race Detail] Switch session enrichment failed:', err);
    if (raceDataCache !== cache || cache.sessionKey !== session.session_key) return;
    cache.resultsLoaded = true;
    if (currentTab === 'results') renderResults(content);
  }
}
