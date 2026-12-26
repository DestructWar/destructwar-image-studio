import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync, crc32 as nodeCrc } from 'node:zlib';
import { zip, crc32 } from '../app/lib/zip.js';

test('archives can be read back entry by entry', async () => {
  const files = [
    { name: 'a/one.txt', data: 'hello '.repeat(200) },
    { name: 'b.bin', data: new Uint8Array([1, 2, 3]) },
  ];
  const buf = Buffer.from(await zip(files));
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
  assert.equal(buf.readUInt16LE(buf.length - 12), 2);
  let at = buf.readUInt32LE(buf.length - 6);
  for (const f of files) {
    assert.equal(buf.readUInt32LE(at), 0x02014b50);
    const [method, crc, packed, size, nameLength, offset] = [
      buf.readUInt16LE(at + 10),
      buf.readUInt32LE(at + 16),
      buf.readUInt32LE(at + 20),
      buf.readUInt32LE(at + 24),
      buf.readUInt16LE(at + 28),
      buf.readUInt32LE(at + 42),
    ];
    assert.equal(buf.toString('utf8', at + 46, at + 46 + nameLength), f.name);
    const start = offset + 30 + nameLength;
    const raw = buf.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.length, size);
    assert.equal(nodeCrc(data), crc);
    assert.deepEqual(data, Buffer.from(f.data));
    at += 46 + nameLength;
  }
});
test('crc32 matches zlib', () => {
  const d = Buffer.from('DestructWar');
  assert.equal(crc32(d), nodeCrc(d));
});
test('unsafe or repeated paths are refused', async () => {
  for (const name of ['../x', '/x', 'a\\b', 'c:/x', 'a/../../b'])
    await assert.rejects(zip([{ name, data: '' }]), /Unsafe/);
  await assert.rejects(
    zip([
      { name: 'x', data: '' },
      { name: 'x', data: '' },
    ]),
    /Duplicate/,
  );
});
