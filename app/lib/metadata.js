// Read and remove image metadata without touching pixels. Works on JPEG, PNG and WebP; AVIF is inspected only.
/** @typedef {{group:string, name:string, value:string, sensitive:boolean}} Tag */
/** @typedef {{id:string, label:string, size:number}} Part */
/** @typedef {{format:string, parts:Part[], tags:Tag[], orientation:number, gps:{lat:number, lon:number}|null}} Info */
const latin = (/** @type {Uint8Array} */ b, from = 0, to = b.length) => {
  let s = '';
  for (let i = from; i < Math.min(to, b.length); i++) s += String.fromCharCode(b[i]);
  return s;
};
const utf8 = (/** @type {Uint8Array} */ b) => new TextDecoder().decode(b);
const join = (/** @type {Uint8Array[]} */ list) => {
  const out = new Uint8Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** @param {Uint8Array} b */
export function formatOf(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (latin(b, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (latin(b, 0, 4) === 'RIFF' && latin(b, 8, 12) === 'WEBP') return 'webp';
  if (latin(b, 4, 8) === 'ftyp')
    return /avi[fs]/.test(latin(b, 8, 40)) ? 'avif' : /hei[cx]|mif1/.test(latin(b, 8, 40)) ? 'heic' : 'unknown';
  if (/^GIF8[79]a/.test(latin(b, 0, 6))) return 'gif';
  if (latin(b, 0, 2) === 'BM') return 'bmp';
  return 'unknown';
}
/** @type {Record<number, string>} */
const NAMES = {
  0x010e: 'Description',
  0x010f: 'Camera maker',
  0x0110: 'Camera model',
  0x0112: 'Orientation',
  0x011a: 'X resolution',
  0x011b: 'Y resolution',
  0x0131: 'Software',
  0x0132: 'Modified',
  0x013b: 'Artist',
  0x013c: 'Host computer',
  0x8298: 'Copyright',
  0x9c9b: 'Title',
  0x9c9c: 'Comment',
  0x9c9d: 'Author',
  0x9c9e: 'Keywords',
  0x829a: 'Exposure time',
  0x829d: 'Aperture',
  0x8822: 'Exposure program',
  0x8827: 'ISO',
  0x9000: 'EXIF version',
  0x9003: 'Taken',
  0x9004: 'Digitized',
  0x9010: 'Time zone',
  0x9011: 'Original time zone',
  0x9204: 'Exposure bias',
  0x9207: 'Metering mode',
  0x9209: 'Flash',
  0x920a: 'Focal length',
  0x927c: 'Maker notes',
  0x9286: 'User comment',
  0xa001: 'Color space',
  0xa002: 'Pixel width',
  0xa003: 'Pixel height',
  0xa405: 'Focal length in 35 mm',
  0xa430: 'Camera owner',
  0xa431: 'Camera serial number',
  0xa432: 'Lens specification',
  0xa433: 'Lens maker',
  0xa434: 'Lens model',
  0xa435: 'Lens serial number',
  0xa420: 'Unique image ID',
};
/** @type {Record<number, string>} */
const GPS = {
  0: 'GPS version',
  1: 'Latitude reference',
  2: 'Latitude',
  3: 'Longitude reference',
  4: 'Longitude',
  5: 'Altitude reference',
  6: 'Altitude',
  7: 'GPS time',
  12: 'Speed reference',
  13: 'Speed',
  16: 'Direction reference',
  17: 'Direction',
  18: 'Map datum',
  27: 'Positioning method',
  29: 'GPS date',
  31: 'Position error',
};
const PRIVATE =
  /GPS|Latitude|Longitude|Altitude|serial|owner|Artist|Author|Host|Unique|Taken|Digitized|Modified|Positioning|Maker notes|User comment/i;
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** Parse a TIFF structure. Offsets are untrusted: every read is bounds checked and loops are impossible. @param {Uint8Array} b */
export function readExif(b) {
  /** @type {Tag[]} */ const tags = [];
  let orientation = 1;
  /** @type {{lat:number, lon:number}|null} */
  let gps = null;
  const order = latin(b, 0, 2);
  const le = order === 'II';
  if ((!le && order !== 'MM') || b.length < 8) return { tags, orientation, gps };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const seen = new Set();
  /** @type {Record<string, any>} */
  const place = {};
  /** @param {number} type @param {number} count @param {number} at @returns {any} */
  const read = (type, count, at) => {
    if (type === 2)
      return latin(b, at, at + count)
        .split('\0')[0]
        .trim();
    if (type === 7 || type === 1) return b.subarray(at, at + count);
    const out = [];
    for (let i = 0; i < Math.min(count, 64); i++) {
      const p = at + i * SIZES[type];
      out.push(
        type === 3
          ? v.getUint16(p, le)
          : type === 4
            ? v.getUint32(p, le)
            : type === 9
              ? v.getInt32(p, le)
              : type === 8
                ? v.getInt16(p, le)
                : type === 5
                  ? v.getUint32(p, le) / v.getUint32(p + 4, le)
                  : type === 10
                    ? v.getInt32(p, le) / v.getInt32(p + 4, le)
                    : type === 11
                      ? v.getFloat32(p, le)
                      : type === 12
                        ? v.getFloat64(p, le)
                        : 0,
      );
    }
    return out;
  };
  /** @param {number} at @param {string} group */
  const dir = (at, group) => {
    if (at < 8 || at + 2 > b.length || seen.has(at)) return;
    seen.add(at);
    const n = v.getUint16(at, le);
    for (let i = 0; i < n && i < 500; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > b.length) return;
      const id = v.getUint16(e, le);
      const type = v.getUint16(e + 2, le);
      const count = v.getUint32(e + 4, le);
      if (!SIZES[type]) continue;
      const len = SIZES[type] * count;
      const p = len <= 4 ? e + 8 : v.getUint32(e + 8, le);
      if (p + len > b.length) continue;
      if (group !== 'GPS' && (id === 0x8769 || id === 0x8825)) {
        dir(v.getUint32(e + 8, le), id === 0x8825 ? 'GPS' : 'Camera');
        continue;
      }
      if (id === 0xa005 || id === 0xea1c) continue;
      const raw = read(type, count, p);
      if (id === 0x0112 && group === 'Image' && raw[0] >= 1 && raw[0] <= 8) orientation = raw[0];
      if (group === 'GPS') place[id] = raw;
      const name = (group === 'GPS' ? GPS[id] : NAMES[id]) ?? `Tag 0x${id.toString(16).padStart(4, '0')}`;
      let value = '';
      if (typeof raw === 'string') value = raw;
      else if (raw instanceof Uint8Array) {
        value =
          id >= 0x9c9b && id <= 0x9c9f
            ? new TextDecoder('utf-16le').decode(raw).replace(/\0+$/, '')
            : id === 0x9286
              ? latin(raw, 8)
                  .replace(/[^\x20-\x7e]+/g, ' ')
                  .trim()
              : id === 0x9000
                ? latin(raw)
                : raw.length > 16
                  ? `${raw.length} bytes`
                  : raw.join(' ');
      } else if (id === 0x829a && raw[0] > 0 && raw[0] < 1) value = `1/${Math.round(1 / raw[0])} s`;
      else if (id === 0x829d) value = `f/${Number(raw[0].toFixed(1))}`;
      else if (id === 0x920a || id === 0xa405) value = `${Number(raw[0].toFixed(1))} mm`;
      else value = raw.map((/** @type {number} */ x) => Number(x.toFixed(4))).join(', ');
      if (value)
        tags.push({ group, name, value: value.slice(0, 300), sensitive: group === 'GPS' || PRIVATE.test(name) });
    }
    if (group === 'Image') {
      const next = at + 2 + n * 12;
      if (next + 4 <= b.length && v.getUint32(next, le))
        tags.push({
          group: 'Image',
          name: 'Embedded thumbnail',
          value: 'Present. It can show the picture before it was edited.',
          sensitive: true,
        });
    }
  };
  try {
    dir(v.getUint32(4, le), 'Image');
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  const deg = (/** @type {any} */ x) => (Array.isArray(x) && x.length >= 3 ? x[0] + x[1] / 60 + x[2] / 3600 : NaN);
  const lat = deg(place[2]) * (place[1] === 'S' ? -1 : 1);
  const lon = deg(place[4]) * (place[3] === 'W' ? -1 : 1);
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) gps = { lat, lon };
  return { tags, orientation, gps };
}
/** Smallest EXIF block that keeps a rotated photo upright. @param {number} o */
export const orientationExif = (o) =>
  Uint8Array.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

/** Split a JPEG into markers. Entropy coded data stays attached to its scan, anything after the end marker is separate. @param {Uint8Array} b */
function jpegParts(b) {
  /** @type {{marker:number, from:number, to:number}[]} */ const out = [];
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) throw new Error('Damaged JPEG structure');
    while (b[i + 1] === 0xff) i++;
    const marker = b[i + 1];
    const from = i;
    if (marker === 0xd9) {
      out.push({ marker, from, to: i + 2 });
      if (i + 2 < b.length) out.push({ marker: 0, from: i + 2, to: b.length });
      return out;
    }
    if (i + 4 > b.length) break;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (marker === 0xda)
      while (
        i < b.length &&
        !(b[i] === 0xff && b[i + 1] !== 0 && b[i + 1] !== 0xff && (b[i + 1] < 0xd0 || b[i + 1] > 0xd7))
      )
        i++;
    out.push({ marker, from, to: Math.min(i, b.length) });
  }
  return out;
}
/** @param {Uint8Array} b */
function* pngChunks(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 8; at + 12 <= b.length;) {
    const len = v.getUint32(at);
    const to = at + 12 + len;
    if (to > b.length) return;
    const type = latin(b, at + 4, at + 8);
    yield { type, from: at, to, data: b.subarray(at + 8, at + 8 + len) };
    at = to;
    if (type === 'IEND') {
      if (at < b.length) yield { type: 'tail', from: at, to: b.length, data: b.subarray(at) };
      return;
    }
  }
}
/** @param {Uint8Array} b */
function* webpChunks(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 12; at + 8 <= b.length;) {
    const len = v.getUint32(at + 4, true);
    const to = at + 8 + len + (len & 1);
    if (at + 8 + len > b.length) return;
    yield {
      type: latin(b, at, at + 4),
      from: at,
      to: Math.min(to, b.length),
      data: b.subarray(at + 8, at + 8 + len),
    };
    at = to;
  }
}
const isExif = (/** @type {Uint8Array} */ d) => latin(d, 0, 6) === 'Exif\0\0';

