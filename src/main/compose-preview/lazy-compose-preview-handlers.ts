import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { Store } from '../persistence/loading-store/store'
import { registerLazyIpcHandleGroup } from '../ipc/lazy-ipc-handle-group'

let shutdown: (() => Promise<void>) | undefined
let quitting = false

export async function stopComposePreviewsForQuit(): Promise<void> {
  quitting = true
  await shutdown?.()
}

export function registerLazyComposePreviewHandlers(
  store: Store,
  runtime: OrcaRuntimeService
): void {
  registerLazyIpcHandleGroup(
    [
      'composePreview:list',
      'composePreview:inspect',
      'composePreview:trust',
      'composePreview:render',
      'composePreview:cancel',
      'composePreview:checkSetup',
      'composePreview:chooseExecutable',
      'composePreview:resetExecutable'
    ],
    async (ipc) => {
      const { registerComposePreviewHandlers } = await import('./compose-preview-handlers')
      if (quitting) {
        throw new Error('Orca is closing.')
      }
      shutdown = registerComposePreviewHandlers(ipc, store, runtime)
    }
  )
}
