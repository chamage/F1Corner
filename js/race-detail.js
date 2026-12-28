// =============================================
// PITCORNER — Race Deep-Dive Section
// Lazy-loads heavy charts and feeds to avoid API timeouts
// =============================================

import { getLaps, getStints, getPits, getOvertakes, getSessionDrivers, getSessionResult, getRaceControl, getWeather, getIntervals, getPositions, getMeetingSessions, getStartingGrid, getFinishingOrder, getHistoricalDetail, getHistoricalLaps, getHistoricalPits, clearSessionsAPICache, getCacheStats } from './api.js';
import { getSeasonData, getResultsForSession, clearMeetingCompilerCache } from './season-data.js';
import { formatLapTime, getTeamColor, isPast, buildDriverMap, $ } from './utils.js';
import { renderTelemetry, stopTelemetry } from './telemetry.js';
import { hasTrack, renderTrack, stopTrack } from './track-view.js';
import { setStandingsRound } from './standings.js';
import { ask } from './ask.js';
import { isProfileOpen, surname } from './profile-modal.js';
import { openRaceDriver, openRaceDriverError, openRaceDriverLoading } from './race-driver.js';
import { loadPhotos, withPhotos } from './driver-photos.js';
import { renderGaps, renderRaceResults, renderSessionResults } from './race-results.js';
import { renderGrid } from './race-grid.js';
import { renderLapTimes, renderPositions } from './race-charts.js';
import { renderPitStops, renderStrategy } from './race-strategy.js';
import { renderOvertakes } from './race-overtakes.js';
import { renderIncidents } from './race-incidents.js';
import { showWeekendTimes } from './weekend-times.js';
import { showButton } from './spoiler-switch.js';
import { isHidden, isHiding } from './spoilers.js';
import { goTo } from './router.js';
import { racePath } from './links.js';

let currentTab = 'results';
let opened = null; // [sessionKey, meetingInfo] on screen or loading
let raceDataCache = null;
let raceDetailLoadId = 0;
let weatherLoadId = 0;

/** Remember what is on screen before a request, to check it's still there afterwards. */
function snapshotView() {
  return { cache: raceDataCache, sessionKey: raceDataCache?.sessionKey, tab: currentTab };
}
function isStillOpen(seen) {
  return raceDataCache === seen.cache && raceDataCache?.sessionKey === seen.sessionKey && currentTab === seen.tab;
}

