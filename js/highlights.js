// =============================================
// PITCORNER — Season highlights for the driver and team pop-ups
// Pure rules over standings data that is already loaded: no DOM, no API calls.
// Each rule returns { icon, title, desc }; icon is a name from the .ic set in theme.css.
// =============================================

import { surname } from './profile-modal.js';
import { formatRoundRanges, ordinal } from './utils.js';

const finished = r => (r.status || 'FINISHED') === 'FINISHED';
const times = n => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const GPS = ['Grand Prix', 'Grands Prix'];

/** "Monza", "Monza and Spa", "Monza, Spa and Suzuka"; long lists are cut to "Monza, Spa and 3 more". */
function placeList(names) {
  if (names.length <= 1) return names[0] || '';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

function longestRun(items, test) {
  let run = 0, best = 0;
  for (const item of items) {
    run = test(item) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

const inARow = (run, min) => (run >= min ? `, ${run} of them in a row` : '');

function leaderHighlight(rounds, title, table) {
  if (!rounds || rounds.length === 0) return null;
  return {
    icon: 'crown',
    title,
    desc: `Led the ${table} championship after ${many(rounds.length, 'round')} (${formatRoundRanges(rounds).toLowerCase()}).`
  };
}

/**
 * @param races     the driver's Grands Prix in date order: { position, status, points, session_key, meeting_key, team_name }
 * @param sprints   the driver's sprints in the same shape
 * @param placeOf   result -> circuit name
 */
export function getDriverHighlights({
  driver, drivers = [], year, races, sprints, placeOf, leadRounds,
  fastestLapKeys = new Set(), seasonRaceCount = 0, teamShare = null,
  teammates = 0, raceDuel = [0, 0], sprintDuel = [0, 0]
}) {
  const list = [];
  const add = (icon, title, desc) => list.push({ icon, title, desc });
  const places = arr => placeList(arr.map(placeOf));

  const wins = races.filter(r => finished(r) && r.position === 1);
  const podiums = races.filter(r => finished(r) && r.position <= 3);
  const scored = races.filter(r => r.points > 0);
  const quali = new Map((driver.qualiEntries || []).map(q => [q.meeting_key, q.position]));
  const qualiPositions = driver.qualiResults || [];
  const poles = qualiPositions.filter(p => p === 1).length;
  const frontRows = qualiPositions.filter(p => p <= 2).length;

  const lead = leaderHighlight(leadRounds, 'Championship leader', 'drivers’');
  if (lead) list.push(lead);

  // ── Wins ──
  if (wins.length === 1) {
    add('trophy', 'Race winner', `Won the Grand Prix at ${places(wins)}.`);
  } else if (wins.length > 1) {
    add('trophy', 'Race winner', `Won ${many(wins.length, ...GPS)}${inARow(longestRun(races, r => finished(r) && r.position === 1), 3)}.`);
  }
  const hatTricks = wins.filter(r => quali.get(r.meeting_key) === 1 && fastestLapKeys.has(r.session_key));
  if (hatTricks.length > 0) {
    add('star', 'Pole, win and fastest lap', `Took all three in one weekend at ${places(hatTricks)}.`);
  }
  const poleRaces = races.filter(r => quali.get(r.meeting_key) === 1);
  const poleWins = poleRaces.filter(r => finished(r) && r.position === 1);
  if (poleWins.length >= 2 && poleWins.length > hatTricks.length) {
    add('flag', 'Turns poles into wins', poleWins.length === poleRaces.length
      ? `Won ${poleWins.length === 2 ? 'both races' : `all ${poleWins.length} races`} after qualifying first.`
      : `Won ${poleWins.length} of the ${poleRaces.length} races after qualifying first.`);
  }
  const sprintWinMeetings = new Set(sprints.filter(r => finished(r) && r.position === 1).map(r => r.meeting_key));
  const sweeps = wins.filter(r => sprintWinMeetings.has(r.meeting_key));
  if (sweeps.length > 0) {
    add('double', 'Sprint and race double', `Won both the sprint and the Grand Prix at ${places(sweeps)}.`);
  }

  // ── Podiums ──
  if (podiums.length > wins.length) {
    const run = inARow(longestRun(races, r => finished(r) && r.position <= 3), 3);
    if (podiums.length >= 3) add('podium', 'Regular on the podium', `Finished in the top three ${podiums.length} times${run}.`);
    else add('podium', 'Podium finish', `Finished in the top three at ${places(podiums)}.`);
  }

  // ── Qualifying ──
  if (poles > 0) {
    add('stopwatch', poles >= 3 ? 'Qualifying specialist' : 'Pole position',
      `Qualified first ${times(poles)}${frontRows > poles ? ` and in the top two ${times(frontRows)}` : ''}.`);
  }
  // The three-part session with a top-ten final started in 2006
  if (Number(year) >= 2006 && qualiPositions.length >= 5 && qualiPositions.every(p => p <= 10)) {
    add('grid', 'Always in Q3', `Reached the final part of qualifying all ${qualiPositions.length} times.`);
  }
  if (fastestLapKeys.size > 0) {
    add('speed', fastestLapKeys.size === 1 ? 'Fastest lap' : 'Fastest laps', `Set the fastest lap in ${many(fastestLapKeys.size, ...GPS)}.`);
  }

  // ── Sprints ──
  const sprintPoles = (driver.sprintQualiResults || []).filter(p => p === 1).length;
  const poleText = sprintPoles > 0 ? ` Qualified first for ${many(sprintPoles, 'sprint')}.` : '';
  if (driver.sprintWins > 0) {
    const others = (driver.sprintPodiums || 0) - driver.sprintWins;
    add('sprint', 'Sprint winner', `Won ${many(driver.sprintWins, 'sprint')}${others > 0 ? ` and finished second or third in ${others} more` : ''}.${poleText}`);
  } else if (driver.sprintPodiums > 0) {
    add('sprint', 'Sprint podium', `Finished in the top three of a sprint ${times(driver.sprintPodiums)}.${poleText}`);
  } else if (sprintPoles > 0) {
    add('sprint', 'Sprint pole', poleText.trim());
  }

  // ── Points ──
  const rate = races.length > 0 ? scored.length / races.length : 0;
  const scoringRun = longestRun(races, r => r.points > 0);
  if (races.length >= 3 && rate === 1) {
    add('target', 'Points in every race', `Scored in all ${races.length} Grands Prix they entered.`);
  } else if (rate >= 0.5 && scored.length >= 3) {
    add('target', rate >= 0.85 ? 'Nearly always in the points' : 'Regular points scorer',
      `Scored in ${scored.length} of ${races.length} Grands Prix${inARow(scoringRun, 4)}.`);
  } else if (scored.length > 0) {
    const best = scored.reduce((a, b) => (b.position < a.position ? b : a));
    add('target', 'In the points', `Scored in ${many(scored.length, ...GPS)}. Best result: ${ordinal(best.position)} at ${placeOf(best)}.`);
  } else {
    const done = races.filter(finished);
    if (done.length > 0) {
      const best = done.reduce((a, b) => (b.position < a.position ? b : a));
      add('target', 'Best result', `Finished ${ordinal(best.position)} at ${placeOf(best)}.`);
    }
  }

  // ── Race day against qualifying ──
  const climbs = races.filter(r => finished(r) && quali.has(r.meeting_key))
    .map(r => ({ r, from: quali.get(r.meeting_key), gain: quali.get(r.meeting_key) - r.position }))
    .filter(c => Number.isFinite(c.gain));
  if (climbs.length > 0) {
    const top = climbs.reduce((a, b) => (b.gain > a.gain ? b : a));
    if (top.gain >= 8) {
      add('overtake', 'Biggest climb', `Qualified ${ordinal(top.from)} and finished ${ordinal(top.r.position)} at ${placeOf(top.r)}.`);
    }
    const avgGain = climbs.reduce((sum, c) => sum + c.gain, 0) / climbs.length;
    if (climbs.length >= 5 && avgGain >= 2) {
      add('positions', 'Stronger on race day', `Finishes ${avgGain.toFixed(1)} places higher than they qualify, on average.`);
    }
  }

  // ── Against the teammate ──
  const duels = [
    ['Grands Prix', raceDuel],
    ['qualifying', qualifyingDuel(driver, drivers, races, quali)],
    ['sprints', sprintDuel]
  ].filter(([, [won, lost]]) => won > lost && won + lost >= 3);
  if (duels.length > 0) {
    const mates = teammates > 1 ? 'teammates' : 'teammate';
    const parts = duels.map(([where, [won, lost]]) => `${won}–${lost} in ${where}`);
    const last = parts.pop();
    add('compare', `Ahead of ${mates}${duels.length === 1 && duels[0][0] !== 'Grands Prix' ? ` in ${duels[0][0]}` : ''}`,
      `${parts.length ? `${parts.join(', ')} and ` : ''}${last}.`);
  }
  if (teamShare !== null && teamShare >= 60 && driver.points > 0) {
    add('analysis', 'Leads the team', `Scored ${teamShare}% of the team’s points.`);
  }

  if (seasonRaceCount > 0 && races.length === seasonRaceCount && races.every(finished)) {
    add('shield', 'Finished every race', `Reached the finish in all ${many(seasonRaceCount, ...GPS)}.`);
  }
  return list;
}

/** Weekends qualified ahead of / behind whoever drove the team's other car. */
function qualifyingDuel(driver, drivers, races, quali) {
  const others = drivers.filter(d => d.name_acronym !== driver.name_acronym).map(d => ({
    quali: new Map((d.qualiEntries || []).map(q => [q.meeting_key, q.position])),
    teams: new Map((d.allResults || []).filter(r => !r.isSprint && r.status !== 'ABSENT').map(r => [r.meeting_key, r.team_name]))
  }));
  let won = 0, lost = 0;
  for (const race of races) {
    const own = quali.get(race.meeting_key);
    if (!own) continue;
    for (const other of others) {
      const pos = other.quali.get(race.meeting_key);
      if (!pos || other.teams.get(race.meeting_key) !== race.team_name) continue;
      if (own < pos) won++;
      else if (own > pos) lost++;
    }
  }
  return [won, lost];
}

/** @param weekends the pop-up's weekend log, in date order: { round, circuit, gpEntries, spEntries, wkPts, hasWin, hasOneTwo, hasFL } */
export function getTeamHighlights({
  year, wins = 0, weekends, leadRounds, poles = 0, q3s = 0, podiums = 0, starts = 0, retirements = 0
}) {
  const list = [];
  const add = (icon, title, desc) => list.push({ icon, title, desc });
  const places = arr => placeList(arr.map(w => w.circuit));
  const gps = weekends.filter(w => w.gpEntries.length > 0);
  const countCars = (w, test) => w.gpEntries.filter(e => test(e.res)).length;

  const lead = leaderHighlight(leadRounds, 'Championship leaders', 'teams’');
  if (lead) list.push(lead);

  // ── Wins ──
  if (wins > 0) {
    const won = gps.filter(w => w.hasWin);
    add('trophy', 'Race winners', wins === 1 && won.length === 1
      ? `Won the Grand Prix at ${places(won)}.`
      : `Won ${many(wins, ...GPS)}${inARow(longestRun(gps, w => w.hasWin), 3)}.`);
    const winners = new Set(won.flatMap(w => w.gpEntries.filter(e => finished(e.res) && e.res.position === 1).map(e => surname(e.driver))));
    if (winners.size > 1) {
      add('helmet', winners.size === 2 ? 'Two winning drivers' : `${winners.size} winning drivers`, `${placeList([...winners])} each won a Grand Prix.`);
    }
  }
  const oneTwos = gps.filter(w => w.hasOneTwo);
  if (oneTwos.length > 0) {
    add('medal', 'First and second', `Took the top two places at ${places(oneTwos)}.`);
  }

  // ── Podiums, qualifying, fastest laps, sprints ──
  if (podiums > wins) {
    const doubles = gps.filter(w => countCars(w, r => finished(r) && r.position <= 3) >= 2).length;
    add('podium', podiums >= 10 ? 'Regular on the podium' : podiums === 1 ? 'Podium finish' : 'Podium finishes',
      `Took ${many(podiums, 'podium')}${doubles > 0 ? `, with two cars in the top three ${times(doubles)}` : ''}.`);
  }
  if (poles > 0) {
    add('stopwatch', poles >= 3 ? 'Strong in qualifying' : 'Pole position',
      `Qualified first ${times(poles)}${Number(year) >= 2006 && q3s > 0 ? ` and reached Q3 ${times(q3s)}` : ''}.`);
  }
  const fastest = gps.filter(w => w.hasFL).length;
  if (fastest > 0) add('speed', fastest === 1 ? 'Fastest lap' : 'Fastest laps', `Set the fastest lap in ${many(fastest, ...GPS)}.`);
  const sprintWins = weekends.filter(w => w.spEntries.some(e => finished(e.res) && e.res.position === 1)).length;
  if (sprintWins > 0) add('sprint', 'Sprint winners', `Won ${many(sprintWins, 'sprint')}.`);

  // ── Points ──
  const scoring = weekends.filter(w => w.wkPts > 0);
  if (weekends.length >= 3 && scoring.length === weekends.length) {
    add('target', 'Points every weekend', `Scored at all ${weekends.length} race weekends.`);
  } else if (scoring.length >= 3) {
    add('target', scoring.length / weekends.length >= 0.5 ? 'Regular points scorers' : 'In the points',
      `Scored at ${scoring.length} of ${weekends.length} race weekends${inARow(longestRun(weekends, w => w.wkPts > 0), 4)}.`);
  }
  const doublePoints = gps.filter(w => countCars(w, r => r.points > 0) >= 2).length;
  if (doublePoints > 0) {
    add('double', 'Both cars in the points', `Two cars scored in ${many(doublePoints, ...GPS)}.`);
  }
  if (scoring.length > 0) {
    const best = scoring.reduce((a, b) => (b.wkPts > a.wkPts ? b : a));
    add('calendar', 'Best weekend', `Scored ${many(best.wkPts, 'point')} at ${best.circuit}, round ${best.round}.`);
  } else {
    const done = gps.flatMap(w => w.gpEntries.filter(e => finished(e.res)).map(e => ({ pos: e.res.position, w, who: e.driver.name_acronym })));
    if (done.length > 0) {
      const best = done.reduce((a, b) => (b.pos < a.pos ? b : a));
      add('target', 'Best result', `${best.who} finished ${ordinal(best.pos)} at ${best.w.circuit}.`);
    }
  }

  if (starts >= 6 && 1 - retirements / starts >= 0.9) {
    add('shield', 'Reliable cars', retirements === 0
      ? `No retirements in ${starts} race starts.`
      : `Only ${many(retirements, 'retirement')} in ${starts} race starts.`);
  }
  return list;
}

/** The most telling ones first; the rest behind a button. */
export function renderHighlights(list, shown = 6) {
  if (list.length === 0) return '';
  return `
    <section class="pf-section">
      <h3>Season highlights</h3>
      <ul class="pf-highlights">
        ${list.map((h, i) => `<li${i >= shown ? ' hidden' : ''}><i class="ic ic-${h.icon}" aria-hidden="true"></i><div><strong>${h.title}</strong><span>${h.desc}</span></div></li>`).join('')}
      </ul>
      ${list.length > shown ? `<button type="button" class="text-btn pf-more">Show ${list.length - shown} more</button>` : ''}
    </section>
  `;
}
