import {
  isComposePreviewSourcePath,
  type ComposePreviewApi,
  type ComposePreviewInventory
} from '../../../../../shared/compose-preview'
import { resolveRuntimePath } from '../../../../../shared/file-access/cross-platform-path'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { inspectComposeSource } from '../../editor/compose-preview/inspect-compose-source'

// A renderer/preload reload can leave the previous Electron main process serving this window.
const hostsWithoutList = new WeakSet<ComposePreviewApi>()

export async function loadComposePreviewInventory(
  api: ComposePreviewApi,
  worktreeId: string,
  root: string,
  signal: AbortSignal
): Promise<ComposePreviewInventory> {
  const requestId = createNonSecureContextUuid()
  if (typeof api.list === 'function' && !hostsWithoutList.has(api)) {
    const cancel = () => void api.cancel({ requestId }).catch(() => undefined)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      signal.throwIfAborted()
      return await api.list({ worktreeId, requestId })
    } catch (error) {
      if (!String(error).endsWith("No handler registered for 'composePreview:list'")) {
        throw error
      }
      hostsWithoutList.add(api)
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }

  signal.throwIfAborted()
  const fs = window.api.fs
  const cancelList = () =>
    void fs.cancelListFiles({ requestToken: requestId }).catch(() => undefined)
  signal.addEventListener('abort', cancelList, { once: true })
  let paths: string[]
  try {
    paths = await fs.listFiles({
      rootPath: root,
      requestToken: requestId,
      includeIgnored: false,
      followSymlinks: false,
      nameFilter: '.kt'
    })
  } finally {
    signal.removeEventListener('abort', cancelList)
  }

  const inventory: ComposePreviewInventory = { files: [], skippedFiles: 0 }
  for (const relativePath of paths.filter(isComposePreviewSourcePath).sort()) {
    signal.throwIfAborted()
    try {
      const target = await inspectComposeSource(
        api,
        { worktreeId, sourcePath: resolveRuntimePath(root, relativePath) },
        signal
      )
      if (target) {
        inventory.files.push({ relativePath, declarations: target.declarations })
      }
    } catch (error) {
      signal.throwIfAborted()
      // A missing inspection handler or a disabled feature affects the entire workspace.
      if (
        /No handler registered|Enable Compose previews|require a native local Android workspace|require the main Orca window/.test(
          String(error)
        )
      ) {
        throw error
      }
      inventory.skippedFiles++
    }
  }
  return inventory
}
