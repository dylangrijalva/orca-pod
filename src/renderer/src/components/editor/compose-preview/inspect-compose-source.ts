import type { ComposePreviewApi, ComposePreviewSource } from '../../../../../shared/compose-preview'

// The desktop inspect handler supersedes its previous call. Share its slot with older-host discovery.
let inspection: Promise<void> = Promise.resolve()

export function inspectComposeSource(
  api: ComposePreviewApi,
  source: ComposePreviewSource & { buffer?: string },
  signal: AbortSignal
) {
  const next = inspection.then(() => {
    signal.throwIfAborted()
    return api.inspect(source)
  })
  inspection = next.then(
    () => undefined,
    () => undefined
  )
  return next
}
