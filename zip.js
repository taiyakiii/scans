// Minimal zip reader/writer. Writes uncompressed entries (JPEGs don't shrink anyway); reads
// uncompressed and deflated ones, so an export that was unpacked and re-zipped still opens.

const TABLE = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class ZipWriter {
  constructor() { this.parts = []; this.dir = []; this.size = 0; }

  add(name, data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    const n = new TextEncoder().encode(name);
    if (this.size + bytes.length > 0xf0000000 || this.dir.length >= 65000) throw new Error('Too much for one export file.');
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const common = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, n.length], [2, 0]];
    const local = pack([[4, 0x04034b50], ...common]);
    this.dir.push(pack([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, this.size]]), n);
    this.count = (this.count || 0) + 1;
    this.parts.push(local, n, new Blob([bytes]));
    this.size += local.length + n.length + bytes.length;
  }

  finish() {
    const dirSize = this.dir.reduce((s, p) => s + p.length, 0);
    const c = this.count || 0;
    const end = pack([[4, 0x06054b50], [2, 0], [2, 0], [2, c], [2, c], [4, dirSize], [4, this.size], [2, 0]]);
    return new Blob([...this.parts, ...this.dir, end], { type: 'application/zip' });
  }
}

function pack(fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((s, [n]) => s + n, 0)));
  let o = 0;
  for (const [n, x] of fields) { if (n === 2) v.setUint16(o, x, true); else v.setUint32(o, x, true); o += n; }
  return new Uint8Array(v.buffer);
}

// Returns Map(name -> async () => Uint8Array). Entries are read only when asked for.
export async function readZip(blob) {
  const bad = () => new Error("That zip file can't be read.");
  const tailAt = Math.max(0, blob.size - 65557);
  const tail = new DataView(await blob.slice(tailAt).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const count = tail.getUint16(e + 10, true), dirSize = tail.getUint32(e + 12, true), dirAt = tail.getUint32(e + 16, true);
  if (dirAt + dirSize > blob.size) throw bad();
  const buf = await blob.slice(dirAt, dirAt + dirSize).arrayBuffer();
  const dir = new DataView(buf);
  const files = new Map();
  for (let i = 0, o = 0; i < count; i++) {
    if (o + 46 > dirSize || dir.getUint32(o, true) !== 0x02014b50) throw bad();
    const method = dir.getUint16(o + 10, true), packed = dir.getUint32(o + 20, true), full = dir.getUint32(o + 24, true);
    const nameLen = dir.getUint16(o + 28, true), at = dir.getUint32(o + 42, true);
    if (o + 46 + nameLen > dirSize) throw bad();
    const name = new TextDecoder().decode(new Uint8Array(buf, o + 46, nameLen));
    o += 46 + nameLen + dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
    files.set(name, async () => {
      if (full > 200e6) throw bad();
      const h = new DataView(await blob.slice(at, at + 30).arrayBuffer());
      const start = at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = blob.slice(start, start + packed);
      if (method === 0) return new Uint8Array(await raw.arrayBuffer());
      if (method !== 8) throw bad();
      const reader = raw.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const out = new Uint8Array(full);
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (n + value.length > full) { reader.cancel(); throw bad(); }
        out.set(value, n); n += value.length;
      }
      if (n !== full) throw bad();
      return out;
    });
  }
  return files;
}
