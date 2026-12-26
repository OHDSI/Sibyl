// ZIP32 only. Check the actual expanded size while reading each stream, even
// when the central directory understates it.
const MAX_BYTES = 256 * 1024 * 1024
const MAX_FILES = 4096
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf8', { fatal: true })
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0)
  return i
})
function crc(data: Uint8Array) {
  let n = -1
  for (const byte of data) n = table[(n ^ byte) & 255] ^ (n >>> 8)
  return ~n >>> 0
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or unsafe ZIP archive')
}
function path(name: string, seen: Set<string>) {
  check(name && name.length <= 1024 && !/[\\:\x00-\x1f]/.test(name))
  const key = name.normalize().toLowerCase().replace(/\/$/, '')
  check(!seen.has(key) && key.split('/').every(s => s && !/[. ]$/.test(s)))
  seen.add(key)
}
function header(size: number, signature: number) {
  const view = new DataView(new ArrayBuffer(size))
  view.setUint32(0, signature, true)
  return view
}
export function writeZip(files: Map<string, Uint8Array>): Blob {
  check(files.size > 0 && files.size <= MAX_FILES)
  const local: BlobPart[] = [], central: BlobPart[] = []
  const seen = new Set<string>()
  let offset = 0, length = 0
  for (const [name, data] of files) {
    path(name, seen)
    const text = encoder.encode(name)
    const record = header(30, 0x04034b50)
    record.setUint16(4, 20, true)
    record.setUint16(6, 0x800, true)
    record.setUint16(12, 33, true)
    record.setUint32(14, crc(data), true)
    record.setUint32(18, data.length, true)
    record.setUint32(22, data.length, true)
    record.setUint16(26, text.length, true)
    const index = header(46, 0x02014b50)
    index.setUint16(4, 20, true)
    new Uint8Array(index.buffer).set(new Uint8Array(record.buffer, 4), 6)
    index.setUint32(42, offset, true)
    local.push(record.buffer, text, new Uint8Array(data))
    central.push(index.buffer, text)
    offset += 30 + text.length + data.length
    length += 46 + text.length
    check(length + offset + 22 <= MAX_BYTES)
  }
  const end = header(22, 0x06054b50)
  end.setUint16(8, files.size, true)
  end.setUint16(10, files.size, true)
  end.setUint32(12, length, true)
  end.setUint32(16, offset, true)
  return new Blob([...local, ...central, end.buffer], { type: 'application/zip' })
}
async function inflate(file: Blob, size: number) {
  const reader = file.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const bytes = new Uint8Array(size)
  let pos = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      check(pos + value.length <= size)
      bytes.set(value, pos)
      pos += value.length
    }
    check(pos === size)
    return bytes
  } finally {
    await reader.cancel()
  }
}
export async function readZip(blob: Blob): Promise<Map<string, Uint8Array>> {
  check(blob.size >= 22 && blob.size <= MAX_BYTES)
  const buffer = await blob.arrayBuffer()
  const view = new DataView(buffer)
  const short = (p: number) => view.getUint16(p, true)
  const long = (p: number) => view.getUint32(p, true)
  const nameAt = (p: number, n: number) => decoder.decode(new Uint8Array(buffer, p, n))
  const end = buffer.byteLength - 22
  check(long(end) === 0x06054b50 && !long(end+4) && !short(end+20))
  const count = short(end+10), index = long(end+16)
  check(count > 0 && count <= MAX_FILES && count === short(end+8) && index + long(end+12) === end)
  const seen = new Set<string>()
  const files = new Map<string, Uint8Array>()
  let p = index, total = 0
  for (let i = 0; i < count; i++) {
    check(long(p) === 0x02014b50 && short(p+34) === 0)
    const flags = short(p+8), method = short(p+10), checksum = long(p+16)
    const packed = long(p+20), size = long(p+24), len = short(p+28)
    const name = nameAt(p+46, len), local = long(p+42)
    path(name, seen)
    const mode = long(p+38) >>> 28
    check([0,4,8].includes(mode) && !(flags & ~0x80e) && (method === 0 || method === 8))
    check(long(local) === 0x04034b50 && short(local+6) === flags && short(local+8) === method)
    check(short(local+26) === len && nameAt(local+30, len) === name)
    if (!(flags & 8)) check(long(local+14) === checksum && long(local+18) === packed && long(local+22) === size)
    const start = local + 30 + len + short(local+28)
    total += size
    check(total <= MAX_BYTES && start + packed <= index)
    const data = method === 0 ? new Uint8Array(buffer, start, packed) : await inflate(blob.slice(start, start+packed), size)
    check(data.length === size && crc(data) === checksum)
    if (name.endsWith('/')) check(size === 0)
    else files.set(name, data)
    p += 46 + len + short(p+30) + short(p+32)
  }
  check(p === end)
  return files
}