/** List everything in the file that is not picture data. @param {Uint8Array} b @returns {Info} */
export function inspect(b) {
  const format = formatOf(b);
  /** @type {Info} */
  const info = { format, parts: [], tags: [], orientation: 1, gps: null };
  const exif = (/** @type {Uint8Array} */ d) => {
    const r = readExif(d);
    info.tags.push(...r.tags);
    info.orientation = r.orientation;
    info.gps ??= r.gps;
    info.parts.push({ id: 'exif', label: 'EXIF', size: d.length });
  };
  const xmp = (/** @type {Uint8Array} */ d) => {
    info.parts.push({ id: 'xmp', label: 'XMP', size: d.length });
    const s = utf8(d);
    for (const [re, name, sensitive] of /** @type {[RegExp,string,boolean][]} */ ([
      [/CreatorTool(?:="|>)([^"<]+)/, 'Creator tool', false],
      [/<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]+)/, 'Creator', true],
      [/DocumentID(?:="|>)([^"<]+)/, 'Document ID', true],
      [/GPSLatitude(?:="|>)([^"<]+)/, 'GPS latitude', true],
      [/PersonInImage/, 'People named in image', true],
    ])) {
      const m = re.exec(s);
      if (m) info.tags.push({ group: 'XMP', name, value: (m[1] ?? 'Present').slice(0, 200), sensitive });
    }
  };
  const add = (/** @type {string} */ id, /** @type {string} */ label, /** @type {number} */ size) =>
    info.parts.push({ id, label, size });
  const text = (/** @type {string} */ name, /** @type {string} */ value) => {
    if (value)
      info.tags.push({
        group: 'Text',
        name,
        value: value.slice(0, 300),
        sensitive: /author|comment|prompt|parameters|workflow|creat|user|source/i.test(name),
      });
  };
  if (format === 'jpeg')
    for (const p of jpegParts(b)) {
      const d = b.subarray(p.from + 4, p.to);
      const n = p.to - p.from;
      const h = latin(d, 0, 32);
      if (p.marker === 0xe1 && isExif(d)) exif(d.subarray(6));
      else if (p.marker === 0xe1 && h.startsWith('http://ns.adobe.com/')) xmp(d);
      else if (p.marker === 0xe2 && h.startsWith('ICC_PROFILE')) add('icc', 'Color profile', n);
      else if (p.marker === 0xe2 && h.startsWith('MPF')) add('mpf', 'Extra pictures index', n);
      else if (p.marker === 0xed) add('iptc', 'IPTC and Photoshop data', n);
      else if (p.marker === 0xeb) add('c2pa', 'Content credentials', n);
      else if (p.marker === 0xfe) {
        add('comment', 'Comment', n);
        text('Comment', utf8(d));
      } else if (p.marker > 0xe0 && p.marker < 0xf0 && p.marker !== 0xee)
        add('app', `Application data ${p.marker - 0xe0}`, n);
      else if (p.marker === 0) add('tail', 'Data after the image', n);
    }
  else if (format === 'png')
    for (const c of pngChunks(b)) {
      const n = c.to - c.from;
      if (c.type === 'eXIf') exif(c.data);
      else if (c.type === 'iCCP') add('icc', 'Color profile', n);
      else if (c.type === 'tIME') add('time', 'Modification time', n);
      else if (c.type === 'caBX') add('c2pa', 'Content credentials', n);
      else if (c.type === 'tail') add('tail', 'Data after the image', n);
      else if (/^(tEXt|zTXt|iTXt)$/.test(c.type)) {
        const z = c.data.indexOf(0);
        const key = latin(c.data, 0, z);
        if (key === 'XML:com.adobe.xmp') xmp(c.data);
        else {
          add('text', `Text: ${key}`, n);
          if (c.type === 'tEXt') text(key, latin(c.data, z + 1));
          else if (c.type === 'iTXt' && !c.data[z + 1]) {
            const a = c.data.indexOf(0, z + 3);
            const e = c.data.indexOf(0, a + 1);
            text(key, utf8(c.data.subarray(e + 1)));
          } else text(key, 'Compressed text');
        }
      }
    }
  else if (format === 'webp') {
    for (const c of webpChunks(b)) {
      const n = c.to - c.from;
      if (c.type === 'EXIF') exif(isExif(c.data) ? c.data.subarray(6) : c.data);
      else if (c.type === 'XMP ') xmp(c.data);
      else if (c.type === 'ICCP') add('icc', 'Color profile', n);
      else if (!/^(VP8[ LX]|ALPH|ANIM|ANMF)$/.test(c.type)) add('app', `Chunk ${c.type.trim()}`, n);
    }
  } else if (format === 'avif') {
    const head = latin(b, 0, Math.min(b.length, 65536));
    if (/infe[\s\S]{8}Exif/.test(head)) add('exif', 'EXIF', 0);
    if (/infe[\s\S]{8}mime/.test(head)) add('xmp', 'XMP', 0);
    if (/colr(prof|rICC)/.test(head)) add('icc', 'Color profile', 0);
  }
  return info;
}
/** Can metadata be removed from this format without encoding again? @param {string} format */
export const canStrip = (format) => format === 'jpeg' || format === 'png' || format === 'webp';
/**
 * Remove metadata losslessly. Compressed picture data is copied byte for byte.
 * @param {Uint8Array} b @param {{keepProfile?:boolean, keepOrientation?:boolean}} [options]
 */
