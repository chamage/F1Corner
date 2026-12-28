// =============================================
// PITCORNER — Team pop-up
// Works out the numbers; the layout lives in profile-modal.js.
// Uses standings data that is already loaded: no API calls.
// =============================================

import { getTeamColor, ordinal } from './utils.js';
import { getTeamHighlights, renderHighlights } from './highlights.js';
import { carOf, isCutout, photoAt } from './driver-photos.js';
import { teamNameOf } from './team-stats.js';
import { isFavoriteTeam, toggleFavoriteTeam } from './favorites.js';
import { showDriverProfile } from './driver-profile.js';
import {
  average, championshipSentence, compareTeammates, count, duelSection, esc, fastestLapBy, fold, groupMeetings, isClassified,
  isFinish, numberGroups, openProfile, resultCell, resultWords, resultsTable, round2, seasonChart, surname, titleChances
} from './profile-modal.js';
import { linkTo, teamPath } from './links.js';

/**
 * @param {object} team - Row from standings.constructors
 * @param {object} standings - Computed standings
 */
export function showTeamProfile(team, standings) {
  const sessions = standings?.raceSessions || [];
  const list = standings?.constructors || [];
  const allDrivers = standings?.drivers || [];
  const pos = list.findIndex(t => t.team_name === team.team_name) + 1;
  const color = getTeamColor(team.team_colour);
  const stepTo = t => (t ? { label: t.team_name, open: () => showTeamProfile(t, standings) } : null);

  // ── Drivers, counting only what they did for this team ──
  const byAcronym = new Map(allDrivers.map(d => [d.name_acronym, d]));
  const roster = team.drivers?.length ? team.drivers.map(d => d.name) : allDrivers.filter(d => d.team_name === team.team_name).map(d => d.name_acronym);
  const drivers = roster.map(acronym => {
    const d = byAcronym.get(acronym) || { name_acronym: acronym, full_name: acronym, allResults: [] };
    const results = (d.allResults || []).filter(r => r.team_name === team.team_name && r.status !== 'ABSENT');
    const races = results.filter(r => !r.isSprint);
    const meetings = new Set(races.map(r => r.meeting_key));
    const quali = (d.qualiEntries || []).filter(q => meetings.has(q.meeting_key)).map(q => q.position);
    const classified = races.filter(isClassified).map(r => r.position);
    return {
      ...d, results, races, quali, classified,
      sprints: results.filter(r => r.isSprint),
      points: round2(team.drivers?.find(x => x.name === acronym)?.points ?? d.points),
      wins: races.filter(r => isFinish(r) && r.position === 1).length,
      podiums: races.filter(r => isFinish(r) && r.position <= 3).length,
      best: classified.length ? Math.min(...classified) : null
    };
  }).sort((a, b) => b.points - a.points || b.races.length - a.races.length);
  const shades = [color, `#${mix(color, 0.62)}`, '#8d949e', '#666d77'];
  drivers.forEach((d, i) => { d.shade = shades[Math.min(i, shades.length - 1)]; });

  // ── Weekends ──
  let total = 0;
  const weekends = groupMeetings(sessions).map(m => {
    const entriesOf = (session, isSprint) => (session
      ? drivers.map(driver => ({ driver, res: driver.results.find(r => r.session_key === session.session_key && !!r.isSprint === isSprint) }))
          .filter(e => e.res).sort((a, b) => (a.res.position || 99) - (b.res.position || 99))
      : []);
    const gpEntries = entriesOf(m.race, false);
    const spEntries = entriesOf(m.sprint, true);
    const at = place => gpEntries.some(e => isFinish(e.res) && e.res.position === place);
    const wkPts = round2([...gpEntries, ...spEntries].reduce((s, e) => s + (e.res.points || 0), 0));
    total = round2(total + wkPts);
    const fastest = fastestLapBy(m.race);
    return { ...m, gpEntries, spEntries, wkPts, total, hasWin: at(1), hasOneTwo: at(1) && at(2), hasFL: gpEntries.some(e => e.driver.name_acronym === fastest) };
  });
  const entered = weekends.filter(w => w.gpEntries.length || w.spEntries.length);
  const bothCars = test => entered.filter(w => w.gpEntries.filter(e => isFinish(e.res) && test(e.res)).length >= 2).length;

  // ── Numbers ──
  const races = drivers.flatMap(d => d.races);
  const classified = drivers.flatMap(d => d.classified);
  const quali = drivers.flatMap(d => d.quali);
  const sprints = drivers.flatMap(d => d.sprints);
  const podiums = drivers.reduce((s, d) => s + d.podiums, 0);
  const poles = quali.filter(p => p === 1).length;
  const q3s = quali.filter(p => p <= 10).length;
  const retirements = races.filter(r => r.status === 'DNF').length;
  const sprintPoints = round2(sprints.reduce((s, r) => s + (r.points || 0), 0));
  const best = classified.length ? Math.min(...classified) : null;
  const clinch = standings?.hasConstructorsTitle && standings.constructorClinchMeeting?.team_name === team.team_name ? standings.constructorClinchMeeting : null;
  const nameOf = t => t.team_name;

  const pairs = [];
  drivers.forEach((a, i) => drivers.slice(i + 1).forEach(b => {
    const duel = compareTeammates(a, b, team.team_name);
    if (duel) pairs.push({ a, b, duel });
  }));
  pairs.sort((x, y) => y.duel.gps - x.duel.gps);

  const chart = seasonChart({
    title: 'Race by race',
    label: `Finishing positions of the ${team.team_name} cars in each round. The full list is under All results.`,
    legend: `${drivers.map(d => `<span><b class="pf-key" style="background:${d.shade}"></b>${esc(surname(d))}</span>`).join('')}${team.wins > 0 ? '<span><b class="pf-key is-win"></b>Won</span>' : ''}`,
    rounds: weekends.map(w => ({
      round: w.round,
      marks: [...w.gpEntries].sort((a, b) => drivers.indexOf(a.driver) - drivers.indexOf(b.driver)).map((e, i, cars) => ({ pos: e.res.position, out: !isFinish(e.res), win: isFinish(e.res) && e.res.position === 1, color: e.driver.shade, side: cars.length === 2 ? 'lr'[i] : '' })),
      detail: `<strong>Round ${w.round}, ${esc(w.circuit)}</strong> ${w.gpEntries.length || w.spEntries.length
        ? `${w.gpEntries.map(e => `${esc(surname(e.driver))} ${resultWords(e.res)}`).join(', ')}${w.gpEntries.length ? '. ' : ''}${count(w.wkPts, 'point')}${w.spEntries.length ? ' with the sprint' : ''}, ${w.total} in total.`
        : 'Did not take part.'}`
    }))
  });

  const lineup = `
    <section class="pf-section">
      <h3>Drivers</h3>
      <ul class="pf-drivers">
        ${drivers.map(d => `
          <li><button type="button" class="pf-driver" data-open-driver="${esc(d.name_acronym)}" style="--shade:${d.shade}">
            <span class="pf-driver-photo">${d.headshot_url ? `<img${isCutout(d.headshot_url) ? '' : ' class="is-framed"'} src="${esc(photoAt(d.headshot_url, 60))}" alt="" data-img-error="hide">` : ''}</span>
            <span class="pf-driver-name"><strong>${esc(d.full_name || d.name_acronym)}</strong><small>${[
              d.races.length < entered.length ? count(d.races.length, 'race') : '',
              d.wins ? count(d.wins, 'win') : '',
              d.podiums ? count(d.podiums, 'podium') : '',
              !d.wins && d.best ? `best finish ${ordinal(d.best)}` : ''
            ].filter(Boolean).join(', ')}</small></span>
            <span class="pf-driver-pts"><strong>${d.points}</strong><small>${team.points > 0 ? `${Math.round((d.points / team.points) * 100)}%` : 'points'}</small></span>
          </button></li>`).join('')}
      </ul>
    </section>`;

  const carCell = (entries) => entries.map(e => `<span class="pf-car">${esc(e.driver.name_acronym)} ${resultCell(e.res)}</span>`).join('');
  const table = resultsTable(
    [['Round'], ['Circuit'], ...(sprints.length ? [['Sprint']] : []), ['Race'], ['Points', true], ['Total', true]],
    entered.map(w => [w.round, esc(w.circuit), ...(sprints.length ? [carCell(w.spEntries)] : []), carCell(w.gpEntries), w.wkPts, w.total])
  );
  const numbers = numberGroups([
    ['Races', [
      ['Average finish', average(classified)],
      ['Best finish', best ? ordinal(best) : null],
      ['First and second', entered.filter(w => w.hasOneTwo).length],
      ['Both cars on the podium', bothCars(r => r.position <= 3)],
      ['Both cars in the points', bothCars(r => r.points > 0)],
      ['Fastest laps', entered.filter(w => w.hasFL).length]
    ]],
    ['Points', [
      ['From races', round2((team.points || 0) - sprintPoints)],
      ['From sprints', sprints.length ? sprintPoints : null],
      ['Per weekend', entered.length ? (team.points / entered.length).toFixed(1) : null]
    ]],
    ['Cars', [
      ['Race starts', races.length],
      ['Retirements', retirements],
      ['Reached Q3', quali.length && Number(standings?.year) >= 2006 ? `${q3s} of ${quali.length}` : null],
      ['Average in qualifying', average(quali)]
    ]]
  ]);

  const history = teamNameOf(team.team_name, Number(standings?.year));
  const highlights = renderHighlights(getTeamHighlights({
    year: standings?.year, wins: team.wins, weekends: entered, leadRounds: standings?.constructorLeadRounds?.[team.team_name],
    poles, q3s, podiums, starts: classified.length, retirements
  }));

  openProfile({
    color, pos: pos || '–', name: team.team_name, subHtml: `<span>${drivers.map(d => esc(surname(d))).join(', ')}</span>`, car: carOf(team.team_name, standings?.year, 430),
    prev: stepTo(list[pos - 2]),
    next: pos > 0 ? stepTo(list[pos]) : null,
    pin: { active: isFavoriteTeam(team.team_name), toggle: () => toggleFavoriteTeam(team.team_name) },
    isChampion: Boolean(clinch),
    summary: championshipSentence({ pos, clinch, standings, list, nameOf, team: true }),
    stats: [
      [team.points, 'Points', sprintPoints > 0 ? `${sprintPoints} from sprints` : ''],
      [team.wins || 0, 'Wins', `in ${count(entered.length, 'race')}`],
      [podiums, 'Podiums'],
      quali.length ? [poles, 'Poles'] : [best ? ordinal(best) : '–', 'Best finish']
    ],
    sections: `
      ${lineup}
      ${chart}
      <div class="pf-cols">
        <div>
          ${titleChances({ pos, row: team, list, standings, maxLeft: standings?.maxRemainingConstructorPoints, nameOf })}
          ${duelSection('Between the drivers', pairs)}
        </div>
        ${highlights}
      </div>
      <p class="pf-careers">${linkTo(teamPath(history), `${esc(history)}: full history`, 'text-btn')} <button type="button" class="text-btn" data-team-compare="${esc(history)}">Compare with any team</button></p>
      ${fold('All results', table)}
      ${entered.length ? fold('More numbers', numbers) : ''}
    `,
    onDriver: acronym => { const d = byAcronym.get(acronym); if (d) showDriverProfile(d, standings, sessions); },
    onTeam: () => {}
  });
}

/** Team colour blended towards white, so the second car is easy to tell apart */
function mix(hex, amount) {
  return [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (255 - c) * amount).toString(16).padStart(2, '0');
  }).join('');
}
