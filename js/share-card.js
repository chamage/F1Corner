// =============================================
// PITCORNER — Results of the games as a picture
// The puzzles show how it went, never the answer: no names and no numbers from the guesses.
// =============================================

import { textOn } from './utils.js';

const W = 1080, H = 1350, EDGE = 72, INNER = W - 2 * EDGE; // 4:5, the tallest shape every feed shows uncropped
const C = { page: '#1b1c20', panel: '#23262b', raised: '#2d3137', line: '#3a3f47', text: '#f5f5f3', soft: '#b3b8c0', soft2: '#7b838f', red: '#e10600', yes: '#23934f', near: '#c0921a', no: '#444a53' };
const HELMET = 'M8 27c0-9.400 7-16 16.500-16C34 11 40 17.500 40 26v5a4 4 0 0 1-4 4H14a6 6 0 0 1-6-6z';
const VISOR = 'M27 19.500h14.500a1.500 1.500 0 0 1 1.500 1.500v5a1.500 1.500 0 0 1-1.500 1.500H29.500a5 5 0 0 1-5-5.500a2.500 2.500 0 0 1 2.500-2.500z';

const EMBLEM = {
  helmet(ctx) {
    ctx.fill(new Path2D(HELMET));
    ctx.fillStyle = C.soft2;
    ctx.strokeStyle = C.panel;
    ctx.lineWidth = 2.4;
    ctx.stroke(new Path2D(VISOR));
    ctx.fill(new Path2D(VISOR));
  },
  grid(ctx) {
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = [0, 4, 8].includes(i) ? C.soft2 : C.line;
      ctx.beginPath();
      ctx.roundRect(12 + (i % 3) * 9.4, 10 + Math.floor(i / 3) * 9.4, 8, 8, 1.4);
      ctx.fill();
    }
  },
  // Waving on a pole: a flat square of checks looks like a picture that failed to load
  flag(ctx) {
    ctx.translate(24, 23);
    ctx.rotate(0.16);
    ctx.scale(0.84, 0.84);
    ctx.translate(-24, -23);
    const wide = 6, high = 5.6, wave = x => 2.6 * Math.sin((x / 30) * Math.PI * 2), x0 = 11, y0 = 9;
    for (let i = 0; i < 20; i++) {
      const x = (i % 5) * wide, y = y0 + Math.floor(i / 5) * high;
      ctx.beginPath();
      for (let s = 0; s <= 6; s++) ctx.lineTo(x0 + x + s, y + wave(x + s));
      for (let s = 6; s >= 0; s--) ctx.lineTo(x0 + x + s, y + high + wave(x + s));
      ctx.fillStyle = ((i % 5) + Math.floor(i / 5)) % 2 ? C.line : C.text;
      ctx.fill();
    }
    ctx.fillStyle = C.soft2;
    ctx.beginPath();
    ctx.roundRect(8.4, 6, 2.6, 37, 1.3);
    ctx.fill();
  },
  link(ctx) {
    ctx.lineWidth = 4.4;
    [[7, C.line], [21, C.soft2]].forEach(([x, color]) => {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, 16, 20, 14, 7);
      ctx.stroke();
    });
  },
  podium(ctx) {
    [[8, 23, 14, C.line], [20, 13, 24, C.soft2], [32, 27, 10, C.line]].forEach(([x, y, h, color]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, 11, h, [1.6, 1.6, 0, 0]);
      ctx.fill();
    });
  }
};

/**
 * @param o { title, date, color: of the result, big and small: in the result block, lines: beside it, emblem, cta: bottom line,
 *   body: one of the functions below, which fills the space from 580 to 1240 }
 * @returns a PNG as a Blob
 */
