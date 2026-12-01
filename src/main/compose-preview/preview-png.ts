import { crc32 } from 'node:zlib'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export const MAX_PREVIEW_BYTES = 8 * 1024 * 1024
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export async function readPreviewArtifact(directory: string, path: string, byteBudget: number) {
  const within = relative(directory, path)
  if (
    !isAbsolute(path) ||
    path !== resolve(path) ||
    !within ||
    isAbsolute(within) ||
    within === '..' ||
    within.startsWith(`..${sep}`) ||
    (await realpath(path)) !== path
  ) {
    throw new Error('The preview renderer returned an image outside its output directory.')
  }
  const entry = await lstat(path)
  if (!entry.isFile() || entry.nlink !== 1) {
    throw new Error('The preview image must be a regular file owned by this render.')
  }
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    const stat = await file.stat()
    if (
      !stat.isFile() ||
      stat.dev !== entry.dev ||
      stat.ino !== entry.ino ||
      stat.nlink !== 1 ||
      stat.size <= 0 ||
      stat.size > byteBudget
    ) {
      throw new Error('The preview image changed or exceeds the output size limit.')
    }
    const bytes = Buffer.alloc(stat.size)
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) {
        throw new Error('The preview image is incomplete.')
      }
      offset += bytesRead
    }
    return bytes
  } finally {
    await file.close()
  }
}

// The verified renderer emits an eight-bit RGBA header, data chunks, then an empty end chunk.
function validImageChunks(bytes: Buffer): boolean {
  let chunks = 0
  let offset = 8
  while (offset + 12 <= bytes.length && chunks < 4096) {
    const length = bytes.readUInt32BE(offset)
    const end = offset + 8 + length
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)
    ) {
      return false
    }
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (type === 'IEND') {
      return chunks >= 2 && length === 0 && end + 4 === bytes.length
    }
    if (type !== (chunks === 0 ? 'IHDR' : 'IDAT')) {
      return false
    }
    chunks++
    offset = end + 4
  }
  return false
}

export async function readPreviewPng(directory: string, path: string, byteBudget: number) {
  const bytes = await readPreviewArtifact(directory, path, Math.min(byteBudget, MAX_PREVIEW_BYTES))
  if (
    bytes.length < 45 ||
    !signature.equals(bytes.subarray(0, 8)) ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes[24] !== 8 ||
    bytes[25] !== 6 ||
    bytes.readUIntBE(26, 3) !== 0 ||
    !validImageChunks(bytes)
  ) {
    throw new Error('The preview renderer returned an invalid PNG.')
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216) {
    throw new Error('The preview image exceeds the supported dimensions.')
  }
  return {
    width,
    height,
    byteLength: bytes.length,
    dataUrl: `data:image/png;base64,${bytes.toString('base64')}`
  }
}