/** Opens the same race again after the visitor hid or showed results */
export function reopenRaceDetail() {
  if (opened && $('#race-detail').style.display !== 'none') return loadRaceDetail(...opened, { scroll: false });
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

/**
 * How far behind the winner everyone finished, and how many laps they did. The official result counts
 * time penalties and never misses anyone; the live gaps are only for when it isn't out yet.
 */
async function loadGaps(sessionKey) {
  if (getHistoricalDetail(sessionKey)) return [];
  const official = await getSessionResult({ session_key: sessionKey }).catch(() => []);
  if ((official || []).some(r => typeof r.gap_to_leader === 'number' && r.gap_to_leader > 0)) {
    return official.map(r => ({ driver_number: r.driver_number, gap_to_leader: typeof r.gap_to_leader === 'number' ? r.gap_to_leader : null, laps: r.number_of_laps, date: 0 }));
  }
  const last = new Map();
  for (const row of await getIntervals({ session_key: sessionKey }) || []) {
    if (typeof row.gap_to_leader === 'number' && !(new Date(row.date) < new Date(last.get(row.driver_number)?.date))) last.set(row.driver_number, row);
  }
  return [...last.values()];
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

function hiddenHtml(hidden, all) {
  const buttons = [...hidden].sort((a, b) => new Date(a.date_end) - new Date(b.date_end)).map(s => showButton(s, SESSION_LABELS[s.session_name] || s.session_name)).join('');
  return `
    <div class="rd-hidden">
      <p><i class="ic ic-eyeoff" aria-hidden="true"></i><span><b>${hidden.length === 1 ? `The ${hidden[0].session_name.toLowerCase()} result is hidden` : all ? 'The results of this weekend are hidden' : 'Later results of this weekend are hidden'}</b>
        ${hidden.length > 1 ? 'Choose how far you have watched. That session and the ones before it will be shown.' : 'Show it once you have watched it.'}</span></p>
      <div>${buttons}</div>
    </div>`;
}

export async function loadRaceDetail(sessionKey, meetingInfo, { scroll = true } = {}) {
  const loadId = ++raceDetailLoadId;
  opened = [sessionKey, meetingInfo];
  const section = $('#race-detail');
  const header = $('#race-detail-header');
  const content = $('#race-detail-content');
  const weatherBar = $('#race-weather-bar');
  const menu = $('#race-more');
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
    <h3 class="race-detail-title">${meetingInfo.meeting_name}</h3>
    <p>${meetingInfo.circuit_short_name}, ${meetingInfo.country_name}</p>`;
  menu.hidden = true;
  pillsContainer.innerHTML = '';
  $('#race-hidden').innerHTML = '';
  section.classList.remove('is-hidden');
  // Nothing of a race that is now hidden may come back
  if (isHiding()) {
    raceDataCache = null;
    stopTelemetry();
    stopTrack();
  }

  content.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');

  try {
    const year = meetingInfo.year || new Date(meetingInfo.date_start).getFullYear();

    // Trigger weather load instantly in background, unless this session may be hidden
    if (!isHiding()) loadAndRenderWeather(sessionKey, weatherBar);
    else {
      weatherLoadId++;
      weatherBar.innerHTML = '';
    }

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
    const overSessions = allMeetingSessions.filter(s => isPast(s.date_end) && !s.is_cancelled);
    overSessions.sort((a, b) => {
      const orderA = SESSION_ORDER.indexOf(a.session_name);
      const orderB = SESSION_ORDER.indexOf(b.session_name);
      return (orderA === -1 ? 99 : orderA) - (orderB === -1 ? 99 : orderB);
    });
    const completedSessions = overSessions.filter(s => !isHidden(s.date_end)), hidden = overSessions.filter(s => isHidden(s.date_end));
    const nothingToShow = hidden.length > 0 && !completedSessions.length;
    $('#race-hidden').innerHTML = hidden.length ? hiddenHtml(hidden, nothingToShow) : '';
    section.classList.toggle('is-hidden', nothingToShow);
    if (nothingToShow) {
      content.innerHTML = '';
      return;
    }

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

    if (isHiding()) loadAndRenderWeather(defaultSession.session_key || sessionKey, weatherBar);

    // One session needs no buttons
    pillsContainer.innerHTML = completedSessions.length < 2 ? '' : completedSessions.map(s =>
      `<button type="button" class="session-pill-btn ${s.session_name === defaultSessionName ? 'active' : ''}" data-session="${s.session_name}">${SESSION_LABELS[s.session_name] || s.session_name}</button>`).join('');
    pillsContainer.onclick = e => {
      const btn = e.target.closest('[data-session]');
      if (btn) switchRaceDetailSession(btn.dataset.session);
    };

    // Which round this was, counting only weekends with results
    const roundEnds = new Map((seasonData.races || []).filter(r => r.results?.length).map(r => [String(r.meeting_key), r.date_end]));
    const round = [...roundEnds].sort((a, b) => new Date(a[1]) - new Date(b[1])).findIndex(([key]) => key === String(meetingInfo.meeting_key)) + 1;
    const showStandings = round ? () => {
      goTo('standings');
      setStandingsRound(round);
    } : null;

    menu.hidden = false;
    menu.open = false;
    menu.querySelector('[data-act="standings"]').hidden = !showStandings;
    // The page is made within hours after the race
    const page = menu.querySelector('[data-act="page"]'), last = new Date([...roundEnds].find(([key]) => key === String(meetingInfo.meeting_key))?.[1]);
    page.hidden = !(Date.now() - last > 12 * 3600e3 && allMeetingSessions.some(x => x.session_name === 'Race'));
    page.href = racePath(year, meetingInfo.meeting_name);
    menu.onclick = async e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      menu.open = false;
      if (act === 'page') return; // a link
      if (act === 'times') showWeekendTimes(meetingInfo);
      else if (act === 'standings') showStandings();
      else if (await ask({
        title: `Reload the ${meetingInfo.meeting_name}?`,
        text: 'Use this if results look wrong or incomplete. The weekend downloads again, which can take a minute.',
        options: [{ value: true, label: 'Reload' }]
      })) reloadRace();
    };

    const reloadRace = async () => {
      content.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
      try {
        await clearSessionsAPICache(allMeetingSessions.map(s => s.session_key));
        await clearMeetingCompilerCache(year, allMeetingSessions);
        const cacheInfo = document.getElementById('cache-info');
        if (cacheInfo) cacheInfo.textContent = `${((await getCacheStats()).localStorageKB / 1024).toFixed(1)} MB saved on this device`;
        await loadRaceDetail(sessionKey, meetingInfo);
      } catch (err) {
        console.error('[Race Detail] Reload failed:', err);
        renderTab();
        if (await ask({
          title: `The ${meetingInfo.meeting_name} could not be reloaded`,
          text: 'Check your connection and try again.',
          no: 'Close',
          options: [{ value: true, label: 'Try again' }]
        })) reloadRace();
      }
    };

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
      ui: {}, // what was picked on each tab
      showStandings,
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
      isRaceSession(defaultSessionName) ? loadGaps(activeSessionKey) : Promise.resolve([]),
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
          renderOvertakes(content, view());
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

// The menu closes like any other: a press elsewhere or Escape
document.addEventListener('click', e => {
  const menu = $('#race-more');
  if (menu?.open && !menu.contains(e.target)) menu.open = false;
});
document.addEventListener('keydown', e => {
  const menu = $('#race-more');
  if (e.key === 'Escape' && menu?.open) menu.open = false;
});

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
  // On a phone the tabs scroll sideways: keep the chosen one in view
  const chosen = document.querySelector('#race-detail-tabs button.active');
  if (chosen) chosen.parentNode.scrollTo({ left: chosen.offsetLeft - chosen.parentNode.offsetLeft - (chosen.parentNode.clientWidth - chosen.offsetWidth) / 2, behavior: 'smooth' });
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

  if (isRace) renderRaceResults(container, { ...view(), grid: computeStartingGridMap(), showStandings: raceDataCache.showStandings });
  else renderSessionResults(container, { ...view(), quali: isQualifyingSession(sessionType), ...qualiRules() });
}

/** What every tab needs: the data of the open session, and how to open a driver */
const view = () => ({ cache: raceDataCache, open: showRaceDriverDetail });

/** How many go through each part of qualifying, and how far someone got */
function qualiRules() {
  const cutoffs = resolveQualifyingCutoffs(raceDataCache.order, raceDataCache.driverMap, raceDataCache.laps);
  return { cutoffs, stageOf: (entry, place) => getDriverQualiStage(entry, place, cutoffs.q3Cutoff, cutoffs.q2Cutoff) };
}

// ── Lazy-Load Tab Wrappers ──

async function loadAndRenderStartingGrid(container) {
  const seen = snapshotView();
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
    if (!isStillOpen(seen)) return;
    raceDataCache.startingGrid = startingGrid || [];
    if (!raceDataCache.laps && laps) raceDataCache.laps = laps;
    renderStartingGrid(container);
  } catch (e) {
    console.warn('[Starting Grid] Failed to load starting grid:', e);
    if (!isStillOpen(seen)) return;
    raceDataCache.startingGrid = [];
    renderStartingGrid(container);
  }
}

function renderStartingGrid(container) {
  if (!raceDataCache) return;
  const { sessions, currentSessionType, driverMap, startingGrid, laps, order } = raceDataCache;
  const sprint = currentSessionType.startsWith('Sprint');
  const race = sprint ? sessions?.['Sprint'] : sessions?.['Race'];
  const quali = sprint ? (sessions?.['Sprint Qualifying'] || sessions?.['Sprint Shootout']) : sessions?.['Qualifying'];
  const inQuali = isQualifyingSession(currentSessionType);

  renderGrid(container, view(), {
    startingGrid: startingGrid || [],
    qualiOrder: quali?.results?.length ? quali.results : !inQuali ? [] : order?.length ? order : buildQualifyingOrder(laps, driverMap, currentSessionType),
    raceOrder: race?.results?.length ? race.results : isRaceSession(currentSessionType) ? order || [] : [],
    qualiDrivers: quali?.drivers || [],
    raceWord: sprint ? 'sprint' : 'race',
    qualiWord: sprint ? 'sprint qualifying' : 'qualifying'
  });
}

async function loadAndRenderGaps(container) {
  const seen = snapshotView();
  const { sessionKey, driverMap, currentSessionType } = raceDataCache;
  if (!(raceDataCache.order || []).some(r => r.q1 || r.q2 || r.q3 || r.bestLap)) {
    container.innerHTML = Array(5).fill('<div class="skeleton skeleton-row"></div>').join('');
    const [official, laps] = await Promise.all([
      getFinishingOrder(sessionKey).catch(() => raceDataCache.order),
      raceDataCache.laps || loadLaps(sessionKey, false).catch(() => [])
    ]);
    if (!isStillOpen(seen)) return;
    raceDataCache.laps = laps;
    raceDataCache.order = mergeQualifyingOrderWithTelemetry(raceDataCache.order, official, laps, driverMap, currentSessionType);
  }
  renderGaps(container, { ...view(), ...qualiRules() });
}

/** Older races: about 13 small downloads, so show how far along it is. */
async function loadHistoricalLaps(container, seen) {
  const cache = raceDataCache;
  container.innerHTML = '<div class="no-data" role="status"><div class="no-data-text" id="old-laps-progress">Loading every lap of this race. This takes about 10 seconds the first time, then it\'s saved.</div><progress id="old-laps-bar" max="100" value="0"></progress></div>';
  const laps = await getHistoricalLaps(seen.sessionKey, (done, total) => {
    const bar = container.querySelector('#old-laps-bar');
    if (bar && isStillOpen(seen) && total) bar.value = (done / total) * 100;
  });
  if (laps.length && raceDataCache === cache && cache.sessionKey === seen.sessionKey) cache.fullLaps = laps;
  return laps;
}

async function loadAndRenderTelemetry(container) {
  const seen = snapshotView();
  if (!raceDataCache.laps) {
    container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
    const laps = await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)).catch(() => []);
    if (!isStillOpen(seen)) return;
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

/** What the graphs mark besides the laps: safety cars, red flags and pit stops. They come in after the graph is drawn. */
async function loadMarks() {
  const cache = raceDataCache, { sessionKey } = cache;
  const old = getHistoricalDetail(sessionKey);
  const same = () => raceDataCache === cache && cache.sessionKey === sessionKey;
  await Promise.all(old
    ? [old.pits && !cache.fullPits && getHistoricalPits(sessionKey).then(pits => { if (same() && pits) cache.fullPits = pits; })]
    : [
      !cache.incidents && getRaceControl({ session_key: sessionKey }).then(list => { if (same()) cache.incidents ||= list; }),
      !cache.pits && loadPits(sessionKey, true).then(pits => { if (same()) cache.pits ||= pits; })
    ]
  ).catch(err => console.warn('[Race Detail] Some marks for the graph are missing:', err));
}

async function loadAndRenderLapTimes(container) {
  const seen = snapshotView();
  const old = getHistoricalDetail(raceDataCache.sessionKey);
  if (old ? raceDataCache.fullLaps : raceDataCache.laps) {
    renderLapTimes(container, { ...view(), marks: loadMarks });
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const laps = old ? await loadHistoricalLaps(container, seen) : await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType));
    if (!isStillOpen(seen)) return;
    raceDataCache.laps = laps;
    renderLapTimes(container, { ...view(), marks: loadMarks });
  } catch (e) {
    console.warn('[Race Detail] Lap times could not be shown:', e);
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Lap times could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderPositions(container) {
  const seen = snapshotView();
  const old = getHistoricalDetail(raceDataCache.sessionKey);
  if (old ? raceDataCache.fullLaps : raceDataCache.laps) {
    renderPositions(container, { ...view(), grid: computeStartingGridMap(), marks: loadMarks });
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const laps = old ? await loadHistoricalLaps(container, seen) : await loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType));
    if (!isStillOpen(seen)) return;
    raceDataCache.laps = laps;
    renderPositions(container, { ...view(), grid: computeStartingGridMap(), marks: loadMarks });
  } catch (e) {
    console.warn('[Race Detail] Positions could not be shown:', e);
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Positions could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderStrategy(container) {
  const seen = snapshotView();
  if (getHistoricalDetail(raceDataCache.sessionKey)) {
    if (!raceDataCache.fullPits) {
      container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
      const pits = await getHistoricalPits(seen.sessionKey).catch(() => null);
      if (!isStillOpen(seen)) return;
      if (!pits) {
        container.innerHTML = '<div class="no-data"><div class="no-data-text">Pit stops could not be loaded. Open this tab again in a minute.</div></div>';
        return;
      }
      raceDataCache.fullPits = pits;
    }
    renderPitStops(container, view());
    return;
  }
  if (raceDataCache.stints && raceDataCache.pits) {
    renderStrategy(container, view());
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const [stints, pits, laps] = await Promise.all([
      getStints({ session_key: raceDataCache.sessionKey }),
      loadPits(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType)),
      raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType))
    ]);
    if (!isStillOpen(seen)) return;
    raceDataCache.stints = stints;
    raceDataCache.pits = pits;
    raceDataCache.laps = laps;
    renderStrategy(container, view());
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Tyre strategies could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

async function loadAndRenderOvertakes(container) {
  const seen = snapshotView();
  if (raceDataCache.overtakes && raceDataCache.laps) {
    raceDataCache.overtakes = enrichOvertakesWithLaps(raceDataCache.overtakes, raceDataCache.laps);
    renderOvertakes(container, view());
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const [overtakes, laps] = await Promise.all([
      raceDataCache.overtakes ? Promise.resolve(raceDataCache.overtakes) : getOvertakes({ session_key: raceDataCache.sessionKey }),
      raceDataCache.laps ? Promise.resolve(raceDataCache.laps) : loadLaps(raceDataCache.sessionKey, isRaceSession(raceDataCache.currentSessionType))
    ]);
    if (!isStillOpen(seen)) return;
    raceDataCache.laps = laps;
    raceDataCache.overtakes = enrichOvertakesWithLaps(overtakes, laps);
    renderOvertakes(container, view());
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Overtakes could not be loaded. Open this tab again in a minute.</div></div>';
  }
}

// ── Weather & Environment Renderer ──

async function loadAndRenderWeather(sessionKey, container) {
  if (!container) return;
  const loadId = ++weatherLoadId;
  container.innerHTML = '';
  try {
    const rows = await getWeather({ session_key: sessionKey });
    if (loadId !== weatherLoadId || !rows?.length) return;
    const average = key => {
      const values = rows.map(w => w[key]).filter(v => typeof v === 'number');
      return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
    };
    const air = average('air_temperature'), track = average('track_temperature');
    if (air === null && track === null) return;
    const wet = rows.some(w => w.rainfall === true || w.rainfall > 0);
    container.innerHTML = `<i class="ic ic-${wet ? 'rain' : 'sun'}" aria-hidden="true"></i> ${[wet ? 'Rain' : 'Dry', air !== null && `air ${air}°C`, track !== null && `track ${track}°C`].filter(Boolean).join(', ')}`;
  } catch (err) {
    console.warn('[Race Detail] Weather could not be loaded:', err);
  }
}

// ── Incidents & Race Control Renderer ──

async function loadAndRenderIncidents(container) {
  const seen = snapshotView();
  if (raceDataCache.incidents) {
    renderIncidents(container, view());
    return;
  }
  container.innerHTML = Array(4).fill('<div class="skeleton skeleton-row"></div>').join('');
  try {
    const isRace = isRaceSession(raceDataCache.currentSessionType);
    const [incidents, laps] = await Promise.all([
      getRaceControl({ session_key: raceDataCache.sessionKey }),
      raceDataCache.laps || (isRace ? loadLaps(raceDataCache.sessionKey, true).catch(() => null) : null)
    ]);
    if (!isStillOpen(seen)) return;
    raceDataCache.incidents = incidents;
    raceDataCache.laps ||= laps;
    renderIncidents(container, view());
  } catch (e) {
    container.innerHTML = '<div class="no-data"><div class="no-data-text">Race control messages could not be loaded. Open this tab again in a minute.</div></div>';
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
  raceDataCache.driverTelemetry = {};
  raceDataCache.telemetry = null;
  raceDataCache.fullLaps = null;
  raceDataCache.fullPits = null;
  raceDataCache.ui = {};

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
      isRace ? loadGaps(session.session_key) : Promise.resolve([]),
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
        renderOvertakes(content, view());
      }
    }
  } catch (err) {
    console.warn('[Race Detail] Switch session enrichment failed:', err);
    if (raceDataCache !== cache || cache.sessionKey !== session.session_key) return;
    cache.resultsLoaded = true;
    if (currentTab === 'results') renderResults(content);
  }
}
