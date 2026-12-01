import { lstat, realpath } from 'node:fs/promises'
import {
  isDescendantOrEqualExact,
  isPathAbsentError
} from '../filesystem/local-file-io/filesystem-path-containment'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'

export const sourceByteLimit = 512 * 1024

export function containsProjectPath(root: string, candidate: string): boolean {
  return isDescendantOrEqualExact(candidate, root)
}

export const isMissing = isPathAbsentError

export async function readProjectFile(root: string, path: string): Promise<string | null> {
  return (await readProjectBytes(root, path, sourceByteLimit))?.toString('utf8') ?? null
}

export async function readProjectBytes(
  root: string,
  path: string,
  limit: number
): Promise<Buffer | null> {
  let canonical: string
  try {
    canonical = await realpath(path)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
  if (!containsProjectPath(root, canonical) || canonical !== path) {
    throw new Error('Compose previews support regular files within the local project.')
  }
  const { handle, stats } = await openLocalRegularFile(canonical)
  try {
    const identity = await lstat(path)
    if (
      !identity.isFile() ||
      stats.dev !== identity.dev ||
      stats.ino !== identity.ino ||
      (await realpath(path)) !== canonical
    ) {
      throw new Error('A Compose project file changed while it was being opened. Retry.')
    }
    if (stats.size > limit) {
      throw new Error(`A Compose project file exceeds the ${limit}-byte source index limit.`)
    }
    return await readLocalFileBounded(handle, limit, stats.size)
  } finally {
    await handle.close()
  }
}
