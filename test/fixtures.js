// Synthetic images for tests. The camera, serial number and location are invented.
/** Build an EXIF block with a camera, a serial number, orientation 6 and a location. */
export function sampleExif() {
  const b = Buffer.alloc(400);
  b.write('II*\0', 0, 'latin1');
  b.writeUInt32LE(8, 4);
  let heap = 200;
  const text = (/** @type {string} */ s) => {
    const at = heap;
    b.write(`${s}\0`, at, 'latin1');
    heap += s.length + 1;
    return at;
  };
  const entry = (/** @type {number} */ at, /** @type {number[]} */ [id, type, count, value]) => {
    b.writeUInt16LE(id, at);
    b.writeUInt16LE(type, at + 2);
    b.writeUInt32LE(count, at + 4);
    b.writeUInt32LE(value, at + 8);
  };
  const dir = (/** @type {number} */ at, /** @type {number[][]} */ list) => {
    b.writeUInt16LE(list.length, at);
    list.forEach((e, i) => entry(at + 2 + i * 12, e));
  };
  const deg = (/** @type {number[]} */ v) => {
    const at = heap;
    v.forEach((x, i) => {
      b.writeUInt32LE(x, at + i * 8);
      b.writeUInt32LE(1, at + i * 8 + 4);
    });
    heap += 24;
    return at;
  };
  dir(8, [
    [0x0110, 2, 12, text('Example Cam')],
    [0x0112, 3, 1, 6],
    [0x8769, 4, 1, 70],
    [0x8825, 4, 1, 100],
  ]);
  dir(70, [[0xa431, 2, 8, text('SN-0001')]]);
  dir(100, [
    [1, 2, 2, 0x4e],
    [2, 5, 3, deg([10, 30, 0])],
    [3, 2, 2, 0x57],
    [4, 5, 3, deg([20, 15, 0])],
  ]);
  return new Uint8Array(b);
}
const seg = (/** @type {number} */ m, /** @type {Uint8Array} */ d) =>
  Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 255]), d]);
export const sampleJpeg = () =>
  new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
      seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), sampleExif()])),
      seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x xmp:CreatorTool="Editor"/>', 'latin1')),
      seg(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01data', 'latin1')),
      seg(0xed, Buffer.from('Photoshop 3.0\0', 'latin1')),
      seg(0xfe, Buffer.from('secret comment')),
      seg(0xee, Buffer.from('Adobe\0d\0\0\0\0\x01', 'latin1')),
      seg(0xdb, Buffer.alloc(65)),
      seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
      Buffer.from([1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]),
      seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
      Buffer.from([9, 9, 0xff, 0xd9]),
      Buffer.from('trailing secret'),
    ]),
  );
