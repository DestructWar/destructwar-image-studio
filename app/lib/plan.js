export const FORMATS = /** @type {const} */ ({
  png: { mime: 'image/png', ext: 'png', label: 'PNG' },
  jpeg: { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  webp: { mime: 'image/webp', ext: 'webp', label: 'WebP' },
  avif: { mime: 'image/avif', ext: 'avif', label: 'AVIF' },
});
export const MAX_PIXELS = 100_000_000;
/** @typedef {{mode:'none'|'fit'|'percent'|'exact', width:number, height:number, percent:number, enlarge:boolean}} Resize */
/** @param {number} w @param {number} h @param {Resize} r @returns {{width:number, height:number}} */
export function targetSize(w, h, r) {
  let s = 1;
  if (r.mode === 'exact')
    return check(
      Math.round(r.width || (r.height ? (w * r.height) / h : w)),
      Math.round(r.height || (r.width ? (h * r.width) / w : h)),
    );
  if (r.mode === 'percent') s = r.percent / 100;
  if (r.mode === 'fit') s = Math.min((r.width || Infinity) / w, (r.height || Infinity) / h);
  if (!Number.isFinite(s) || s <= 0) s = 1;
  if (r.mode === 'fit' && !r.enlarge) s = Math.min(1, s);
  return check(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
}
/** @param {number} width @param {number} height */
function check(width, height) {
  if (!(width >= 1 && height >= 1) || width > 16384 || height > 16384 || width * height > MAX_PIXELS)
    throw new RangeError('The result would be larger than 16,384 pixels on one side or 100 megapixels');
  return { width, height };
}
/** Output format for a source format. @param {string} source @param {string} wanted @returns {keyof typeof FORMATS} */
export const outputFormat = (source, wanted) =>
  wanted !== 'keep' ? /** @type {any} */ (wanted) : source in FORMATS ? /** @type {any} */ (source) : 'png';
/** Unique, safe file names. @param {string} name @param {string} ext @param {Set<string>} used @param {string} [suffix] */
export function outputName(name, ext, used, suffix = '') {
  const base =
    name
      .replace(/\.[^.]+$/, '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/^\.+/, '_')
      .slice(0, 120) || 'image';
  let out = `${base}${suffix}.${ext}`;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base}${suffix}-${n}.${ext}`;
  used.add(out.toLowerCase());
  return out;
}
