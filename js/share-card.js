// =============================================
// PITCORNER — The result of Guess the driver as a picture
// Shows how it went, never who it was: no names and no numbers from the guesses.
// =============================================

const W = 1080, H = 1350, EDGE = 72; // 4:5, the tallest shape every feed shows uncropped
const C = { page: '#1b1c20', panel: '#23262b', raised: '#2d3137', line: '#3a3f47', text: '#f5f5f3', soft: '#b3b8c0', red: '#e10600', yes: '#23934f', near: '#c0921a', no: '#444a53' };
const HELMET = 'M8 27c0-9.400 7-16 16.500-16C34 11 40 17.500 40 26v5a4 4 0 0 1-4 4H14a6 6 0 0 1-6-6z';
const VISOR = 'M27 19.500h14.500a1.500 1.500 0 0 1 1.500 1.500v5a1.500 1.500 0 0 1-1.500 1.500H29.500a5 5 0 0 1-5-5.500a2.500 2.500 0 0 1 2.500-2.500z';

/**
 * @param o { labels, rows: [['yes' | 'near' | 'no', ...], ...], total: guesses allowed, won, streak, hint, date }
 * @returns a PNG as a Blob
 */
export async function drawCard({ labels, rows, total, won, streak, hint, date }) {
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
  const box = (x, y, w, h, r, color) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
  };

  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);

  // Site name and date
  box(EDGE, 64, 76, 76, 12, C.red);
  text('PIT', EDGE + 38, 114, { size: 32, weight: 800, align: 'center', wide: true });
  const pit = text('Pit', EDGE + 96, 117, { size: 44, weight: 800 });
  text('Corner', EDGE + 96 + pit, 117, { size: 44, weight: 800, color: '#ff2a22' });
  text(date, W - EDGE, 115, { size: 32, color: C.soft, align: 'right' });

  text('Guess the driver', EDGE, 262, { size: 96, weight: 800, wide: true, fit: W - 2 * EDGE });

  // The result, like a place in the standings, next to a driver nobody can recognise
  const top = 312, tall = 230;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(EDGE, top, W - 2 * EDGE, tall, 18);
  ctx.clip();
  ctx.fillStyle = C.panel;
  ctx.fillRect(EDGE, top, W - 2 * EDGE, tall);
  ctx.fillStyle = won ? C.yes : C.red;
  ctx.fillRect(EDGE, top, 230, tall);
  ctx.translate(W - EDGE - 270, top - 20);
  ctx.scale(5.8, 5.8);
  ctx.fillStyle = C.line;
  ctx.fill(new Path2D(HELMET));
  ctx.fillStyle = '#7b838f';
  ctx.strokeStyle = C.panel;
  ctx.lineWidth = 2.4;
  ctx.stroke(new Path2D(VISOR));
  ctx.fill(new Path2D(VISOR));
  ctx.restore();
  text(won ? String(rows.length) : 'X', EDGE + 115, top + 142, { size: 140, weight: 800, align: 'center', wide: true });
  text(`of ${total}`, EDGE + 115, top + 194, { size: 36, weight: 700, align: 'center' });
  const lines = [won ? `Solved in ${rows.length} ${rows.length === 1 ? 'guess' : 'guesses'}` : 'Not solved today'];
  if (streak > 1) lines.push(`${streak} days in a row`);
  if (hint) lines.push('With a hint');
  const start = top + tall / 2 - (lines.length - 1) * 25 + 15;
  lines.forEach((l, i) => text(l, EDGE + 266, start + i * 50, i ? { size: 34, color: C.soft } : { size: 44, weight: 750 }));

  // One row per guess, and empty ones for the guesses that weren't needed
  const gap = 10, first = 56, wide = (W - 2 * EDGE - first - gap * (labels.length - 1)) / labels.length, y0 = 634, high = 58;
  labels.forEach((l, i) => text(l, EDGE + first + i * (wide + gap) + wide / 2, y0 - 20, { size: 25, color: C.soft, align: 'center' }));
  for (let r = 0; r < total; r++) {
    const y = y0 + r * (high + gap), row = rows[r];
    text(String(r + 1), EDGE + 8, y + 40, { size: 30, weight: 700, color: row ? C.text : C.no });
    labels.forEach((_, i) => {
      const x = EDGE + first + i * (wide + gap);
      if (row) return box(x, y, wide, high, 9, C[row[i]]);
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1, wide - 2, high - 2, 9);
      ctx.strokeStyle = C.raised;
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }

  text('Can you do better?', EDGE, H - 68, { size: 38, weight: 700 });
  text('pitcorner.com', W - EDGE, H - 68, { size: 38, weight: 700, align: 'right' });
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('no picture'))), 'image/png'));
}

/** A window with the finished card and the ways to pass it on that this device offers */
export function showCard(blob, { name, text }) {
  const file = new File([blob], `${name}.png`, { type: 'image/png' }), url = URL.createObjectURL(blob);
  const canShare = Boolean(navigator.canShare?.({ files: [file] })), canCopy = Boolean(navigator.clipboard?.write && window.ClipboardItem);
  const box = document.createElement('dialog');
  box.className = 'ask sc';
  box.setAttribute('aria-labelledby', 'sc-title');
  box.innerHTML = `
    <div class="sc-top"><h2 id="sc-title">Share your result</h2><button type="button" class="ask-no">Close</button></div>
    <img src="${url}" alt="Your result as a picture, without the driver's name" width="${W}" height="${H}">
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
  window.addEventListener('hashchange', close);
  box.onclose = () => {
    window.removeEventListener('hashchange', close);
    box.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // a download may still be reading it
  };
  document.body.append(box);
  box.showModal();
  box.querySelector('.is-main').focus({ focusVisible: false });
}
