// =============================================
// PITCORNER — The pages of the site: their addresses, and what search engines and browser tabs call them
// scripts/build-pages.mjs makes one file per page from index.html with these words. Run it after changing either.
// =============================================

/** The season shown first: until March that is still the one of last year */
export const seasonNow = (now = new Date()) => (now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear());

/** id: used in the code, and the old address (#standings). section: where it is in index.html. {year}: the season shown first. */
export const PAGES = [
  { id: 'dashboard', path: '', name: 'Home', section: 'dashboard',
    title: 'PitCorner: F1 standings, race results and daily games',
    about: 'Follow the F1 season with standings, race results, lap times and strategy. Compare any drivers since 1950 and play new F1 games every day. Free, no account.' },
  { id: 'standings', path: 'standings', name: 'Standings', section: 'standings',
    title: 'F1 standings {year}: driver and team points | PitCorner',
    about: 'F1 standings {year} with the points of every driver and team, and how the title fight changed race by race. Look up any season since 1950.' },
  { id: 'calendar', path: 'races', name: 'Races', section: 'calendar',
    title: 'F1 {year} calendar and race results | PitCorner',
    about: 'Every race of the F1 {year} season: dates, track maps, results, qualifying, lap times, tyres and pit stops. Look up any Grand Prix since 1950.' },
  { id: 'h2h', path: 'compare', name: 'Compare', section: 'h2h',
    title: 'Compare F1 drivers and teams since 1950 | PitCorner',
    about: 'Put any two F1 drivers or teams since 1950 next to each other: titles, wins, podiums, poles and who finished ahead when they met.' },
  { id: 'althistory', path: 'what-if', name: 'What if', section: 'althistory',
    title: 'What if? Rewrite an F1 season | PitCorner',
    about: 'Change what happened in an F1 season and see who becomes champion. Change race results, use other points rules and work out the title odds.' },
  { id: 'daily', path: 'guess-the-driver', name: 'Guess the driver', section: 'daily',
    title: 'Guess the driver: a new F1 puzzle every day | PitCorner',
    about: 'Who is the mystery F1 driver of the day? You have eight guesses, and each one shows how close you are. Free, no account.' },
  { id: 'grid', path: 'f1-grid', name: 'F1 grid', section: 'daily',
    title: 'F1 grid: nine squares, nine drivers, every day | PitCorner',
    about: 'Fill nine squares with F1 drivers who fit both the row and the column, such as Ferrari and Brazil. A new grid every day. Free, no account.' },
  { id: 'track', path: 'guess-the-track', name: 'Guess the track', section: 'daily',
    title: 'Guess the track: a daily F1 circuit puzzle | PitCorner',
    about: 'Recognise an F1 circuit from a small piece of its map. Every wrong guess shows more of the lap. A new track every day. Free, no account.' },
  { id: 'link', path: 'driver-link', name: 'Driver link', section: 'daily',
    title: 'Driver link: connect F1 drivers by teammates | PitCorner',
    about: 'Get from one F1 driver to another by naming teammates, step by step. How short can you make the chain? A new pair every day. Free, no account.' },
  { id: 'podium', path: 'predict-the-podium', name: 'Predict the podium', section: 'daily',
    title: 'Predict the podium of the next F1 race | PitCorner',
    about: 'Name the top three before each F1 race and collect points over the season. Picks close when the race starts. Free, no account.' },
];

/** A page's words with the season filled in */
export const inWords = (text, year = seasonNow()) => text.replaceAll('{year}', year);
