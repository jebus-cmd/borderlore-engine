// Text over the picture: white Overpass with no outline, words not yet spoken barely visible. Words and times come
// from the story and from the voice.
import { THREE, clamp } from './base.js';

// centre of the subtitles and their maximum width: anything wider ends up under the buttons of the phone
export const CAPTION_Y = 1392;
export const MAX_WIDTH = 716;

// "I came|900{2} miles!" -> screens split by |, and {n} when a written word stands for n spoken words (900 = "nine
// hundred")
export function parseScreens(text) {
  let spoken = 0;
  const screens = text.split('|').map(part =>
    part
      .trim()
      .split(/\s+/)
      .map(word => {
        const m = /\{(\d+)\}/.exec(word);
        const entry = [word.replace(/\{\d+\}/, ''), spoken];
        spoken += m ? +m[1] : 1;
        return entry;
      }),
  );
  screens.spokenWords = spoken;
  return screens;
}

export class Captions {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.canvas = new OffscreenCanvas(w, h);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.premultiplyAlpha = true;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.warnings = [];
  }

  // question: { rows: ['Who has the', 'longest coast?'], end: 2.7 }
  // nudge: { b1: 50, 'b1|2': 80 } (points downwards, for the whole line or only for its second screen)
  // under and free: [{ start, end, text, size, y, x, shadow }]
  // shadow: { b1: 1.8 } darker halo where the background is bright
  load(options) {
    this.options = options;
    this.screens = [];
    for (const [line, text] of Object.entries(options.lines)) {
      const timing = options.timing[line];
      if (!timing) {
        this.warnings.push(`lines: "${line}" is not in timing.json`);
        continue;
      }
      const words = timing.words;
      const screens = parseScreens(text).map(r =>
        r.map(([w, k]) => [w, Math.max(timing.start, words[Math.min(k, words.length - 1)][1])]),
      );
      const count = parseScreens(text).spokenWords;
      if (count !== words.length)
        this.warnings.push(
          `lines.${line}: ${count} words written, ${words.length} spoken (${words.map(w => w[0]).join(' ')}). For numbers use {n}`,
        );
      screens.forEach((r, j) =>
        this.screens.push({
          start: r[0][1] - 0.03,
          end: j + 1 < screens.length ? screens[j + 1][0][1] - 0.03 : (options.ends?.[line] ?? timing.end + 0.22),
          words: r,
          line,
          screen: j + 1,
        }),
      );
    }
    for (const line of Object.keys(options.timing))
      if (options.timing[line].words && !options.lines[line] && !(options.question && !options.voices?.[line]))
        this.warnings.push(`line "${line}" has no caption`);
    this.screens.sort((a, b) => a.start - b.start);
    for (let j = 0; j + 1 < this.screens.length; j++)
      this.screens[j].end = Math.min(this.screens[j].end, this.screens[j + 1].start);
    for (const screen of this.screens)
      for (const cut of options.cuts || []) if (screen.start < cut - 0.05 && cut < screen.end) screen.end = cut;
    for (const screen of this.screens)
      if (screen.end - screen.start < 0.22)
        this.warnings.push(
          `"${screen.words.map(timing => timing[0]).join(' ')}" (${screen.line}) stays only ${(screen.end - screen.start).toFixed(2)} seconds`,
        );
  }

  measure(words, size, font, tracking) {
    const ctx = this.ctx;
    ctx.font = `${size}px ${font}`;
    ctx.letterSpacing = (size * tracking).toFixed(2) + 'px';
    return words.reduce((sum, word) => sum + ctx.measureText(word).width, 0) + size * 0.255 * (words.length - 1);
  }

  drawRow(words, size, cx, cy, shown, scale = 1, alpha = 1, font = 'OverpassBlack', tracking = -0.018, shadow = 1) {
    const ctx = this.ctx;
    const width = this.measure(words, size, font, tracking);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'alphabetic';
    const y = size * 0.335;
    let u = -width / 2;
    const offsets = words.map(word => {
      const a = u;
      u += ctx.measureText(word).width + size * 0.255;
      return a;
    });
    const each = fn =>
      words.forEach((word, i) => {
        if (i < shown) fn(word, offsets[i], y);
      });
    ctx.fillStyle = 'rgba(6,9,16,1)';
    ctx.shadowColor = 'rgba(6,9,16,.95)';
    ctx.shadowBlur = (size * 0.3 * scale * shadow * this.w) / 1080;
    ctx.shadowOffsetY = size * 0.035;
    each((word, a, b) => ctx.fillText(word, a, b));
    if (shadow > 1) each((word, a, b) => ctx.fillText(word, a, b));
    ctx.shadowColor = 'rgba(6,9,16,.55)';
    ctx.shadowBlur = size * 0.08;
    each((word, a, b) => ctx.fillText(word, a, b));
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = 'rgb(252,250,244)';
    each((word, a, b) => ctx.fillText(word, a, b));
    ctx.globalAlpha = alpha * 0.36;
    words.forEach((word, i) => {
      if (i >= shown) ctx.fillText(word, offsets[i], y);
    });
    ctx.restore();
  }

  // what is written at instant t: list of lines ready to be drawn or checked
  rows(t) {
    const rows = [];
    const enter = d => {
      const q = clamp(d / 0.13);
      return 1 - (1 - q) ** 3;
    };
    const options = this.options;
    const question = options.question;
    if (question && t >= (question.start ?? 0) - 0.02 && t < question.end) {
      const alpha = clamp((question.end - t) / 0.08);
      const lines = question.rows.map(r => (typeof r === 'string' ? { text: r } : r));
      const sizes = lines.map(
        r =>
          r.size ??
          Math.min(
            question.size ?? 96,
            (96 * (question.width ?? 960)) / this.measure(r.text.split(' '), 96, 'OverpassBlack', -0.018),
          ),
      );
      let y = question.y ?? (lines.length > 2 ? 170 : 208);
      lines.forEach((r, i) => {
        if (i) y += (sizes[i - 1] + sizes[i]) * 0.56;
        rows.push({
          words: r.text.split(' '),
          size: sizes[i],
          x: 540,
          y: r.y ?? y,
          shown: 99,
          alpha,
          what: 'question',
        });
      });
    }
    for (const q of [...(options.under ?? []), ...(options.free ?? [])])
      if (q.start <= t && t < q.end) {
        const k = enter(t - q.start) * clamp((q.end - t) / 0.1);
        const words = q.text.split(' ');
        const size = Math.min(
          q.size ?? 50,
          ((q.size ?? 50) * (q.width ?? 960)) / this.measure(words, q.size ?? 50, 'OverpassBlack', -0.018),
        );
        const big = size > 40;
        rows.push({
          words,
          size,
          x: q.x ?? 540,
          y: q.y,
          shown: 99,
          alpha: k * (big ? 1 : 0.92),
          font: big ? 'OverpassBlack' : 'OverpassBold',
          tracking: big ? -0.018 : 0,
          shadow: q.shadow ?? 1,
          what: 'row "' + q.text + '"',
        });
      }
    for (const screen of this.screens)
      if (screen.start <= t && t < screen.end) {
        const words = screen.words.map(q => q[0]);
        const size = Math.min(106, (106 * MAX_WIDTH) / this.measure(words, 106, 'OverpassBlack', -0.018));
        let shown = 1;
        screen.words.forEach((q, j) => {
          if (t >= q[1] - 0.03) shown = Math.max(shown, j + 1);
        });
        rows.push({
          words,
          size,
          x: 540,
          y: CAPTION_Y + (options.nudge?.[screen.line + '|' + screen.screen] ?? options.nudge?.[screen.line] ?? 0),
          shown,
          scale: 0.94 + 0.06 * enter(t - screen.start),
          shadow: options.shadow?.[screen.line + '|' + screen.screen] ?? options.shadow?.[screen.line] ?? 1,
          line: screen.line,
          screen: screen.screen,
          what: `caption ${screen.line} "${words.join(' ')}"`,
        });
        break;
      }
    return rows;
  }

  rects(t) {
    return this.rows(t).map(row => {
      const w = this.measure(row.words, row.size, row.font ?? 'OverpassBlack', row.tracking ?? -0.018);
      const h = row.size * 0.4;
      return {
        x0: row.x - w / 2,
        x1: row.x + w / 2,
        y0: row.y - h,
        y1: row.y + h,
        what: row.what,
        line: row.line,
        screen: row.screen,
      };
    });
  }

  draw(t) {
    const ctx = this.ctx;
    const scale = this.w / 1080;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const rows = this.rows(t);
    for (const row of rows)
      this.drawRow(
        row.words,
        row.size,
        row.x,
        row.y,
        row.shown,
        row.scale ?? 1,
        row.alpha ?? 1,
        row.font ?? 'OverpassBlack',
        row.tracking ?? -0.018,
        row.shadow ?? 1,
      );
    if (!rows.length) return null;
    this.texture.needsUpdate = true;
    return this.texture;
  }
}
