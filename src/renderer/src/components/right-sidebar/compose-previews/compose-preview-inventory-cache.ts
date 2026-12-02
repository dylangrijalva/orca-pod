import type { ComposePreviewInventory } from '../../../../../shared/compose-preview'
import { affectsComposePreview } from '../../editor/compose-preview/compose-preview-inputs'

type CachedInventory = { inventory: ComposePreviewInventory; stale: boolean; stop: () => void }

const MAX_CACHED_WORKSPACES = 20
const cache = new Map<string, CachedInventory>()

export function buildComposeInventoryKey(worktreeId: string, root: string): string {
  return JSON.stringify([worktreeId, root])
}

export function readComposeInventory(
  key: string
): { inventory: ComposePreviewInventory; stale: boolean } | undefined {
  const entry = cache.get(key)
  return entry && { inventory: entry.inventory, stale: entry.stale }
}

/** Keeps a workspace's list across panel switches; input changes mark it stale, even while unmounted. */
export function storeComposeInventory(
  key: string,
  root: string,
  inventory: ComposePreviewInventory
): void {
  cache.get(key)?.stop()
  cache.delete(key)
  const entry: CachedInventory = { inventory, stale: false, stop: () => {} }
  entry.stop = window.api.fs.onFsChanged((payload) => {
    if (affectsComposePreview(payload, root, root)) {
      entry.stale = true
    }
  })
  cache.set(key, entry)
  if (cache.size > MAX_CACHED_WORKSPACES) {
    const oldest = cache.keys().next()
    if (!oldest.done) {
      cache.get(oldest.value)?.stop()
      cache.delete(oldest.value)
    }
  }
}
