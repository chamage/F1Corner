// =============================================
// PITCORNER — Driver pop-up
// Works out the numbers; the layout lives in profile-modal.js.
// Uses standings data that is already loaded: no API calls.
// =============================================

import { getTeamColor, getDriverFlagImg, DRIVER_NATIONALITY, ordinal } from './utils.js';
import { getDriverHighlights, renderHighlights } from './highlights.js';
import { isFavoriteDriver, toggleFavoriteDriver } from './favorites.js';
import { showTeamProfile } from './team-profile.js';
import {
  average, championshipSentence, compareTeammates, count, duelSection, esc, fastestLapBy, fold, groupMeetings, isClassified,
  isFinish, numberGroups, openProfile, resultCell, resultWords, resultsTable, round2, seasonChart, surname, titleChances
} from './profile-modal.js';
import { driverPath, linkTo } from './links.js';

const FL_ICON = ' <i class="ic ic-speed pm-fl-icon" role="img" aria-label="Fastest lap" title="Fastest lap"></i>';

/**
 * @param {object} driver - Row from standings.drivers
 * @param {object} standings - Computed standings
 * @param {Array} raceSessions - Finished race and sprint sessions
 */
export function showDriverProfile(driver, standings, raceSessions) {
  const sessions = raceSessions || standings?.raceSessions || [];
  const list = standings?.drivers || [];
  const pos = list.findIndex(d => d.name_acronym === driver.name_acronym) + 1;
  const color = getTeamColor(driver.team_colour);
  const open = d => showDriverProfile(d, standings, sessions);
  const stepTo = d => (d ? { label: surname(d), open: () => open(d) } : null);

  // ── Results by round ──
  const entries = (driver.allResults || []).filter(r => r.status !== 'ABSENT');
  const byKey = new Map(entries.map(r => [`${r.session_key}|${!!r.isSprint}`, r]));
  const quali = new Map((driver.qualiEntries || []).map(q => [q.meeting_key, q.position]));
  let total = 0;
  const rounds = groupMeetings(sessions).map(m => {
    const race = m.race ? byKey.get(`${m.race.session_key}|false`) : null;
    const sprint = m.sprint ? byKey.get(`${m.sprint.session_key}|true`) : null;
    const points = round2((race?.points || 0) + (sprint?.points || 0));
    total = round2(total + points);
    return { ...m, raceRes: race || null, sprintRes: sprint || null, quali: quali.get(m.key) || null, points, total, fastest: Boolean(race) && fastestLapBy(m.race) === driver.name_acronym };
  });
  const entered = rounds.filter(r => r.raceRes || r.sprintRes);
  const races = rounds.filter(r => r.raceRes).map(r => r.raceRes);
  const sprints = rounds.filter(r => r.sprintRes).map(r => r.sprintRes);
  const circuitOf = new Map(rounds.map(r => [r.key, r.circuit]));

  // ── Teams and teammates ──
  const teams = driver.teams?.length ? driver.teams : (driver.team_name && driver.team_name !== 'Unknown' ? [driver] : []);
  const severalTeams = teams.length > 1;
  const pairs = list
    .filter(d => d.name_acronym !== driver.name_acronym)
    .map(b => ({ a: driver, b, duel: compareTeammates(driver, b) }))
    .filter(p => p.duel)
    .sort((x, y) => y.duel.gps - x.duel.gps || y.duel.sprints - x.duel.sprints);
  const sumDuel = key => pairs.reduce(([x, y], { duel }) => [x + duel[key][0], y + duel[key][1]], [0, 0]);

  // ── Numbers ──
  const qr = driver.qualiResults || [];
  const sqr = driver.sprintQualiResults || [];
  const classified = races.filter(isClassified).map(r => r.position);
  const finishes = races.filter(isFinish).map(r => r.position);
  const sprintClassified = sprints.filter(isClassified).map(r => r.position);
  const scored = races.filter(r => r.points > 0).length;
  const poles = qr.filter(p => p === 1).length;
  const fastestLaps = rounds.filter(r => r.fastest);
  const retirements = races.filter(r => r.status === 'DNF').length;
  const gains = rounds.filter(r => r.quali && r.raceRes && isFinish(r.raceRes)).map(r => r.quali - r.raceRes.position).filter(Number.isFinite);
  const avgGain = gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : null;
  const constructor = (standings?.constructors || []).find(t => t.team_name === driver.team_name);
  const teamShare = !severalTeams && constructor?.points > 0 ? Math.min(100, Math.round((driver.points / constructor.points) * 100)) : null;
  const best = classified.length ? Math.min(...classified) : null;
  let run = 0, longestRun = 0;
  for (const r of races) {
    run = r.points > 0 ? run + 1 : 0;
    longestRun = Math.max(longestRun, run);
  }
  const hasQ3 = Number(standings?.year) >= 2006;

  const clinch = standings?.driverClinchMeeting?.name_acronym === driver.name_acronym ? standings.driverClinchMeeting : null;

  // ── Season chart ──
  const chart = seasonChart({
    title: 'Race by race',
    label: `Finishing positions of ${driver.full_name || driver.name_acronym} in each round. The full list is under All results.`,
    legend: `<span><b class="pf-key"></b>Finished in the points</span><span><b class="pf-key is-dim"></b>No points</span>${qr.length ? '<span><i class="pf-key-tick"></i>Qualified</span>' : ''}${driver.wins > 0 ? '<span><b class="pf-key is-win"></b>Won</span>' : ''}`,
    rounds: rounds.map(r => ({
      round: r.round,
      tick: r.raceRes ? r.quali : null,
      marks: r.raceRes ? [{
        pos: r.raceRes.position,
        out: !isFinish(r.raceRes),
        win: isFinish(r.raceRes) && r.raceRes.position === 1,
        dim: isFinish(r.raceRes) && !(r.raceRes.points > 0),
        color: getTeamColor(r.raceRes.team_colour && r.raceRes.team_colour !== '666666' ? r.raceRes.team_colour : driver.team_colour)
      }] : [],
      detail: `<strong>Round ${r.round}, ${esc(r.circuit)}</strong> ${raceSentence(r, severalTeams)}`
    }))
  });

  // ── Lists ──
  const table = resultsTable(
    [['Round'], ['Circuit'], ...(qr.length ? [['Qualified', true]] : []), ...(sprints.length ? [['Sprint', true]] : []), ['Race', true], ['Points', true], ['Total', true]],
    entered.map(r => [
      r.round,
      `${esc(r.circuit)}${severalTeams ? `<small>${esc((r.raceRes || r.sprintRes).team_name)}</small>` : ''}`,
      ...(qr.length ? [r.quali || '–'] : []),
      ...(sprints.length ? [r.sprint ? resultCell(r.sprintRes) : ''] : []),
      `${resultCell(r.raceRes)}${r.fastest ? FL_ICON : ''}`,
      r.points,
      r.total
    ])
  );
  const numbers = numberGroups([
    ['Races', [
      ['Starts', races.length],
      ['Average finish', average(classified)],
      ['Best and worst finish', finishes.length ? `${ordinal(Math.min(...finishes))}, ${ordinal(Math.max(...finishes))}` : null],
      ['In the points', races.length ? `${scored} of ${races.length}` : null],
      ['Longest run in the points', longestRun ? count(longestRun, 'race') : null],
      ['Points per race', races.length ? (races.reduce((s, r) => s + (r.points || 0), 0) / races.length).toFixed(1) : null],
      ['Fastest laps', fastestLaps.length],
      ['Retirements', retirements],
      ['Share of the team’s points', teamShare !== null ? `${teamShare}%` : null]
    ]],
    ['Qualifying', qr.length ? [
      ['Average position', average(qr)],
      ['Best and worst', `${ordinal(Math.min(...qr))}, ${ordinal(Math.max(...qr))}`],
      ['Poles', poles],
      ['In the top two', qr.filter(p => p <= 2).length],
      ['Reached Q3', hasQ3 ? `${driver.q3Appearances || 0} of ${qr.length}` : null],
      ['Places gained in the race, average', avgGain !== null ? `${avgGain > 0 ? '+' : ''}${avgGain.toFixed(1)}`.replace('-', '−') : null]
    ] : []],
    ['Sprints', sprints.length ? [
      ['Starts', sprints.length],
      ['Points', round2(driver.sprintPoints)],
      ['Wins', driver.sprintWins || 0],
      ['Top three', driver.sprintPodiums || 0],
      ['Average finish', average(sprintClassified)],
      ['Average in qualifying', average(sqr)],
      ['Poles', sqr.length ? sqr.filter(p => p === 1).length : null],
      ['Retirements', driver.sprintDnfs || 0]
    ] : []]
  ]);

  const highlights = renderHighlights(getDriverHighlights({
    driver, drivers: list, year: standings?.year, races, sprints,
    placeOf: r => circuitOf.get(r.meeting_key || r.session_key) || 'one race',
    leadRounds: standings?.driverLeadRounds?.[driver.name_acronym],
    fastestLapKeys: new Set(fastestLaps.map(r => r.race.session_key)),
    seasonRaceCount: rounds.filter(r => r.race).length,
    teamShare,
    teammates: pairs.length,
    raceDuel: sumDuel('race'),
    sprintDuel: sumDuel('sprint')
  }));

  // ── Header ──
  const { country, code } = DRIVER_NATIONALITY[driver.name_acronym?.toUpperCase()] || {};
  const teamLinks = teams.map(t => ((standings?.constructors || []).some(c => c.team_name === t.team_name)
    ? `<button type="button" class="pf-link-btn" data-open-team="${esc(t.team_name)}">${esc(t.team_name)}</button>`
    : esc(t.team_name))).join(' and ');
  const sub = [
    teamLinks,
    driver.driver_number ? `No. ${driver.driver_number}` : '',
    country ? `${getDriverFlagImg(driver.name_acronym, 'width:18px;')} ${esc(country)}` : ''
  ].filter(Boolean).map(s => `<span>${s}</span>`).join('');

  openProfile({
    color, pos: pos || '–', name: driver.full_name || driver.name_acronym, subHtml: sub, photo: driver.headshot_url,
    flag: code ? `https://flagcdn.com/w640/${code}.png` : '',
    prev: stepTo(list[pos - 2]),
    next: pos > 0 ? stepTo(list[pos]) : null,
    pin: { active: isFavoriteDriver(driver), toggle: () => toggleFavoriteDriver(driver) },
    isChampion: Boolean(clinch),
    summary: championshipSentence({ pos, clinch, standings, list, nameOf: surname }),
    stats: [
      [driver.points, 'Points', driver.sprintPoints > 0 ? `${round2(driver.sprintPoints)} from sprints` : ''],
      [driver.wins || 0, 'Wins', `in ${count(races.length, 'race')}`],
      [driver.podiums || 0, 'Podiums'],
      qr.length ? [poles, 'Poles'] : [best ? ordinal(best) : '–', 'Best finish']
    ],
    sections: `
      ${chart}
      <div class="pf-cols">
        <div>
          ${titleChances({ pos, row: driver, list, standings, maxLeft: standings?.maxRemainingDriverPoints, nameOf: surname })}
          ${duelSection(pairs.length > 1 ? 'Against their teammates' : 'Against their teammate', pairs, { linkA: false })}
        </div>
        ${highlights}
      </div>
      ${fold('All results', table)}
      ${entered.length ? fold('More numbers', numbers) : ''}
      ${driver.full_name && entries.some(r => r.status !== 'DNS') ? `<p class="pf-careers">${linkTo(driverPath(driver.full_name), `${esc(surname(driver))}'s full career`, 'text-btn')} <button type="button" class="text-btn" data-career="${esc(driver.full_name)}">Compare ${esc(surname(driver))} with any driver since 1950</button></p>` : ''}
    `,
    onDriver: acronym => { const d = list.find(x => x.name_acronym === acronym); if (d) open(d); },
    onTeam: name => { const t = (standings?.constructors || []).find(x => x.team_name === name); if (t) showTeamProfile(t, standings); }
  });
}

/** "Qualified 3rd, finished 1st with the fastest lap. Sprint: finished 5th. 29 points, 47 in total." */
function raceSentence(r, showTeam) {
  if (!r.raceRes && !r.sprintRes) return 'Did not take part.';
  const parts = [];
  if (r.raceRes) {
    const res = resultWords(r.raceRes);
    parts.push(`${r.quali ? `Qualified ${ordinal(r.quali)}, ${res}` : res[0].toUpperCase() + res.slice(1)}${r.fastest ? ' with the fastest lap' : ''}${showTeam ? ` for ${esc(r.raceRes.team_name)}` : ''}.`);
  }
  if (r.sprintRes) parts.push(`Sprint: ${resultWords(r.sprintRes)}.`);
  parts.push(`${count(r.points, 'point')}, ${r.total} in total.`);
  return parts.join(' ');
}
