// =============================================
// PITCORNER — Draws the race page graphs
// Everyone is a thin grey line. The chosen few are thick, in team colour, with their pit stops marked.
// Safety cars and red flags are shaded behind the lines.
// =============================================

const GREY = '#484b50', TEXT = '#9ba1aa', DIM = '#737983', PANEL = '#212429';
const SHADE = { sc: 'rgba(229, 185, 30, 0.15)', vsc: 'rgba(229, 185, 30, 0.09)', red: 'rgba(225, 6, 0, 0.2)', slow: 'rgba(255, 255, 255, 0.05)' };
const font = (size, weight = 500) => `${weight} ${size}px Archivo, sans-serif`;

/** Keep labels at least `gap` apart and inside the plot. Moves them as little as it can. */
function spread(labels, gap, top, bottom) {
  labels.sort((a, b) => a.y - b.y);
  labels.forEach((l, i) => { l.y = Math.max(l.y, i ? labels[i - 1].y + gap : top); });
  for (let i = labels.length - 1; i >= 0; i--) labels[i].y = Math.min(labels[i].y, i === labels.length - 1 ? bottom : labels[i + 1].y - gap);
  return labels;
}

/**
 * @param o { lines: [{ dn, code, color, dash, lit, data, dots, pits }], low, high, down: low values on top,
 *   from, to: first and last point shown, xTicks: [[point, label]], yTicks: [[value, label]],
 *   bands: [{ from, to, kind, label }], names: both ends carry a name and a place, join: draw across missing points,
 *   dotted: single points matter more than the line, so everyone gets them,
 *   outside: a name with no room next to the end of its line goes to the right of the graph,
 *   padLeft, padRight, hover: point under the pointer }
 * @returns { pointAt(x), nearest(x, y) } to find what is under the pointer
 */
