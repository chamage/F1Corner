// The track of every race. Our results only say the town, and some towns had several tracks.
// A new track since 2023 gets the short name from the results until it has a line here.
import { slug } from '../js/links.js';

// circuit_key in the results since 2023
const BY_KEY = {
  2: 'Silverstone', 4: 'Hungaroring', 6: 'Imola', 7: 'Spa-Francorchamps', 9: 'Circuit of the Americas', 10: 'Albert Park', 12: 'Sepang', 14: 'Interlagos', 15: 'Catalunya', 19: 'Red Bull Ring',
  22: 'Circuit de Monaco', 23: 'Circuit Gilles Villeneuve', 39: 'Monza', 46: 'Suzuka', 49: 'Shanghai', 55: 'Zandvoort', 61: 'Marina Bay', 63: 'Bahrain International Circuit', 65: 'Hermanos Rodríguez',
  70: 'Yas Marina', 144: 'Baku City Circuit', 149: 'Jeddah Corniche', 150: 'Lusail', 151: 'Miami International Autodrome', 152: 'Las Vegas Strip', 153: 'Madring'
};
// town before 2023: the track, or [last year, track] for each when there were several
const BY_TOWN = {
  silverstone: 'Silverstone', 'monte-carlo': 'Circuit de Monaco', indianapolis: 'Indianapolis', bern: 'Bremgarten', spa: 'Spa-Francorchamps', reims: 'Reims-Gueux', monza: 'Monza',
  nurburg: [[1976, 'Nordschleife'], [2022, 'Nürburgring']], barcelona: [[1954, 'Pedralbes'], [1975, 'Montjuïc'], [2022, 'Catalunya']], rouen: 'Rouen-Les-Essarts', zandvoort: 'Zandvoort',
  'buenos-aires': 'Autódromo de Buenos Aires', liverpool: 'Aintree', pescara: 'Pescara', oporto: 'Boavista', casablanca: 'Ain-Diab', berlin: 'AVUS', lisbon: 'Monsanto', florida: 'Sebring',
  california: [[1960, 'Riverside'], [1983, 'Long Beach']], 'new-york-state': 'Watkins Glen', 'eastern-cape-province': 'East London', 'mexico-city': 'Hermanos Rodríguez', kent: 'Brands Hatch',
  styria: 'Zeltweg airfield', 'clermont-ferrand': 'Charade', midrand: 'Kyalami', 'le-mans': 'Bugatti Circuit', ontario: 'Mosport Park', madrid: 'Jarama', quebec: 'Mont-Tremblant', hockenheim: 'Hockenheimring',
  spielberg: [[1987, 'Österreichring'], [2022, 'Red Bull Ring']], 'le-castellet': 'Paul Ricard', brussels: 'Nivelles', 'sao-paulo': 'Interlagos', 'heusden-zolder': 'Zolder', anderstorp: 'Anderstorp',
  dijon: 'Dijon-Prenois', oyama: 'Fuji', 'rio-de-janeiro': 'Jacarepaguá', montreal: 'Circuit Gilles Villeneuve', imola: 'Imola', nevada: 'Caesars Palace', detroit: 'Detroit', dallas: 'Fair Park', estoril: 'Estoril',
  adelaide: 'Adelaide', 'jerez-de-la-frontera': 'Jerez', budapest: 'Hungaroring', suzuka: 'Suzuka', phoenix: 'Phoenix', 'magny-cours': 'Magny-Cours', 'castle-donington': 'Donington Park', okayama: 'TI Circuit Aida',
  melbourne: 'Albert Park', 'kuala-lumpur': 'Sepang', sakhir: 'Bahrain International Circuit', shanghai: 'Shanghai', istanbul: 'Istanbul Park', valencia: 'Valencia Street Circuit', 'marina-bay': 'Marina Bay',
  'abu-dhabi': 'Yas Marina', 'yeongam-county': 'Korea International Circuit', 'uttar-pradesh': 'Buddh', austin: 'Circuit of the Americas', sochi: 'Sochi Autodrom', baku: 'Baku City Circuit', mugello: 'Mugello',
  portimao: 'Algarve', lusail: 'Lusail', jeddah: 'Jeddah Corniche', miami: 'Miami International Autodrome'
};

export function trackName(race, year) {
  if (race.circuit) return BY_KEY[race.circuit] || race.town;
  const found = BY_TOWN[slug(race.town)];
  return typeof found === 'string' ? found : found?.find(([last]) => year <= last)?.[1] || race.town;
}
