// PNG encoder with a palette mode. Browsers only write 32 bit PNG files, which are often several times larger.
import { pngChunk } from './metadata.js';

/** Weighted color entries grouped at 5 bits per channel, 3 bits of alpha. @param {Uint8ClampedArray|Uint8Array} px */
function histogram(px) {
  const slot = new Int32Array(1 << 18).fill(-1);
  /** @type {number[][]} */
  const list = [];
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    const k = a === 0 ? 0 : ((px[i] >> 3) << 13) | ((px[i + 1] >> 3) << 8) | ((px[i + 2] >> 3) << 3) | (a >> 5);
    let s = slot[k];
    if (s < 0) {
      s = slot[k] = list.length;
      list.push([0, 0, 0, 0, 0]);
    }
    const e = list[s];
    if (a) {
      e[0] += px[i];
      e[1] += px[i + 1];
      e[2] += px[i + 2];
    }
    e[3] += a;
    e[4]++;
  }
  return list.map((e) => ({ c: [e[0] / e[4], e[1] / e[4], e[2] / e[4], e[3] / e[4]], n: e[4] }));
}
/** @typedef {{c:number[], n:number}} Entry */
/** @param {Entry[]} list */
function box(list) {
  const mean = [0, 0, 0, 0];
  let n = 0;
  for (const e of list) {
    n += e.n;
    for (let k = 0; k < 4; k++) mean[k] += e.c[k] * e.n;
  }
  for (let k = 0; k < 4; k++) mean[k] /= n;
  const spread = [0, 0, 0, 0];
  for (const e of list) for (let k = 0; k < 4; k++) spread[k] += (e.c[k] - mean[k]) ** 2 * e.n;
  const axis = spread.indexOf(Math.max(...spread));
  return { list, mean, axis, error: spread[0] + spread[1] + spread[2] + spread[3] };
}
/** Choose a palette by splitting the box with the largest error, then refine with k-means. @param {Uint8ClampedArray|Uint8Array} px @param {number} colors @returns {number[][]} */
export function quantize(px, colors) {
  const all = histogram(px);
  let boxes = [box(all)];
  while (boxes.length < colors) {
    let w = -1;
    for (let i = 0; i < boxes.length; i++)
      if (boxes[i].list.length > 1 && (w < 0 || boxes[i].error > boxes[w].error)) w = i;
    if (w < 0 || boxes[w].error <= 0) break;
    const { list, mean, axis } = boxes[w];
    let a = list.filter((e) => e.c[axis] <= mean[axis]);
    let b = list.filter((e) => e.c[axis] > mean[axis]);
    if (!a.length || !b.length) {
      a = list.slice(0, 1);
      b = list.slice(1);
    }
    boxes.splice(w, 1, box(a), box(b));
  }
  let palette = boxes.map((b) => b.mean);
  if (all.length <= 30000)
    for (let round = 0; round < 3; round++) {
      const sum = palette.map(() => [0, 0, 0, 0, 0]);
      for (const e of all) {
        const s = sum[nearest(palette, e.c[0], e.c[1], e.c[2], e.c[3])];
        for (let k = 0; k < 4; k++) s[k] += e.c[k] * e.n;
        s[4] += e.n;
      }
      palette = palette.map((p, i) => (sum[i][4] ? sum[i].slice(0, 4).map((x) => x / sum[i][4]) : p));
    }
  return palette.map((p) => p.map(Math.round));
}
/** @param {number[][]} palette @param {number} r @param {number} g @param {number} b @param {number} a */
function nearest(palette, r, g, b, a) {
  let best = 0;
  let d = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const e = 2 * (p[0] - r) ** 2 + 4 * (p[1] - g) ** 2 + 3 * (p[2] - b) ** 2 + 6 * (p[3] - a) ** 2;
    if (e < d) {
      d = e;
      best = i;
    }
  }
  return best;
}
/** Map pixels to the palette with Floyd-Steinberg error diffusion. @param {Uint8ClampedArray|Uint8Array} px @param {number} width @param {number[][]} palette */
export function remap(px, width, palette) {
  const height = px.length / 4 / width;
  const out = new Uint8Array(width * height);
  const cache = new Int16Array(1 << 20).fill(-1);
  let cur = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  const clamp = (/** @type {number} */ v) => (v < 0 ? 0 : v > 255 ? 255 : v);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const e = (x + 1) * 3;
      const a = px[i + 3];
      const r = a ? clamp(px[i] + cur[e]) : 0;
      const g = a ? clamp(px[i + 1] + cur[e + 1]) : 0;
      const b = a ? clamp(px[i + 2] + cur[e + 2]) : 0;
      const k = ((r >> 3) << 15) | ((g >> 2) << 9) | ((b >> 3) << 4) | (a >> 4);
      let c = cache[k];
      if (c < 0) c = cache[k] = nearest(palette, r, g, b, a);
      out[y * width + x] = c;
      if (a < 250) continue;
      const p = palette[c];
      for (let q = 0; q < 3; q++) {
        const err = ((q === 0 ? r : q === 1 ? g : b) - p[q]) * 0.85;
        cur[e + 3 + q] += (err * 7) / 16;
        next[e - 3 + q] += (err * 3) / 16;
        next[e + q] += (err * 5) / 16;
        next[e + 3 + q] += err / 16;
      }
    }
    [cur, next] = [next, cur];
    next.fill(0);
  }
  return out;
}
/** @param {Uint8Array} raw */
async function zlib(raw) {
  return new Uint8Array(
    await new Response(
      new Blob([/** @type {any} */ (raw)]).stream().pipeThrough(new CompressionStream('deflate')),
    ).arrayBuffer(),
  );
}
/** Filter each row with whichever PNG filter gives the smallest residual. @param {Uint8Array} data @param {number} stride @param {number} bpp */
function filterRows(data, stride, bpp) {
  const rows = data.length / stride;
  const out = new Uint8Array(data.length + rows);
  const zero = new Uint8Array(stride);
  const tryRow = Array.from({ length: 5 }, () => new Uint8Array(stride));
  for (let y = 0; y < rows; y++) {
    const row = data.subarray(y * stride, (y + 1) * stride);
    const up = y ? data.subarray((y - 1) * stride, y * stride) : zero;
    const score = [0, 0, 0, 0, 0];
    for (let i = 0; i < stride; i++) {
      const v = row[i];
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = up[i];
      const c = i >= bpp ? up[i - bpp] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const f = [v, v - a, v - b, v - ((a + b) >> 1), v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)];
      for (let k = 0; k < 5; k++) {
        const r = f[k] & 255;
        tryRow[k][i] = r;
        score[k] += r < 128 ? r : 256 - r;
      }
    }
    const best = score.indexOf(Math.min(...score));
    out[y * (stride + 1)] = best;
    out.set(tryRow[best], y * (stride + 1) + 1);
  }
  return out;
}
/**
 * Encode RGBA pixels. Images with 256 colors or fewer become indexed without any loss.
 * @param {Uint8ClampedArray|Uint8Array} px @param {number} width @param {number} height @param {{colors?:number}} [options] colors: 0 keeps every color
 */
