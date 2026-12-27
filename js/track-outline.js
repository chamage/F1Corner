// =============================================
// PITCORNER — Line drawing of a circuit, the same style for every race
// The drawings are made by scripts/track-outlines.mjs from the 3D tracks, so circuits raced since 2023 have one.
// =============================================

let list = null;

/** @returns {Promise<(gp) => string>} gives the drawing for a race weekend as HTML, or '' without one */
export async function trackOutlines() {
  list ||= fetch('./data/tracks/outlines.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  const known = await list;
  if (!known) list = null; // try again next time
  return gp => {
    // Older seasons number their circuits differently, and many tracks have been rebuilt since
    const o = new Date(gp?.date_start).getUTCFullYear() >= 2023 ? known?.[gp.circuit_key] : null;
    return o ? `<svg class="track-outline" viewBox="-5 -5 ${o.w + 10} ${o.h + 10}" aria-hidden="true"><path d="${o.d}"/><path d="${o.d}"/></svg>` : '';
  };
}
