import { createHash } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import type { Node } from '@katana-project/asm'
import { fromBufferPromise } from 'yauzl'
import { readProjectBytes } from './project-files'

const archiveLimit = 4 * 1024 * 1024
type BinaryAnnotation = { name: string; parents: string[]; key: string }
const cache = new Map<string, BinaryAnnotation[]>()

// JVM annotation element values are length-prefixed trees (JVMS 4.7.16.1). Only their top-level types identify meta-annotations.
function annotationNames(data: Uint8Array, pool: Node['pool']) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const names: string[] = []
  let offset = 0
  const u2 = () => {
    const n = view.getUint16(offset)
    offset += 2
    return n
  }
  function element(depth: number): void {
    if (depth > 20) {
      throw new Error('The binary annotation metadata exceeds the nesting limit.')
    }
    const tag = String.fromCharCode(view.getUint8(offset++))
    if (tag === '@') {
      annotation(depth)
    } else if (tag === '[') {
      const length = u2()
      for (let i = 0; i < length; i++) {
        element(depth + 1)
      }
    } else if (tag === 'e') {
      offset += 4
    } else if ('BCDFIJSZsc'.includes(tag)) {
      offset += 2
    } else {
      throw new Error('The local binary has invalid annotation metadata.')
    }
  }
  function annotation(depth: number): void {
    const type = pool[u2()]
    if (depth === 0 && type && 'string' in type && typeof type.string === 'string') {
      const match = /^L([\w$/]+);$/.exec(type.string)
      if (match) {
        names.push(match[1].replaceAll('/', '.'))
      }
    }
    const pairs = u2()
    for (let i = 0; i < pairs; i++) {
      offset += 2
      element(depth + 1)
    }
  }
  const count = u2()
  for (let i = 0; i < count; i++) {
    annotation(0)
  }
  if (offset !== data.length) {
    throw new Error('The local binary has invalid annotation metadata.')
  }
  return names
}

async function archiveTypes(
  bytes: Buffer,
  aar: boolean,
  signal?: AbortSignal
): Promise<BinaryAnnotation[]> {
  const { read, FLAG_SKIP_ATTR_PARSE } = await import('@katana-project/asm')
  const zip = await fromBufferPromise(bytes, { strictFileNames: true })
  const types: BinaryAnnotation[] = []
  let total = 0
  try {
    if (zip.entryCount > 2048) {
      throw new Error('The local binary annotation library exceeds 2,048 archive entries.')
    }
    for await (const entry of zip.eachEntry()) {
      signal?.throwIfAborted()
      if (aar ? entry.fileName !== 'classes.jar' : !/^[\w$/]+\.class$/.test(entry.fileName)) {
        continue
      }
      total += entry.uncompressedSize
      if (entry.uncompressedSize > (aar ? archiveLimit : 128 * 1024) || total > archiveLimit) {
        throw new Error('The local binary annotation library exceeds the source index limit.')
      }
      // yauzl validates the actual inflated byte count while streaming each entry.
      const data = await buffer(await zip.openReadStreamPromise(entry))
      if (aar) {
        return await archiveTypes(data, false, signal)
      }
      const node = read(data, FLAG_SKIP_ATTR_PARSE)
      if (
        node.magic !== 0xcafebabe ||
        `${node.thisClass.nameEntry?.string}.class` !== entry.fileName
      ) {
        throw new Error('The local binary annotation library has an invalid class identity.')
      }
      if ((node.access & 0x2000) === 0) {
        continue
      }
      const parents = node.attrs
        .filter((attr) =>
          ['RuntimeVisibleAnnotations', 'RuntimeInvisibleAnnotations'].includes(
            attr.name?.string ?? ''
          )
        )
        .flatMap((attr) => annotationNames(attr.data, node.pool))
      types.push({
        name: entry.fileName.slice(0, -6).replaceAll('/', '.'),
        parents,
        key: createHash('sha256').update(data).digest('hex')
      })
    }
  } finally {
    zip.close()
  }
  return types
}

export async function readBinaryAnnotations(
  root: string,
  path: string,
  signal?: AbortSignal
): Promise<BinaryAnnotation[]> {
  const bytes = await readProjectBytes(root, path, archiveLimit)
  if (!bytes) {
    return []
  }
  const key = createHash('sha256')
    .update(path.endsWith('.aar') ? 'aar' : 'jar')
    .update(bytes)
    .digest('hex')
  const cached = cache.get(key)
  if (cached) {
    return cached
  }
  const types = await archiveTypes(bytes, path.endsWith('.aar'), signal)
  if (cache.size >= 16) {
    const oldest = cache.keys().next().value
    if (oldest) {
      cache.delete(oldest)
    }
  }
  cache.set(key, types)
  return types
}