export async function drawCard({ title, date, color, big, small, lines, emblem, body, cta = 'Can you do better?' }) {
  await Promise.all(['500 30px Archivo', '700 30px Archivo', '800 90px Archivo'].map(f => document.fonts.load(f))).catch(() => {});
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [W, H];
  const ctx = canvas.getContext('2d');
  const text = (words, x, y, { size, weight = 500, color = C.text, align = 'left', wide = false, fit = Infinity }) => {
    const use = px => {
      ctx.font = `${weight} ${px}px Archivo, sans-serif`;
      if ('fontStretch' in ctx) ctx.fontStretch = wide ? 'expanded' : 'normal';
    };
    use(size);
    const long = ctx.measureText(words).width;
    if (long > fit) use(size * fit / long);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(words, x, y);
    return ctx.measureText(words).width;
  };
  const box = (x, y, w, h, r, fill) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const outline = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, w - 2, h - 2, r);
    ctx.strokeStyle = C.raised;
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);

  // Site name and date
  box(EDGE, 64, 76, 76, 12, C.red);
  text('PIT', EDGE + 38, 114, { size: 32, weight: 800, align: 'center', wide: true });
  const pit = text('Pit', EDGE + 96, 117, { size: 44, weight: 800 });
  text('Corner', EDGE + 96 + pit, 117, { size: 44, weight: 800, color: '#ff2a22' });
  text(date, W - EDGE, 115, { size: 32, color: C.soft, align: 'right' });

  text(title, EDGE, 262, { size: 96, weight: 800, wide: true, fit: INNER });

  // The result, like a place in the standings
  const top = 312, tall = 230;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(EDGE, top, INNER, tall, 18);
  ctx.clip();
  ctx.fillStyle = C.panel;
  ctx.fillRect(EDGE, top, INNER, tall);
  ctx.fillStyle = C[color];
  ctx.fillRect(EDGE, top, 230, tall);
  ctx.translate(W - EDGE - 270, top - 20);
  ctx.scale(5.8, 5.8);
  ctx.fillStyle = C.line;
  EMBLEM[emblem](ctx);
  ctx.restore();
  text(String(big), EDGE + 115, top + 142, { size: 140, weight: 800, align: 'center', wide: true, fit: 190 });
  text(small, EDGE + 115, top + 194, { size: 36, weight: 700, align: 'center', fit: 200 });
  const said = lines.filter(Boolean), start = top + tall / 2 - (said.length - 1) * 25 + 15;
  said.forEach((l, i) => text(l, EDGE + 266, start + i * 50, { fit: 422, ...(i ? { size: 34, color: C.soft } : { size: 44, weight: 750 }) }));

  body({ ctx, text, box, outline });

  text(cta, EDGE, H - 68, { size: 38, weight: 700 });
  text('pitcorner.com', W - EDGE, H - 68, { size: 38, weight: 700, align: 'right' });
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no picture'))), 'image/png'));
}

/** One row of coloured tiles per guess, and empty ones for the guesses that weren't needed.
 * rows: [['yes' | 'near' | 'no', ...], ...]; total: guesses allowed */
export const tileRows = ({ labels, rows, total, y: y0 = 634 }) => ({ text, box, outline }) => {
  const gap = 10, first = 56, wide = (INNER - first - gap * (labels.length - 1)) / labels.length, high = 58;
  labels.forEach((l, i) => text(l, EDGE + first + i * (wide + gap) + wide / 2, y0 - 20, { size: 25, color: C.soft, align: 'center' }));
  for (let r = 0; r < total; r++) {
    const y = y0 + r * (high + gap), row = rows[r];
    text(String(r + 1), EDGE + 8, y + 40, { size: 30, weight: 700, color: row ? C.text : C.no });
    labels.forEach((_, i) => {
      const x = EDGE + first + i * (wide + gap);
      if (row) box(x, y, wide, high, 9, C[row[i]]);
      else outline(x, y, wide, high, 9);
    });
  }
};

/** The F1 grid with its conditions, ticks where a driver was found. filled: nine times true or false */
export const gridSquares = ({ rows, columns, filled }) => ({ ctx, text, box, outline }) => {
  const gap = 12, first = 216, wide = (INNER - first - 3 * gap) / 3, high = 168, y0 = 652;
  columns.forEach((l, i) => text(l, EDGE + first + gap + i * (wide + gap) + wide / 2, y0 - 24, { size: 34, weight: 700, align: 'center', fit: wide - 6 }));
  rows.forEach((l, r) => text(l, EDGE, y0 + r * (high + gap) + high / 2 + 12, { size: 34, weight: 700, fit: first - 8 }));
  filled.forEach((on, i) => {
    const x = EDGE + first + gap + (i % 3) * (wide + gap), y = y0 + Math.floor(i / 3) * (high + gap);
    if (!on) return outline(x, y, wide, high, 12);
    box(x, y, wide, high, 12, C.yes);
    ctx.beginPath();
    ctx.moveTo(x + wide / 2 - 30, y + high / 2 + 2);
    ctx.lineTo(x + wide / 2 - 8, y + high / 2 + 24);
    ctx.lineTo(x + wide / 2 + 32, y + high / 2 - 22);
    ctx.strokeStyle = C.text;
    ctx.lineWidth = 12;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke();
  });
};

/** The piece of the track to guess, with the guesses below. piece: from pieceOf() */
export const trackPiece = ({ piece: { d, box: [x, y, w, h] }, ...tiles }) => tools => {
  const { ctx, box } = tools, top = 574, tall = 232, scale = Math.min((tall - 48) / h, (INNER - 80) / w);
  box(EDGE, top, INNER, tall, 18, C.panel);
  ctx.save();
  ctx.translate(W / 2 - (x + w / 2) * scale, top + tall / 2 - (y + h / 2) * scale);
  ctx.scale(scale, scale);
  ctx.strokeStyle = C.text;
  ctx.lineWidth = 11 / scale;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(d));
  ctx.restore();
  tileRows({ ...tiles, y: 864 })(tools);
};

