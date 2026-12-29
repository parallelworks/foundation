const END_SIGNATURE = 0x06054b50
const END_BYTES = 22
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
const ZIP64_LOCATOR_BYTES = 20
const ZIP64_END_SIGNATURE = 0x06064b50
const ENTRY_SIGNATURE = 0x02014b50
const ENTRY_BYTES = 46
const LOCAL_SIGNATURE = 0x04034b50
const LOCAL_BYTES = 30
const MAX_COMMENT_BYTES = 0xffff
const IN_ZIP64 = 0xffffffff
const STORED = 0
const DEFLATED = 8

interface ZipEntry {
  method: number
  compressedSize: number
  localOffset: number
}

export interface Zip {
  bytes: Uint8Array<ArrayBuffer>
  /** By lowercase name: a workbook's parts are named without regard to case. */
  entries: Map<string, ZipEntry>
}

function findEnd(view: DataView): number {
  const last = view.byteLength - END_BYTES
  for (let at = last; at >= Math.max(0, last - MAX_COMMENT_BYTES); at--) {
    if (view.getUint32(at, true) === END_SIGNATURE) {
      return at
    }
  }
  throw new Error('not a zip file')
}

function findDirectory(view: DataView): { offset: number; count: number } {
  const end = findEnd(view)
  const locator = end - ZIP64_LOCATOR_BYTES
  if (locator >= 0 && view.getUint32(locator, true) === ZIP64_LOCATOR_SIGNATURE) {
    const end64 = Number(view.getBigUint64(locator + 8, true))
    if (view.getUint32(end64, true) === ZIP64_END_SIGNATURE) {
      return {
        count: Number(view.getBigUint64(end64 + 32, true)),
        offset: Number(view.getBigUint64(end64 + 48, true)),
      }
    }
  }
  return { count: view.getUint16(end + 10, true), offset: view.getUint32(end + 16, true) }
}

/** The sizes and offset a zip64 entry moves to its extra field, in the order the format gives
 *  them: only those whose 32-bit field is full are there. */
function readZip64(view: DataView, start: number, length: number, fields: number[]): number[] {
  for (let at = start; at + 4 <= start + length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) === 1) {
      let value = at + 4
      return fields.map((field) => {
        if (field !== IN_ZIP64) {
          return field
        }
        value += 8
        return Number(view.getBigUint64(value - 8, true))
      })
    }
  }
  return fields
}

/** Lists a zip's entries from its directory. Throws on what isn't a zip. */
export function openZip(bytes: Uint8Array<ArrayBuffer>): Zip {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { offset, count } = findDirectory(view)
  const entries = new Map<string, ZipEntry>()
  const decoder = new TextDecoder()
  let at = offset
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== ENTRY_SIGNATURE) {
      throw new Error('damaged zip directory')
    }
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const nameStart = at + ENTRY_BYTES
    const [, compressedSize = 0, localOffset = 0] = readZip64(
      view,
      nameStart + nameLength,
      extraLength,
      [view.getUint32(at + 24, true), view.getUint32(at + 20, true), view.getUint32(at + 42, true)],
    )
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength))
    entries.set(name.toLowerCase(), {
      method: view.getUint16(at + 10, true),
      compressedSize,
      localOffset,
    })
    at = nameStart + nameLength + extraLength + commentLength
  }
  return { bytes, entries }
}

function openEntry({ bytes }: Zip, entry: ZipEntry): ReadableStream<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const { localOffset, compressedSize, method } = entry
  if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
    throw new Error('damaged zip entry')
  }
  // The local header's name and extra field can differ in length from the directory's.
  const start =
    localOffset +
    LOCAL_BYTES +
    view.getUint16(localOffset + 26, true) +
    view.getUint16(localOffset + 28, true)
  const { body } = new Response(bytes.subarray(start, start + compressedSize))
  if (!body || (method !== STORED && method !== DEFLATED)) {
    throw new Error('unsupported zip entry')
  }
  return method === STORED ? body : body.pipeThrough(new DecompressionStream('deflate-raw'))
}

/** An entry's text, or undefined when the zip has none by that name. Reading stops at
 *  `maxBytes`, which `cut` reports: a small zip can hold an entry far larger than memory. */
export async function readZipText(
  zip: Zip,
  name: string,
  maxBytes: number,
): Promise<{ text: string; cut: boolean } | undefined> {
  const entry = zip.entries.get(name.toLowerCase())
  if (!entry) {
    return undefined
  }
  const reader = openEntry(zip, entry).getReader()
  const decoder = new TextDecoder()
  const pieces: string[] = []
  let total = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    total += chunk.value.byteLength
    pieces.push(decoder.decode(chunk.value, { stream: true }))
    if (total > maxBytes) {
      await reader.cancel()
      return { text: pieces.join(''), cut: true }
    }
  }
  pieces.push(decoder.decode())
  return { text: pieces.join(''), cut: false }
}
