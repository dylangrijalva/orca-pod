import { join } from 'node:path'
import type { ComposePreviewInventory } from '../../shared/compose-preview'
import { isMissing } from './project-files'
import { resolveComposeSource } from './source-model'

export async function listComposePreviewFiles(
  root: string,
  paths: string[],
  signal: AbortSignal
): Promise<ComposePreviewInventory> {
  const files: ComposePreviewInventory['files'] = []
  let skippedFiles = 0
  for (const relativePath of paths.sort()) {
    signal.throwIfAborted()
    try {
      const target = await resolveComposeSource(
        root,
        join(root, relativePath),
        undefined,
        undefined,
        signal
      )
      if (target) {
        files.push({
          relativePath,
          declarations: target.declarations.map(({ name, selector, line }) => ({
            name,
            selector,
            line
          }))
        })
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!isMissing(error)) {
        skippedFiles++
      }
    }
  }
  signal.throwIfAborted()
  return { files, skippedFiles }
}
