import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { inspect, strip, readExif, orientationExif, formatOf, pngChunk } from '../app/lib/metadata.js';
import { encodePng, quantize } from '../app/lib/png.js';
import { sampleExif, sampleJpeg } from './fixtures.js';
import { targetSize, outputName, outputFormat } from '../app/lib/plan.js';

test('EXIF reveals camera, serial number and location', () => {
  const r = readExif(sampleExif());
  assert.equal(r.orientation, 6);
  assert.deepEqual(r.gps, { lat: 10.5, lon: -20.25 });
  assert.equal(r.tags.find((t) => t.name === 'Camera serial number')?.sensitive, true);
  assert.equal(r.tags.find((t) => t.name === 'Camera model')?.value, 'Example Cam');
});
test('hostile EXIF cannot crash or loop', () => {
  let seed = 3;
  const base = sampleExif();
  for (let i = 0; i < 4000; i++) {
    const b = base.slice(0, 8 + (seed % 392));
    for (let k = 0; k < 6; k++) {
      seed = (seed * 48271) % 2147483647;
      b[seed % b.length] = seed >> 8;
    }
    b[0] = b[1] = 0x49;
    assert.doesNotThrow(() => readExif(b));
  }
});
test('JPEG cleaning keeps scans byte for byte and drops everything private', () => {
  const src = sampleJpeg();
  assert.deepEqual(
    inspect(src).parts.map((p) => p.id),
    ['exif', 'xmp', 'icc', 'iptc', 'comment', 'tail'],
  );
  const out = strip(src);
  const s = Buffer.from(out).toString('latin1');
  for (const w of ['Example Cam', 'SN-0001', 'secret', 'Photoshop', 'Editor']) assert.ok(!s.includes(w), w);
  const info = inspect(out);
  assert.equal(info.orientation, 6);
  assert.equal(info.gps, null);
  assert.deepEqual(
    info.parts.map((p) => p.id),
    ['exif', 'icc'],
  );
  assert.ok(s.includes('Adobe') && s.includes('JFIF'));
  const scan = (/** @type {Uint8Array} */ b) => {
    const x = Buffer.from(b).toString('latin1');
    return x.slice(x.indexOf('\xff\xda'), x.lastIndexOf('\xff\xd9'));
  };
  assert.equal(scan(out), scan(src).slice(0, scan(out).length));
  assert.ok(s.endsWith('\x09\x09\xff\xd9'));
  assert.deepEqual(inspect(strip(src, { keepProfile: false, keepOrientation: false })).parts, []);
});
test('PNG text, time and EXIF chunks are removed', async () => {
  const png = await encodePng(new Uint8Array([255, 0, 0, 255]), 1, 1);
  const extra = Buffer.concat([
    pngChunk('tEXt', Buffer.from('Author\0Someone')),
    pngChunk('tIME', Buffer.alloc(7)),
    pngChunk('eXIf', sampleExif()),
  ]);
  const src = new Uint8Array(Buffer.concat([png.subarray(0, 33), extra, png.subarray(33), Buffer.from('after')]));
  assert.deepEqual(
    inspect(src).parts.map((p) => p.id),
    ['text', 'time', 'exif', 'tail'],
  );
  const out = strip(src);
  assert.ok(!Buffer.from(out).includes('Someone') && !Buffer.from(out).includes('after'));
  assert.equal(inspect(out).orientation, 6);
  assert.deepEqual(strip(src, { keepOrientation: false }), png);
});
test('WebP metadata is removed and the container stays valid', () => {
  const chunk = (/** @type {string} */ t, /** @type {Uint8Array} */ d) => {
    const h = Buffer.alloc(8);
    h.write(t, 'latin1');
    h.writeUInt32LE(d.length, 4);
    return Buffer.concat([h, d, Buffer.alloc(d.length & 1)]);
  };
  const body = Buffer.concat([
    chunk('VP8X', Buffer.from([0x0c | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
    chunk('VP8L', Buffer.from([0x2f, 1, 2])),
    chunk('EXIF', sampleExif()),
    chunk('XMP ', Buffer.from('<x/>')),
  ]);
  const h = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  h.writeUInt32LE(body.length + 4, 4);
  const src = new Uint8Array(Buffer.concat([h, body]));
  assert.deepEqual(
    inspect(src).parts.map((p) => p.id),
    ['exif', 'xmp'],
  );
  const clean = Buffer.from(strip(src, { keepOrientation: false }));
  assert.equal(clean.readUInt32LE(4), clean.length - 8);
  assert.equal(clean[20], 0x10);
  assert.deepEqual(inspect(new Uint8Array(clean)).parts, []);
  assert.equal(inspect(strip(src)).orientation, 6);
});
test('orientation block and format detection', () => {
  for (let o = 1; o <= 8; o++) assert.equal(readExif(orientationExif(o)).orientation, o);
  assert.equal(formatOf(new Uint8Array(Buffer.from('\0\0\0\x20ftypavif\0\0\0\0', 'latin1'))), 'avif');
  assert.equal(formatOf(new Uint8Array(4)), 'unknown');
  assert.throws(() => strip(new Uint8Array(20)), /converted/);
});

/** Minimal PNG reader for checking the encoder. @param {Uint8Array} png */
function decode(png) {
  const b = Buffer.from(png);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const depth = b[24];
  const type = b[25];
  let pal = Buffer.alloc(0);
  let trns = Buffer.alloc(0);
  /** @type {Buffer[]} */ const idat = [];
  for (let at = 8; at < b.length;) {
    const n = b.readUInt32BE(at);
    const t = b.toString('latin1', at + 4, at + 8);
    const d = b.subarray(at + 8, at + 8 + n);
    if (t === 'PLTE') pal = d;
    if (t === 'tRNS') trns = d;
    if (t === 'IDAT') idat.push(d);
    at += n + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = type === 3 ? 1 : type === 2 ? 3 : 4;
  const stride = type === 3 ? Math.ceil((w * depth) / 8) : w * bpp;
  const out = new Uint8Array(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const u = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      const p = a + u - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - u), Math.abs(p - c)];
      row[i] += [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f];
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (type === 3) {
        const k = (row[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
        out.set([pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2], trns[k] ?? 255], o);
      } else out.set([row[x * bpp], row[x * bpp + 1], row[x * bpp + 2], bpp === 4 ? row[x * 4 + 3] : 255], o);
    }
    prev = row;
  }
  return { w, h, type, depth, px: out };
}
test('PNG output is lossless and picks the smallest layout', async () => {
  let seed = 5;
  const rnd = () => (seed = (seed * 48271) % 2147483647) & 255;
  for (const [colors, type, depth] of [
    [2, 3, 1],
    [4, 3, 2],
    [13, 3, 4],
    [200, 3, 8],
    [0, 2, 8],
  ]) {
    const pal = Array.from({ length: colors }, () => [rnd(), rnd(), rnd(), 255]);
    const px = new Uint8Array(37 * 23 * 4);
    for (let i = 0; i < px.length; i += 4) px.set(colors ? pal[(i / 4) % colors] : [rnd(), rnd(), rnd(), 255], i);
    const r = decode(await encodePng(px, 37, 23));
    assert.deepEqual([r.w, r.h, r.type, r.depth], [37, 23, type, depth]);
    assert.deepEqual(r.px, px);
  }
  const alpha = Uint8Array.from({ length: 40 * 40 * 4 }, () => 1 + (rnd() % 255));
  assert.deepEqual(decode(await encodePng(alpha, 40, 40)).px, alpha);
  await assert.rejects(encodePng(new Uint8Array(3), 1, 1), RangeError);
});
test('palette mode is smaller and stays close to the original', async () => {
  const w = 200;
  let seed = 11;
  const grain = () => ((seed = (seed * 48271) % 2147483647) % 9) - 4;
  const px = new Uint8Array(w * w * 4);
  for (let i = 0; i < w * w; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    px.set([20 + x + grain(), 20 + y + grain(), 20 + ((x + y) >> 1) + grain(), 255], i * 4);
  }
  const full = await encodePng(px, w, w);
  const small = await encodePng(px, w, w, { colors: 64 });
  const r = decode(small);
  assert.equal(r.type, 3);
  assert.ok(small.length < full.length);
  let e = 0;
  for (let i = 0; i < px.length; i++) e += Math.abs(px[i] - r.px[i]);
  assert.ok(e / px.length < 9, String(e / px.length));
  assert.ok(quantize(px, 16).length <= 16);
});
test('sizes and names', () => {
  const r = { mode: /** @type {const} */ ('fit'), width: 100, height: 100, percent: 50, enlarge: false };
  assert.deepEqual(targetSize(400, 200, r), { width: 100, height: 50 });
  assert.deepEqual(targetSize(40, 20, r), { width: 40, height: 20 });
  assert.deepEqual(targetSize(400, 200, { ...r, mode: 'percent' }), { width: 200, height: 100 });
  assert.deepEqual(targetSize(400, 200, { ...r, mode: 'exact', height: 0 }), { width: 100, height: 50 });
  assert.throws(() => targetSize(9000, 9000, { ...r, mode: 'percent', percent: 200 }), RangeError);
  const used = new Set();
  assert.equal(outputName('x.png', 'webp', used), 'x.webp');
  assert.equal(outputName('X.jpg', 'webp', used), 'X-2.webp');
  assert.doesNotMatch(outputName('../../etc/x.png', 'png', used), /[/\\]|^\./);
  assert.equal(outputFormat('gif', 'keep'), 'png');
});
