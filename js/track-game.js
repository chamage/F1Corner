// =============================================
// PITCORNER — Guess the track
// One circuit a day from a piece of its line, turned around. Every wrong guess shows more of the lap.
// The rules live in track-engine.js, the page around it in games.js.
// =============================================

import { dayNumber, loadResults, saveResults, summary } from './daily-engine.js';
import { findDriver } from './driver-finder.js';
import { announce, countsHtml, dateOf, loadDays, nextHtml, noPuzzle, redraw, shareCard, shareHtml, statsHtml } from './game-parts.js';
import { countryName } from './grid-engine.js';
import { count, esc } from './profile-modal.js';
import { trackPiece } from './share-card.js';
import { PLACES, SHOWN, TRACK_GUESSES, compareTracks, directionOf, pieceOf, readDay } from './track-engine.js';

// { day: { g: [circuit, ...], end: 'won' | 'lost' } }
const STORE = 'pitcorner_track';
const LABELS = { country: 'Country', distance: 'Distance', length: 'Lap length' };

let schedule = null;
let outlines = null;
let fresh = false;

const nameOf = circuit => PLACES[circuit][0];
const fullName = circuit => (countryName(PLACES[circuit][1]) === nameOf(circuit) ? nameOf(circuit) : `${nameOf(circuit)}, ${countryName(PLACES[circuit][1])}`);
const km = metres => `${(metres / 1000).toFixed(1)} km`;
const answerOf = day => { const a = readDay(schedule.days[day - 1]); return a && outlines[a.circuit] && PLACES[a.circuit] ? a : null; };
const flag = (code, width) => `<img src="https://flagcdn.com/w80/${code}.png" alt="" width="${width}" data-img-error="hide">`;
const run = (results, day) => summary(results, day, { total: TRACK_GUESSES });

async function load() {
  [schedule, outlines] = await Promise.all([loadDays('track-days'), loadDays('tracks/outlines')]);
}

function mapHtml(answer, share) {
  const whole = share >= 1.01, { d, box: [x, y, w, h] } = pieceOf(outlines[answer.circuit], whole ? {} : { ...answer, share });
  const said = whole ? `The outline of ${nameOf(answer.circuit)}` : `Part of a circuit's outline, ${Math.round(share * 100)}% of the lap`;
  return `<svg class="tg-map" viewBox="${[x - 6, y - 6, w + 12, h + 12].map(v => v.toFixed(1)).join(' ')}" role="img" aria-label="${esc(said)}"><path d="${d}"/></svg>`;
}

function draw(box, day) {
  const answer = day > 0 ? answerOf(day) : null;
  if (!answer) return noPuzzle(box);
  const results = loadResults(STORE), today = results[day] || { g: [] }, left = TRACK_GUESSES - today.g.length, shown = SHOWN[today.g.length], before = day > 1 && answerOf(day - 1);
  box.innerHTML = `
    ${today.end ? endHtml(day, results, today, answer) : `
      <p class="tl-headline">${today.g.length ? `<strong>${count(left, 'guess', 'guesses')} left.</strong> You now see ${shown < 1 ? `${Math.round(shown * 100)}% of the lap` : 'the whole lap'}.`
        : `Which track is this? You see <strong>${shown * 100}% of the lap</strong>, and the map may be turned. Every wrong guess shows more.`}</p>
      <div class="tg-play">
        <div class="tg-frame">${mapHtml(answer, shown)}</div>
        <button type="button" class="dg-guess" data-do="guess"><i class="ic ic-search" aria-hidden="true"></i>${today.g.length ? 'Guess again' : 'Make your first guess'}</button>
      </div>`}
    ${today.g.length ? boardHtml(today, answer) : ''}
    ${today.end ? '' : `
      <div class="dg-how">
        <p><i class="dg-key is-yes"></i><span><b>Green</b> is right.</span></p>
        <p><i class="dg-key is-near"></i><span><b>Yellow</b> is close: within 1,500 km, or a lap within 300 m.</span></p>
        <p><i class="dg-key"><i class="ic ic-up" aria-hidden="true"></i></i><span>By the distance, the <b>arrow</b> points the way from your guess, with north up. By the lap length, up means today's track is longer.</span></p>
        <p class="rc-note">Any of the ${Object.keys(schedule.lengths).length} circuits raced since 2023 can come up.</p>
      </div>`}
    ${before ? `<p class="dg-yesterday">Yesterday's track was ${esc(fullName(before.circuit))}.</p>` : ''}`;
  fresh = false;
}

