// Small ZIP writer (PKWARE APPNOTE 6.3). Deflates with CompressionStream when it helps.
const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** @param {Uint8Array} data */
export function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {Uint8Array} data */
async function deflate(data) {
  const stream = new Blob([/** @type {any} */ (data)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Create an archive. Timestamps are fixed so identical input gives identical bytes and no clock data leaks.
 * @param {{name:string, data:Uint8Array|string}[]} files
 * @returns {Promise<Uint8Array>}
 */
export async function zip(files) {
  const enc = new TextEncoder();
  /** @type {Uint8Array[]} */ const body = [];
  /** @type {Uint8Array[]} */ const directory = [];
  let offset = 0;
  const seen = new Set();
  for (const file of files) {
    if (/^\/|\\|(^|\/)\.\.(\/|$)|^[a-z]:/i.test(file.name)) throw new Error(`Unsafe archive path: ${file.name}`);
    if (seen.has(file.name)) throw new Error(`Duplicate archive path: ${file.name}`);
    seen.add(file.name);
    const name = enc.encode(file.name);
    const raw = typeof file.data === 'string' ? enc.encode(file.data) : file.data;
    const packed = await deflate(raw);
    const small = packed.length < raw.length;
    const data = small ? packed : raw;
    const head = new DataView(new ArrayBuffer(30));
    const common = (/** @type {DataView} */ v, /** @type {number} */ at) => {
      v.setUint16(at, 20, true);
      v.setUint16(at + 2, 0x0800, true);
      v.setUint16(at + 4, small ? 8 : 0, true);
      v.setUint16(at + 6, 0, true);
      v.setUint16(at + 8, 0x21, true);
      v.setUint32(at + 10, crc32(raw), true);
      v.setUint32(at + 14, data.length, true);
      v.setUint32(at + 18, raw.length, true);
      v.setUint16(at + 22, name.length, true);
    };
    head.setUint32(0, 0x04034b50, true);
    common(head, 4);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    common(central, 6);
    central.setUint32(42, offset, true);
    body.push(new Uint8Array(head.buffer), name, data);
    directory.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = directory.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let at = 0;
  for (const part of [...body, ...directory, new Uint8Array(end.buffer)]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