/** The two drivers to link, with the names that were tried between them. tries: ['yes' | 'near' | 'no', ...] */
export const linkChain = ({ from, to, tries, total, least }) => ({ ctx, text, box, outline }) => {
  const top = 590, high = 150, low = 1034, gap = 12, wide = (INNER - gap * (total - 1)) / total, mid = (top + high + low) / 2;
  box(W / 2 - 3, top + high, 6, low - top - high, 0, C.line);
  box(EDGE, mid - wide / 2 - 14, INNER, wide + 28, 0, C.page);
  [[from, top], [to, low]].forEach(([name, y]) => {
    box(EDGE, y, INNER, high, 16, C.panel);
    text(name, W / 2, y + high / 2 + 20, { size: 58, weight: 800, align: 'center', fit: INNER - 80 });
  });
  for (let i = 0; i < total; i++) {
    const x = EDGE + i * (wide + gap), y = mid - wide / 2;
    if (tries[i]) box(x, y, wide, wide, 10, C[tries[i]]);
    else outline(x, y, wide, wide, 10);
  }
  text(`It can be done with ${least} in between`, W / 2, low + high + 40, { size: 28, color: C.soft, align: 'center' });
};

/** Three drivers like in the standings. list: [{ name, team, color, points }]; result: surnames, once the race is over */
export const podiumSteps = (list, result = null) => ({ text, box }) => {
  const gap = 14, high = result ? 176 : 192, y0 = 580;
  list.forEach(({ name, team, color, points }, i) => {
    const y = y0 + i * (high + gap), mid = y + high / 2, room = INNER - 176 - (result ? 190 : 40);
    box(EDGE, y, INNER, high, 16, C.panel);
    box(EDGE, y, 132, high, [16, 0, 0, 16], color);
    text(String(i + 1), EDGE + 66, mid + 34, { size: 96, weight: 800, align: 'center', wide: true, color: textOn(color) });
    text(name, EDGE + 168, mid + (team ? 4 : 18), { size: 56, weight: 750, fit: room });
    if (team) text(team, EDGE + 168, mid + 50, { size: 32, color: C.soft, fit: room });
    if (!result) return;
    box(W - EDGE - 158, y + 22, 136, high - 44, 12, points >= 5 ? C.yes : points ? C.near : C.no);
    text(points ? `+${points}` : '0', W - EDGE - 90, mid + 22, { size: 62, weight: 800, align: 'center' });
  });
  if (result) text(`Result: ${result.join(', ')}`, EDGE, y0 + 3 * (high + gap) + 36, { size: 32, color: C.soft, fit: INNER });
};

/** A window with the finished card and the ways to pass it on that this device offers */
export function showCard(blob, { name, text }) {
  const file = new File([blob], `${name}.png`, { type: 'image/png' }), url = URL.createObjectURL(blob);
  const canShare = Boolean(navigator.canShare?.({ files: [file] })), canCopy = Boolean(navigator.clipboard?.write && window.ClipboardItem);
  const box = document.createElement('dialog');
  box.className = 'ask sc';
  box.setAttribute('aria-labelledby', 'sc-title');
  box.innerHTML = `
    <div class="sc-top"><h2 id="sc-title">Share your result</h2><button type="button" class="ask-no">Close</button></div>
    <img src="${url}" alt="Your result as a picture" width="${W}" height="${H}">
    <div class="sc-foot">
      ${canShare ? '<button type="button" data-way="share" class="is-main">Share</button>' : ''}
      ${canCopy ? `<button type="button" data-way="copy" class="${canShare ? '' : 'is-main'}">Copy image</button>` : ''}
      <a href="${url}" download="${name}.png" class="${canShare || canCopy ? '' : 'is-main'}">Save image</a>
    </div>
    <p class="sc-said" role="status"></p>`;
  const said = words => { box.querySelector('.sc-said').textContent = words; };
  box.onclick = async e => {
    const way = e.target.closest('[data-way]')?.dataset.way;
    try {
      if (way === 'share') await navigator.share({ files: [file], text });
      if (way === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        said('Copied. Paste it into a post or a chat.');
      }
    } catch (err) {
      if (err.name !== 'AbortError') said('That did not work here. Save the image instead.');
    }
  };
  const close = () => box.close();
  box.querySelector('.ask-no').onclick = close;
  box.onpointerdown = e => {
    const r = box.getBoundingClientRect();
    if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close();
  };
  box.onkeydown = e => e.stopPropagation();
  window.addEventListener('pitcorner:page', close);
  box.onclose = () => {
    window.removeEventListener('pitcorner:page', close);
    box.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // a download may still be reading it
  };
  document.body.append(box);
  box.showModal();
  box.querySelector('.is-main').focus({ focusVisible: false });
}