export function drawRaceLines(canvas, o) {
  canvas._redraw = () => drawRaceLines(canvas, { ...o, hover: null });
  if (!canvas.offsetWidth) return null; // hidden tab: redrawVisibleCharts() paints it once shown
  const ctx = canvas.getContext('2d'), dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  const left = o.padLeft, right = W - o.padRight, top = o.bands.length ? 38 : 14, bottom = H - 28;
  const x = i => left + ((i - o.from) / (o.to - o.from || 1)) * (right - left);
  const y = v => { const share = (v - o.low) / (o.high - o.low || 1); return top + (o.down ? share : 1 - share) * (bottom - top); };
  const visible = line => {
    const points = [];
    for (let i = o.from; i <= o.to; i++) if (line.data[i] != null) points.push(i);
    return points;
  };

  // Shaded stretches, named above the graph
  const named = [], labels = [];
  ctx.font = font(11.5, 600);
  for (const b of o.bands) {
    const a = Math.max(left, x(b.from)), z = Math.min(right, x(b.to));
    if (z <= a) continue;
    ctx.fillStyle = SHADE[b.kind];
    ctx.fillRect(a, top, z - a, bottom - top);
    // Two of the same close together share a name
    const near = labels.find(l => l.label === b.label && a - l.z < 24);
    if (near) near.z = z; else labels.push({ label: b.label, a, z });
  }
  ctx.fillStyle = TEXT;
  ctx.textAlign = 'left';
  for (const { label, a, z } of labels) {
    const width = ctx.measureText(label).width;
    const at = Math.max(left, Math.min(right - width, (a + z) / 2 - width / 2));
    const row = [0, 1].find(r => !named.some(n => n.row === r && at < n.end + 8 && at + width > n.at - 8));
    if (row === undefined) continue;
    named.push({ row, at, end: at + width });
    ctx.fillText(label, at, top - 7 - row * 15);
  }

  ctx.font = font(12);
  ctx.lineWidth = 1;
  for (const [value, label] of o.yTicks) {
    const at = y(value);
    if (at < top - 1 || at > bottom + 1) continue;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.beginPath();
    ctx.moveTo(left, at);
    ctx.lineTo(right, at);
    ctx.stroke();
    ctx.fillStyle = TEXT;
    ctx.textAlign = 'right';
    if (label) ctx.fillText(label, left - 8, at + 4);
  }
  ctx.fillStyle = TEXT;
  // The first and last always get their label, those in between only where there is room
  const written = [];
  ctx.textAlign = 'left';
  for (const [i, label] of [o.xTicks[0], o.xTicks.at(-1), ...o.xTicks.slice(1, -1)]) {
    const width = ctx.measureText(label).width, at = i === o.from && !o.names ? x(i) : x(i) - width / 2;
    if (written.some(w => at < w.end + 10 && at + width > w.at - 10)) continue;
    written.push({ at, end: at + width });
    ctx.fillText(label, at, H - 8);
  }

  // Lines: grey ones first, so the chosen ones lie on top
  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 6, top - 6, right - left + 12, bottom - top + 12);
  ctx.clip();
  ctx.lineJoin = ctx.lineCap = 'round';
  const ordered = [...o.lines].sort((a, b) => Boolean(a.lit) - Boolean(b.lit));
  for (const line of ordered) {
    const points = visible(line);
    if (line.dots && (line.lit || o.dotted)) {
      ctx.fillStyle = line.lit ? line.color : '#fff';
      ctx.globalAlpha = !line.lit ? 0.2 : o.dotted ? 1 : 0.45;
      for (let i = o.from; i <= o.to; i++) if (line.dots[i] != null) { ctx.beginPath(); ctx.arc(x(i), y(line.dots[i]), o.dotted ? (line.lit ? 4.5 : 2.5) : 2, 0, 7); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = line.lit ? line.color : GREY;
    ctx.lineWidth = line.lit ? (o.dotted ? 2 : 3) : 1.25;
    ctx.setLineDash(line.lit && line.dash || []);
    ctx.beginPath();
    points.forEach((i, k) => (k && (o.join || points[k - 1] === i - 1) ? ctx.lineTo(x(i), y(line.data[i])) : ctx.moveTo(x(i), y(line.data[i]))));
    ctx.stroke();
    ctx.setLineDash([]);
    if (line.lit) for (const lap of line.pits || []) {
      if (lap < o.from || lap > o.to || line.data[lap] == null) continue;
      ctx.beginPath();
      ctx.arc(x(lap), y(line.data[lap]), 4.5, 0, 7);
      ctx.fillStyle = PANEL;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();

  // Names. On the right for whoever got that far, next to the line for whoever stopped earlier.
  const ends = [], starts = [], beside = [];
  for (const line of [...ordered].reverse()) {
    const points = visible(line);
    if (!points.length) continue;
    const first = points[0], last = points.at(-1), at = y(line.data[last]);
    if (o.names && first === o.from) starts.push({ y: y(line.data[first]), line, text: line.code, place: line.data[first] });
    if (last === o.to) {
      if (line.lit || (at >= top - 1 && at <= bottom + 1)) ends.push({ y: at, line, text: line.code, place: line.data[last] });
    } else if (o.outside && x(last) + 80 > right) {
      ends.push({ y: at, line, text: line.code });
    } else if ((line.lit || o.names) && at >= top && at <= bottom) {
      if (beside.some(b => Math.abs(b.x - x(last)) < 32 && Math.abs(b.y - at) < 11)) continue;
      beside.push({ x: x(last), y: at });
      ctx.font = font(11, line.lit ? 700 : 500);
      ctx.fillStyle = line.lit ? line.color : DIM;
      const fits = x(last) + 30 < right;
      ctx.textAlign = fits ? 'left' : 'right';
      ctx.fillText(line.code, x(last) + (fits ? 6 : -6), at + 4);
    }
  }
  const paint = (labels, side) => {
    for (const l of labels) {
      ctx.font = font(11.5, l.line.lit ? 700 : 500);
      ctx.fillStyle = l.line.lit ? l.line.color : DIM;
      ctx.textAlign = side === 'left' ? 'right' : 'left';
      ctx.fillText(o.names ? (side === 'left' ? `${l.text}  ${l.place}` : `${l.place}  ${l.text}`) : l.text, side === 'left' ? left - 10 : right + 10, l.y + 4);
    }
  };
  if (o.names) {
    const gap = Math.min(13, (bottom - top) / Math.max(1, starts.length, ends.length));
    paint(spread(starts, gap, top, bottom), 'left');
    paint(spread(ends, gap, top, bottom), 'right');
  } else {
    // The chosen ones always get a name, the others only where there is room
    const chosen = spread(ends.filter(l => l.line.lit), 13, top, bottom);
    for (const l of ends.filter(l => !l.line.lit)) if (chosen.every(c => Math.abs(c.y - l.y) >= 13)) chosen.push(l);
    paint(chosen, 'right');
  }

  if (o.hover != null) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x(o.hover), top);
    ctx.lineTo(x(o.hover), bottom);
    ctx.stroke();
    for (const line of ordered) {
      const at = line.data[o.hover];
      if (!line.lit || at == null || y(at) < top - 1 || y(at) > bottom + 1) continue;
      ctx.beginPath();
      ctx.arc(x(o.hover), y(at), 4, 0, 7);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
  }

  return {
    pointAt: px => (px < left - 12 || px > right + 12 ? null : Math.max(o.from, Math.min(o.to, Math.round(o.from + ((px - left) / (right - left)) * (o.to - o.from))))),
    nearest: (px, py) => {
      const spot = o.from + ((px - left) / (right - left)) * (o.to - o.from), a = Math.max(o.from, Math.min(o.to, Math.floor(spot))), b = Math.min(o.to, a + 1);
      let best = null;
      for (const line of o.lines) {
        const from = line.data[a] ?? line.data[b], to = line.data[b] ?? line.data[a];
        if (from == null) continue;
        const far = Math.abs(y(from + (to - from) * Math.max(0, Math.min(1, spot - a))) - py);
        if (far < 14 && !(best?.far <= far)) best = { dn: line.dn, far };
      }
      return best?.dn ?? null;
    }
  };
}
