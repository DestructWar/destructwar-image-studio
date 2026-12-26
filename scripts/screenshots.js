// Draws its own pictures, so no personal image is ever captured.
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launch, sleep } from './lib/cdp.js';
import { serve } from './serve.js';
import { sampleExif } from '../test/fixtures.js';

const out = path.resolve(import.meta.dirname, '../docs/screenshots');
await mkdir(out, { recursive: true });
const dir = await mkdtemp(path.join(tmpdir(), 'dw-shot-'));
const [browser, site] = await Promise.all([launch(), serve()]);
try {
  const page = await browser.newPage({ width: 1440, height: 880, scale: 1.5 });
  const shot = async (name) => {
    await page.evaluate('document.fonts.ready.then(() => true)');
    await sleep(400);
    await writeFile(path.join(out, `${name}.png`), await page.screenshot());
  };
  await page.goto(site.url);
  await page.waitFor("document.querySelector('#format [aria-pressed=true]')");
  const art = await page.evaluate(async () => {
    let seed = 9;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const scenes = [
      ['ridge.jpg', ['#1b2333', '#d98a4b', '#f2c879'], '#0c0f16'],
      ['dunes.png', ['#2a1c14', '#c46f35', '#f5dfa8'], '#1a0f0a'],
      ['lagoon.jpg', ['#08222b', '#2d8f97', '#d8f0d2'], '#04141a'],
      ['dusk.jpg', ['#160f26', '#7a3f79', '#f0a07a'], '#0b0714'],
    ];
    const files = [];
    for (const [name, sky, land] of scenes) {
      const w = 1800;
      const h = 1200;
      const c = new OffscreenCanvas(w, h);
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, 0, h * 0.75);
      sky.forEach((s, i) => g.addColorStop(i / 2, s));
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      const sx = w * (0.3 + rnd() * 0.4);
      const sun = x.createRadialGradient(sx, h * 0.52, 10, sx, h * 0.52, 420);
      sun.addColorStop(0, 'rgb(255 250 225 / 95%)');
      sun.addColorStop(0.16, 'rgb(255 240 200 / 75%)');
      sun.addColorStop(1, 'rgb(255 220 160 / 0%)');
      x.fillStyle = sun;
      x.fillRect(0, 0, w, h);
      for (let l = 0; l < 6; l++) {
        const p = Array.from({ length: 5 }, () => [rnd() * 6, 0.0015 + rnd() * 0.004 * (l + 1), rnd() * 60]);
        x.beginPath();
        x.moveTo(0, h);
        for (let i = 0; i <= w; i += 4)
          x.lineTo(i, h * (0.55 + l * 0.075) + p.reduce((s, [a, f, m]) => s + Math.sin(i * f + a) * m, 0));
        x.lineTo(w, h);
        x.globalAlpha = 0.42 + l * 0.1;
        x.fillStyle = land;
        x.fill();
      }
      x.globalAlpha = 1;
      const d = x.getImageData(0, 0, w, h);
      for (let i = 0; i < d.data.length; i += 4) {
        const n = (rnd() - 0.5) * 9;
        d.data[i] += n;
        d.data[i + 1] += n;
        d.data[i + 2] += n;
      }
      x.putImageData(d, 0, 0);
      const b = new Uint8Array(
        await (
          await c.convertToBlob({ type: name.endsWith('png') ? 'image/png' : 'image/jpeg', quality: 0.96 })
        ).arrayBuffer(),
      );
      let s = '';
      for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
      files.push([name, btoa(s)]);
    }
    return files;
  });
  const exif = sampleExif();
  exif[8 + 2 + 12 + 8] = 1;
  const block = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif]);
  const paths = [];
  for (const [name, data] of art) {
    let b = Buffer.from(data, 'base64');
    if (name === 'ridge.jpg')
      b = Buffer.concat([
        b.subarray(0, 2),
        Buffer.from([0xff, 0xe1, (block.length + 2) >> 8, (block.length + 2) & 255]),
        block,
        b.subarray(2),
      ]);
    paths.push(path.join(dir, name));
    await writeFile(paths.at(-1), b);
  }
  await page.setFiles('#files', paths);
  await page.waitFor("document.querySelectorAll('.item').length === 4");
  await page.click('#format [data-value="avif"]');
  await page.waitFor(
    "document.querySelector('#now-size').textContent.startsWith('AVIF') && !document.querySelector('#save-all').disabled && !document.querySelector('.item.busy')",
    60000,
  );
  await page.hover(5, 5);
  await shot('convert');
  await page.click('#tabs [data-value="meta"]');
  await page.hover(5, 5);
  await shot('metadata');
} finally {
  await browser.close();
  await site.close();
  await rm(dir, { recursive: true, force: true });
}
