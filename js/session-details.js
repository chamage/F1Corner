// =============================================
// PITCORNER — Prepared session details (2023 onwards)
// data/details/{session_key}.json holds what OpenF1 says about one finished session: laps, tyres,
// pit stops, places, overtakes, race control, weather, drivers, result, grid and the final gaps.
// scripts/build-details.mjs packs them, js/api.js reads them and asks OpenF1 for anything missing.
// =============================================

/** Not used by the site, or the same on every row */
const LEFT_OUT = new Set(['session_key', 'meeting_key', 'segments_sector_1', 'segments_sector_2', 'segments_sector_3', 'headshot_url']);

/** 1765112607584 -> "2025-12-07T13:03:27.584000+00:00", the way OpenF1 writes it */
const asDate = ms => new Date(ms).toISOString().replace(/\.000Z$/, 'Z').replace(/(\.\d+)?Z$/, (_, part) => `${part ? `${part}000` : ''}+00:00`);

/** Rows of objects -> the field names once, then only values. Dates become milliseconds since `start`. */
export function packRows(rows) {
  const fields = [...new Set(rows.flatMap(Object.keys))].filter(f => !LEFT_OUT.has(f));
  const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && asDate(Date.parse(v)) === v;
  const dates = fields.filter(f => rows.some(r => r[f] != null) && rows.every(r => r[f] == null || isDate(r[f])));
  const start = dates.length ? Math.min(...rows.flatMap(r => dates.filter(f => r[f] != null).map(f => Date.parse(r[f])))) : undefined;
  return {
    fields, dates: dates.length ? dates : undefined, start,
    rows: rows.map(r => fields.map(f => (r[f] == null ? null : dates.includes(f) ? Date.parse(r[f]) - start : r[f])))
  };
}

export function unpackRows({ fields, dates = [], start, rows }, session_key, meeting_key) {
  return rows.map(values => {
    const row = { session_key, meeting_key };
    fields.forEach((f, i) => { row[f] = values[i] !== null && dates.includes(f) ? asDate(start + values[i]) : values[i]; });
    return row;
  });
}

/** Gaps arrive every few seconds, but the site shows only each driver's last one: keep that, and the last known number */
export function lastGaps(intervals) {
  const last = new Map(), known = new Map();
  const isLater = (a, b) => !b || new Date(a.date) > new Date(b.date);
  for (const row of intervals) {
    if (isLater(row, last.get(row.driver_number))) last.set(row.driver_number, row);
    if (row.gap_to_leader != null && isLater(row, known.get(row.driver_number))) known.set(row.driver_number, row);
  }
  return [...new Set([...known.values(), ...last.values()])];
}
