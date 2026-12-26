import { encodePng } from './lib/png.js';
import { FORMATS, MAX_PIXELS, targetSize, outputFormat } from './lib/plan.js';

let avif = null;
const loadAvif = async () => {
  avif ??= import('./vendor/avif/avif_enc.js').then((m) => m.default({ noInitialRun: true }));
  return avif;
};
/** Halving steps before the final pass avoid the shimmer of one large reduction. */
function draw(source, width, height, fill) {
  let from = source;
  let w = source.width;
  let h = source.height;
  while (w > width * 2 && h > height * 2) {
    const nw = Math.max(width, Math.ceil(w / 2));
    const nh = Math.max(height, Math.ceil(h / 2));
    const c = new OffscreenCanvas(nw, nh);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(from, 0, 0, nw, nh);
    from = c;
    w = nw;
    h = nh;
  }
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, width, height);
  return { canvas, ctx };
}
self.onmessage = async ({ data: { id, file, format, options } }) => {
  let bitmap = null;
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      throw new Error(format === 'heic' ? 'This browser cannot open HEIC images' : 'This image cannot be decoded');
    }
    const { width: sw, height: sh } = bitmap;
    if (sw * sh > MAX_PIXELS) throw new Error('Images up to 100 megapixels are supported');
    const target = outputFormat(format, options.format);
    const { width, height } = targetSize(sw, sh, options.resize);
    const { canvas, ctx } = draw(bitmap, width, height, target === 'jpeg' ? options.background : null);
    let bytes;
    if (target === 'png')
      bytes = await encodePng(ctx.getImageData(0, 0, width, height).data, width, height, { colors: options.colors });
    else if (target === 'avif') {
      const m = await loadAvif();
      const px = ctx.getImageData(0, 0, width, height);
      const out = m.encode(new Uint8Array(px.data.buffer), width, height, {
        quality: options.quality,
        qualityAlpha: -1,
        denoiseLevel: 0,
        tileColsLog2: 0,
        tileRowsLog2: 0,
        speed: width * height > 4_000_000 ? 9 : 7,
        subsample: options.quality >= 90 ? 3 : 1,
        chromaDeltaQ: false,
        sharpness: 0,
        tune: 0,
        enableSharpYUV: false,
        bitDepth: 8,
        lossless: false,
      });
      if (!out) throw new Error('AVIF encoding failed');
      bytes = new Uint8Array(out);
    } else {
      const blob = await canvas.convertToBlob({ type: FORMATS[target].mime, quality: options.quality / 100 });
      if (blob.type !== FORMATS[target].mime) throw new Error(`This browser cannot write ${FORMATS[target].label}`);
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    self.postMessage({ id, done: { bytes, format: target, width, height, sourceWidth: sw, sourceHeight: sh } }, [
      bytes.buffer,
    ]);
  } catch (e) {
    self.postMessage({ id, error: e.message || 'Conversion failed' });
  } finally {
    bitmap?.close();
  }
};