function boardHtml(today, answer) {
  const tile = c => {
    const say = c.id === 'country' ? `${countryName(c.value)}, ${c.hit === 'yes' ? 'right' : 'wrong'}`
      : c.id === 'distance' ? (c.way === null ? 'right' : `${c.value} km to the ${directionOf(c.way)}`) : `${km(c.value)}, ${c.way ? `today's is ${c.way > 0 ? 'longer' : 'shorter'}` : 'right'}`;
    const inner = c.id === 'country' ? `${flag(c.value, 30)}<small>${esc(countryName(c.value))}</small>`
      : c.id === 'distance' ? `<b>${c.value.toLocaleString('en')} km</b>${c.way === null ? '' : `<i class="ic ic-up" style="transform:rotate(${Math.round(c.way)}deg)" aria-hidden="true"></i>`}`
        : `<b>${km(c.value)}</b>${c.way ? `<i class="ic ic-${c.way > 0 ? 'up' : 'down'}" aria-hidden="true"></i>` : ''}`;
    return `<td class="is-${c.hit}" aria-label="${LABELS[c.id]}: ${esc(say)}"><span>${inner}</span></td>`;
  };
  return `
    <table class="dg-board tg-board">
      <thead><tr><th scope="col">Track</th>${Object.values(LABELS).map(l => `<th scope="col">${l}</th>`).join('')}</tr></thead>
      <tbody>${today.g.map((g, i) => `<tr class="${fresh && i === today.g.length - 1 ? 'is-new' : ''}"><th scope="row"><small>${i + 1}</small>${esc(nameOf(g))}</th>${compareTracks(schedule.lengths, g, answer.circuit).map(tile).join('')}</tr>`).reverse().join('')}</tbody>
    </table>`;
}

function endHtml(day, results, today, answer) {
  const won = today.end === 'won', s = run(results, day), code = PLACES[answer.circuit][1];
  return `
    <div class="dg-end">
      <div class="tg-answer ${won ? 'is-won' : ''}">
        <div class="tg-frame">${mapHtml(answer, 2)}</div>
        <div>
          <p>${won ? `Solved in ${count(today.g.length, 'guess', 'guesses')}.` : 'Not this time. It was'}</p>
          <h3>${esc(nameOf(answer.circuit))}</h3>
          <p>${flag(code, 24)}${esc(countryName(code))}, ${km(schedule.lengths[answer.circuit])} a lap</p>
        </div>
      </div>
      <div class="dg-actions">${shareHtml}${nextHtml('Next track')}</div>
      <div class="dg-stats">
        ${statsHtml([[s.played, 'Played'], [`${s.share}%`, 'Solved'], [s.streak, 'Days in a row'], [s.best, 'Best streak']])}
        ${countsHtml('Guesses needed', [...s.counts.map((n, i) => [i + 1, n]), ['Missed', s.missed]], won ? today.g.length - 1 : s.counts.length)}
      </div>
      <p class="rc-note">Your results are kept on this device only.</p>
    </div>`;
}

async function guess(day) {
  const answer = answerOf(day), done = new Set(loadResults(STORE)[day]?.g || []);
  const list = Object.keys(schedule.lengths).map(Number).filter(c => PLACES[c] && !done.has(c)).map(c => ({ key: c, full_name: fullName(c), last: nameOf(c) }));
  const track = await findDriver({ drivers: list }, null, { title: 'Which track is it?', namesOnly: true, none: 'Not one of the tracks in this game, or already guessed.', example: 'Track or country', label: 'Find a track' });
  if (!track) return;
  const results = loadResults(STORE), today = results[day] || { g: [] };
  if (dayNumber() !== day || today.end || today.g.includes(track.key)) return redraw(); // midnight passed, or played in another tab
  today.g.push(track.key);
  if (track.key === answer.circuit) today.end = 'won';
  else if (today.g.length >= TRACK_GUESSES) today.end = 'lost';
  results[day] = today;
  saveResults(results, STORE);
  fresh = true;
  redraw('[data-do]', Boolean(today.end));
  const [, distance] = compareTracks(schedule.lengths, track.key, answer.circuit);
  announce(today.end === 'won' ? `Right, it is ${track.last}.` : today.end ? `Out of guesses. It was ${nameOf(answer.circuit)}.` : `${track.last} is wrong. Today's track is ${distance.value} km to the ${directionOf(distance.way)}.`);
}

function share(day, button) {
  const answer = answerOf(day), results = loadResults(STORE), today = results[day], won = today.end === 'won', { streak } = run(results, day);
  return shareCard(button, `guess-the-track-${day}`, 'track', {
    title: 'Guess the track', date: dateOf(day), color: won ? 'yes' : 'red', big: won ? today.g.length : 'X', small: `of ${TRACK_GUESSES}`, emblem: 'flag',
    lines: [won ? `Solved in ${count(today.g.length, 'guess', 'guesses')}` : 'Not solved today', streak > 1 && `${streak} days in a row`],
    // Only the piece everyone sees before their first guess
    body: trackPiece({ piece: pieceOf(outlines[answer.circuit], { ...answer, share: SHOWN[0] }), labels: Object.values(LABELS), total: TRACK_GUESSES,
      rows: today.g.map(g => compareTracks(schedule.lengths, g, answer.circuit).map(c => c.hit)) })
  });
}

export const trackGame = {
  id: 'track', tab: 'Track', title: 'Guess the track', icon: 'map', store: STORE, daily: true, load, draw,
  home(day) {
    const results = loadResults(STORE), today = results[day];
    return {
      done: Boolean(today?.end), streak: run(results, day).streak,
      text: today?.end === 'won' ? `Solved in ${count(today.g.length, 'guess', 'guesses')}` : today?.end ? 'Not solved today'
        : today?.g.length ? `${count(TRACK_GUESSES - today.g.length, 'guess', 'guesses')} left` : 'From a piece of its map'
    };
  },
  act: { guess, share }
};