export function strip(b, { keepProfile = true, keepOrientation = true } = {}) {
  const format = formatOf(b);
  if (!canStrip(format)) throw new Error('This format has to be converted to remove its metadata');
  const { orientation } = inspect(b);
  const turn = keepOrientation && orientation !== 1 ? orientationExif(orientation) : null;
  /** @type {Uint8Array[]} */
  const out = [];
  if (format === 'jpeg') {
    out.push(b.subarray(0, 2));
    let placed = !turn;
    const exif = () => {
      if (placed || !turn) return;
      placed = true;
      const n = turn.length + 8;
      out.push(Uint8Array.from([0xff, 0xe1, n >> 8, n & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]), turn);
    };
    for (const p of jpegParts(b)) {
      const m = p.marker;
      const id = latin(b, p.from + 4, p.from + 18);
      if (m === 0 || m === 0xfe) continue;
      // Kept: JFIF header, Adobe color transform and, on request, the color profile. The decoder needs them.
      if (
        m >= 0xe0 &&
        m <= 0xef &&
        !(m === 0xe0 && id.startsWith('JFIF\0')) &&
        !(m === 0xee && id.startsWith('Adobe')) &&
        !(m === 0xe2 && keepProfile && id.startsWith('ICC_PROFILE\0'))
      )
        continue;
      if (m !== 0xe0) exif();
      out.push(b.subarray(p.from, p.to));
    }
  } else if (format === 'png') {
    out.push(b.subarray(0, 8));
    for (const c of pngChunks(b)) {
      if (
        !/^(IHDR|PLTE|IDAT|IEND|tRNS|gAMA|cHRM|sRGB|sBIT|bKGD|cICP|mDCV|cLLI|pHYs|acTL|fcTL|fdAT)$/.test(c.type) &&
        !(c.type === 'iCCP' && keepProfile)
      )
        continue;
      out.push(b.subarray(c.from, c.to));
      if (c.type === 'IHDR' && turn) out.push(pngChunk('eXIf', turn));
    }
  } else {
    /** @type {Uint8Array[]} */ const body = [];
    for (const c of webpChunks(b)) {
      if (!/^(VP8[ LX]|ALPH|ANIM|ANMF)$/.test(c.type) && !(c.type === 'ICCP' && keepProfile)) continue;
      const part = b.slice(c.from, c.to);
      if (c.type === 'VP8X') part[8] = (part[8] & ~(0x0c | (keepProfile ? 0 : 0x20))) | (turn ? 0x08 : 0);
      body.push(part);
    }
    if (turn && body.length && latin(body[0], 0, 4) === 'VP8X') {
      const h = new Uint8Array(8);
      h.set([0x45, 0x58, 0x49, 0x46]);
      new DataView(h.buffer).setUint32(4, turn.length, true);
      body.push(h, turn);
    }
    const size = body.reduce((n, p) => n + p.length, 4);
    const head = b.slice(0, 12);
    new DataView(head.buffer).setUint32(4, size, true);
    out.push(head, ...body);
  }
  return join(out);
}
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
/** @param {string} type @param {Uint8Array} data */
export function pngChunk(type, data) {
  const out = new Uint8Array(data.length + 12);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let c = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
  v.setUint32(data.length + 8, (c ^ 0xffffffff) >>> 0);
  return out;
}