export async function encodePng(px, width, height, { colors = 0 } = {}) {
  if (px.length !== width * height * 4 || !px.length) throw new RangeError('Pixel data does not match the size');
  /** @type {Map<number, number>|null} */ let exact = new Map();
  let opaque = true;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] !== 255) opaque = false;
    if (exact) {
      const k = px[i + 3] === 0 ? 0 : ((px[i] << 24) | (px[i + 1] << 16) | (px[i + 2] << 8) | px[i + 3]) >>> 0;
      if (!exact.has(k)) {
        if (exact.size === 256) exact = null;
        else exact.set(k, exact.size);
      }
    }
  }
  /** @type {number[][]|null} */ let palette = null;
  /** @type {Uint8Array|null} */
  let index = null;
  if (exact && (!colors || exact.size <= colors)) {
    palette = [...exact.keys()].map((k) => [k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255]);
    index = new Uint8Array(width * height);
    for (let i = 0; i < index.length; i++) {
      const p = i * 4;
      index[i] =
        exact.get(px[p + 3] === 0 ? 0 : ((px[p] << 24) | (px[p + 1] << 16) | (px[p + 2] << 8) | px[p + 3]) >>> 0) ??
        0;
    }
  } else if (colors) {
    palette = quantize(px, Math.min(256, colors));
    index = remap(px, width, palette);
  }
  const head = new Uint8Array(13);
  const v = new DataView(head.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])];
  if (palette && index) {
    // Transparent entries go first so the tRNS table can stay short.
    const order = palette
      .map((_, i) => i)
      .sort((a, b) => /** @type {number[][]} */ (palette)[a][3] - /** @type {number[][]} */ (palette)[b][3]);
    const rank = new Uint8Array(palette.length);
    order.forEach((o, i) => {
      rank[o] = i;
    });
    const depth = palette.length <= 2 ? 1 : palette.length <= 4 ? 2 : palette.length <= 16 ? 4 : 8;
    const stride = Math.ceil((width * depth) / 8);
    const raw = new Uint8Array((stride + 1) * height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        raw[y * (stride + 1) + 1 + ((x * depth) >> 3)] |=
          rank[index[y * width + x]] << (8 - depth - ((x * depth) & 7));
    head[8] = depth;
    head[9] = 3;
    const pal = order.map((o) => /** @type {number[][]} */ (palette)[o]);
    parts.push(pngChunk('IHDR', head), pngChunk('PLTE', Uint8Array.from(pal.flatMap((p) => p.slice(0, 3)))));
    const alpha = pal.filter((p) => p[3] < 255);
    if (alpha.length) parts.push(pngChunk('tRNS', Uint8Array.from(alpha.map((p) => p[3]))));
    parts.push(pngChunk('IDAT', await zlib(raw)));
  } else {
    const bpp = opaque ? 3 : 4;
    let data = /** @type {Uint8Array} */ (/** @type {unknown} */ (px));
    if (opaque) {
      data = new Uint8Array(width * height * 3);
      for (let i = 0, o = 0; i < px.length; i += 4) {
        data[o++] = px[i];
        data[o++] = px[i + 1];
        data[o++] = px[i + 2];
      }
    }
    head[8] = 8;
    head[9] = opaque ? 2 : 6;
    parts.push(pngChunk('IHDR', head), pngChunk('IDAT', await zlib(filterRows(data, width * bpp, bpp))));
  }
  parts.push(pngChunk('IEND', new Uint8Array()));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
