// =============================================
// PITCORNER — Lightweight Canvas Charts
// No dependencies — pure canvas rendering
// =============================================

/**
 * Repaint every visible canvas chart. Needed after a resize or rotation (canvases stretch)
 * and after a tab becomes visible (canvases drawn while hidden have no size).
 */
export function redrawVisibleCharts() {
  document.querySelectorAll('canvas').forEach(c => {
    if (c._redraw && c.offsetWidth) c._redraw();
  });
}

/**
 * Give lines that share a colour (teammates) a dash pattern so they can be told apart.
 */
export function withTeammateDashes(datasets) {
  const seen = new Map();
  return datasets.map(ds => {
    const n = seen.get(ds.color) || 0;
    seen.set(ds.color, n + 1);
    return n === 0 ? ds : { ...ds, dash: n === 1 ? [7, 5] : [2, 4] };
  });
}

/**
 * Draw a multi-line chart (lap times, etc.)
 * @param {HTMLCanvasElement} canvas
 * @param {Array<{label, data: number[], color}>} datasets
 * @param {Object} options
 */
export function drawLineChart(canvas, datasets, options = {}) {
  canvas._redraw = () => drawLineChart(canvas, datasets, { ...options, hoveredIndex: undefined });
  if (!canvas.offsetWidth) return; // hidden tab: redrawVisibleCharts() paints it once shown
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;

  const {
    padTop = 20,
    padRight = 20,
    padBottom = 40,
    padLeft = 60,
    yLabel = '',
    xLabel = '',
    invertY = false,
    gridLines = true,
    showDots = false,
    lineWidth = 1.5,
    yMin: forceYMin,
    yMax: forceYMax,
    yDecimals,
    hoveredIndex,
    xLabels,
    endLabels = false,
  } = options;

  const plotW = W - padLeft - padRight;
  const plotH = H - padTop - padBottom;

  // Find data bounds
  let allVals = datasets.flatMap(d => d.data.filter(v => v != null && !isNaN(v)));
  if (!allVals.length) {
    ctx.fillStyle = '#9ba1aa';
    ctx.font = '14px Archivo, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No data available', W / 2, H / 2);
    return;
  }

  let yMin = forceYMin ?? Math.min(...allVals);
  let yMax = forceYMax ?? Math.max(...allVals);
  const yPad = (yMax - yMin) * 0.08 || 1;
  
  if (forceYMin === undefined) {
    yMin -= yPad;
  }
  if (forceYMax === undefined) {
    yMax += yPad;
  }

  const maxLen = Math.max(...datasets.map(d => d.data.length));

  function xPos(i) { return padLeft + (i / (maxLen - 1 || 1)) * plotW; }
  function yPos(v) {
    const ratio = (v - yMin) / (yMax - yMin);
    return invertY
      ? padTop + ratio * plotH
      : padTop + (1 - ratio) * plotH;
  }

  // Clear
  ctx.clearRect(0, 0, W, H);

  // Grid
  if (gridLines) {
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 1;
    const gridCount = 5;
    for (let i = 0; i <= gridCount; i++) {
      const y = padTop + (plotH / gridCount) * i;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      // Y labels
      const val = invertY
        ? yMin + ((yMax - yMin) / gridCount) * i
        : yMax - ((yMax - yMin) / gridCount) * i;
      ctx.fillStyle = '#9ba1aa';
      ctx.font = '10px Archivo, sans-serif';
      ctx.textAlign = 'right';
      
      const isIntegerOnly = !allVals.some(v => v % 1 !== 0);
      const decimals = yDecimals !== undefined ? yDecimals : (isIntegerOnly ? 0 : 1);
      ctx.fillText(val.toFixed(decimals), padLeft - 8, y + 3);
    }
  }

  // X axis labels
  if (maxLen > 1) {
    ctx.fillStyle = '#9ba1aa';
    ctx.font = '10px Archivo, sans-serif';
    ctx.textAlign = 'center';
    const step = Math.max(1, Math.floor(maxLen / 10));
    for (let i = 0; i < maxLen; i += step) {
      const labelText = xLabels ? xLabels[i] : (i + 1);
      ctx.fillText(labelText, xPos(i), H - padBottom + 20);
    }
    if (xLabel) {
      ctx.fillText(xLabel, padLeft + plotW / 2, H - 5);
    }
  }

  // Draw lines
  for (const ds of datasets) {
    ctx.strokeStyle = ds.color || '#e10600';
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.globalAlpha = ds.alpha || 0.85;
    ctx.setLineDash(ds.dash || []);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < ds.data.length; i++) {
      const v = ds.data[i];
      if (v == null || isNaN(v)) { started = false; continue; }
      const x = xPos(i);
      const y = yPos(v);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    if (showDots) {
      for (let i = 0; i < ds.data.length; i++) {
        const v = ds.data[i];
        if (v == null || isNaN(v)) continue;
        ctx.beginPath();
        ctx.arc(xPos(i), yPos(v), 2.5, 0, Math.PI * 2);
        ctx.fillStyle = ds.color || '#e10600';
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // Direct labels at the end of each line, nudged apart so they never overlap
  if (endLabels) {
    const labels = datasets.map(ds => {
      let i = ds.data.length - 1;
      while (i >= 0 && (ds.data[i] == null || isNaN(ds.data[i]))) i--;
      return i < 0 ? null : { text: ds.shortLabel || ds.label, color: ds.color, y: yPos(ds.data[i]) };
    }).filter(Boolean).sort((a, b) => a.y - b.y);
    const gap = 13;
    for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + gap);
    for (let i = labels.length - 1; i >= 0; i--) {
      labels[i].y = Math.min(labels[i].y, (i === labels.length - 1 ? padTop + plotH : labels[i + 1].y - gap));
    }
    ctx.font = '600 11px Archivo, sans-serif';
    ctx.textAlign = 'left';
    for (const l of labels) {
      ctx.fillStyle = l.color || '#f0f0f5';
      ctx.fillText(l.text, padLeft + plotW + 8, l.y + 4);
    }
  }

  // Hover indicator line & dot highlights
  if (hoveredIndex !== undefined && hoveredIndex >= 0 && hoveredIndex < maxLen) {
    const hX = xPos(hoveredIndex);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(hX, padTop);
    ctx.lineTo(hX, H - padBottom);
    ctx.stroke();
    ctx.setLineDash([]); // reset

    for (const ds of datasets) {
      const v = ds.data[hoveredIndex];
      if (v == null || isNaN(v)) continue;
      const hY = yPos(v);

      // Outer glow circle
      ctx.beginPath();
      ctx.arc(hX, hY, 6, 0, Math.PI * 2);
      ctx.fillStyle = ds.color || '#e10600';
      ctx.globalAlpha = 0.4;
      ctx.fill();
      ctx.globalAlpha = 1.0;

      // Inner core circle
      ctx.beginPath();
      ctx.arc(hX, hY, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = ds.color || '#e10600';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

/**
 * Draw position chart (P1 at top) — inverted Y axis
 */
export function drawPositionChart(canvas, datasets, options = {}) {
  drawLineChart(canvas, datasets, {
    ...options,
    invertY: true,
    yMin: 0.5,
    yMax: Math.max(20, ...(datasets.flatMap(d => d.data.filter(v => v != null)))) + 0.5,
    lineWidth: 2,
  });
}

/**
 * Draw a horizontal bar chart
 */
export function drawBarChart(canvas, data, options = {}) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;

  const { padLeft = 60, padRight = 20, padTop = 10, padBottom = 10, barHeight = 24, gap = 6 } = options;

  const maxVal = Math.max(...data.map(d => d.value), 1);

  data.forEach((item, i) => {
    const y = padTop + i * (barHeight + gap);
    const barW = ((item.value / maxVal) * (W - padLeft - padRight));

    // Label
    ctx.fillStyle = '#9898ad';
    ctx.font = '11px Archivo, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(item.label, padLeft - 8, y + barHeight / 2 + 4);

    // Bar
    ctx.fillStyle = item.color || '#e10600';
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.roundRect(padLeft, y, Math.max(barW, 2), barHeight, 4);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Value
    ctx.fillStyle = '#f0f0f5';
    ctx.font = '11px Archivo, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(item.value, padLeft + barW + 8, y + barHeight / 2 + 4);
  });
}

/**
 * Draw a tiny sparkline
 */
export function drawSparkline(canvas, data, color = '#e10600', filled = false) {
  canvas._redraw = () => drawSparkline(canvas, data, color, filled);
  if (!canvas.offsetWidth) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;

  const vals = data.filter(v => v != null && !isNaN(v));
  if (vals.length < 2) return;

  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const range = max - min || 1;

  const pad = filled ? 8 : 2;
  const points = [];

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v == null || isNaN(v)) continue;
    const x = pad + (i / (data.length - 1)) * (W - pad * 2);
    const y = pad + (1 - (v - min) / range) * (H - pad * 2);
    points.push({ x, y });
  }

  if (points.length < 2) return;

  // Filled area
  if (filled) {
    const gradient = ctx.createLinearGradient(0, 0, 0, H);
    gradient.addColorStop(0, color + '40');
    gradient.addColorStop(1, color + '05');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(points[0].x, H - pad);
    for (const p of points) ctx.lineTo(p.x, p.y);
    ctx.lineTo(points[points.length - 1].x, H - pad);
    ctx.closePath();
    ctx.fill();
  }

  // Line
  ctx.strokeStyle = color;
  ctx.lineWidth = filled ? 2.5 : 1.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i < points.length; i++) {
    if (i === 0) ctx.moveTo(points[i].x, points[i].y);
    else ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();

  // Dots on each data point (filled mode)
  if (filled) {
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#111118';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  } else {
    // Just a dot on last value
    const last = points[points.length - 1];
    ctx.beginPath();
    ctx.arc(last.x, last.y, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}
