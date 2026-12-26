import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launch, findBrowser } from '../scripts/lib/cdp.js';
import { serve } from '../scripts/serve.js';

const skip = findBrowser() ? false : 'no Chromium based browser';
/** @type {any} */ let browser;
/** @type {any} */ let site;
/** @type {any} */ let page;
let dir = '';
/** A real camera style JPEG: browser encoded pixels plus an EXIF block with orientation 6 and a location. */
async function fixtures() {
  const [jpg, png] = await page.evaluate(async () => {
    const c = new OffscreenCanvas(320, 200);
    const x = /** @type {any} */ (c.getContext('2d'));
    const g = x.createLinearGradient(0, 0, 320, 200);
    g.addColorStop(0, '#eab308');
    g.addColorStop(1, '#223344');
    x.fillStyle = g;
    x.fillRect(0, 0, 320, 200);
    const out = [];
    for (const type of ['image/jpeg', 'image/png']) {
      const b = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
      let s = '';
      for (const v of b) s += String.fromCharCode(v);
      out.push(btoa(s));
      x.clearRect(0, 0, 160, 200);
    }
    return out;
  });
  const { sampleExif } = await import('./fixtures.js');
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), sampleExif()]);
  const j = Buffer.from(jpg, 'base64');
  await writeFile(
    path.join(dir, 'photo.jpg'),
    Buffer.concat([
      j.subarray(0, 2),
      Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255]),
      exif,
      j.subarray(2),
    ]),
  );
  await writeFile(path.join(dir, 'clear.png'), Buffer.from(png, 'base64'));
  await writeFile(path.join(dir, 'fake.png'), 'not an image');
}
const ready = () =>
  page.waitFor("!document.querySelector('#save-all').disabled && !document.querySelector('.item.busy')", 30000);
const last = () =>
  page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const b = w.saved.at(-1);
    const u = new Uint8Array(await b.arrayBuffer());
    let s = '';
    for (const v of u) s += String.fromCharCode(v);
    return btoa(s);
  });
before(async () => {
  if (skip) return;
  dir = await mkdtemp(path.join(tmpdir(), 'dw-img-'));
  [browser, site] = await Promise.all([launch(), serve()]);
  page = await browser.newPage();
  await page.goto(site.url);
  await page.waitFor("document.querySelector('#format [aria-pressed=true]')");
  await fixtures();
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.saved = [];
    const made = new Map();
    const create = URL.createObjectURL;
    URL.createObjectURL = (b) => {
      const u = create.call(URL, b);
      made.set(u, b);
      return u;
    };
    const real = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) {
        real.call(this);
        return;
      }
      w.name = this.download;
      w.saved.push(made.get(this.href));
    };
  });
  await page.setFiles(
    '#files',
    ['photo.jpg', 'clear.png', 'fake.png'].map((f) => path.join(dir, f)),
  );
  await page.waitFor("document.querySelectorAll('.item').length === 2");
  await ready();
});
after(async () => {
  await browser?.close();
  await site?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});
const count = () => page.evaluate(() => /** @type {any} */ (window).saved.length);
const save = async (/** @type {string} */ sel) => {
  const n = await count();
  await page.click(sel);
  await page.waitFor(`window.saved.length > ${n}`);
  return Buffer.from(await last(), 'base64');
};

test('skips files that are not images and applies the rotation', { skip }, async () => {
  assert.equal(await page.evaluate(() => document.querySelectorAll('.item').length), 2);
  assert.match(await page.evaluate(() => document.querySelector('#now-size').textContent), /WebP, 200 x 320/);
});
for (const [format, check] of /** @type {[string, (b: Buffer) => boolean][]} */ ([
  ['webp', (b) => b.toString('latin1', 8, 12) === 'WEBP'],
  ['jpeg', (b) => b[0] === 0xff && b[1] === 0xd8],
  ['png', (b) => b.toString('latin1', 1, 4) === 'PNG'],
  ['avif', (b) => b.toString('latin1', 4, 12) === 'ftypavif'],
]))
  test(`writes real ${format.toUpperCase()} without metadata`, { skip }, async () => {
    await page.click(`#format [data-value="${format}"]`);
    await page.waitFor(
      `document.querySelector('#now-size').textContent.toLowerCase().startsWith('${format}')`,
      30000,
    );
    await ready();
    const b = await save('#save-one');
    assert.ok(check(b), b.toString('latin1', 0, 16));
    assert.ok(!b.includes('Example Cam') && !b.includes('SN-0001'));
    const size = await page.evaluate(async () => {
      const m = await createImageBitmap(/** @type {any} */ (window).saved.at(-1));
      return [m.width, m.height];
    });
    assert.deepEqual(size, [200, 320]);
  });
test('resizes in batch and packs a ZIP', { skip }, async () => {
  await page.click('#format [data-value="webp"]');
  await page.fill('#resize', 'fit');
  await page.fill('#width', '100');
  await page.fill('#height', '100');
  await page.waitFor("document.querySelector('#now-size').textContent.includes('63 x 100')", 15000);
  await ready();
  const b = await save('#save-all');
  assert.equal(b.readUInt32LE(0), 0x04034b50);
  assert.ok(b.includes('photo.webp') && b.includes('clear.webp'));
});
test('metadata panel warns about the location and saves a clean copy', { skip }, async () => {
  await page.click('#tabs [data-value="meta"]');
  assert.match(await page.evaluate(() => document.querySelector('#gps').textContent), /10\.5000, -20\.2500/);
  const b = await save('#strip');
  assert.ok(!b.includes('Example Cam'));
  assert.equal(
    await page.evaluate(
      async () =>
        (await createImageBitmap(/** @type {any} */ (window).saved.at(-1), { imageOrientation: 'from-image' })).width,
    ),
    200,
  );
});
test('no errors and no request leaves the page origin', { skip }, () => {
  assert.deepEqual(page.errors, []);
  assert.deepEqual(
    page.requests.filter((/** @type {string} */ u) => !u.startsWith(site.url) && !/^(data|blob):/.test(u)),
    [],
  );
});
