import { useEffect, useRef, useState } from 'react'
import type {
  ComposePreviewApi,
  ComposePreviewResult,
  ComposePreviewSource
} from '../../../../../shared/compose-preview'

import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

type RenderAttempt = {
  scope: string
  inputRevision: number
  saved: string
  request: number
}
type Snapshot = RenderAttempt & {
  result: ComposePreviewResult
  finishedAt: number
}

export function useComposeRender({
  api,
  source,
  scope,
  visible,
  request,
  inputRevision,
  saved,
  dirty,
  autoRefresh
}: {
  api: ComposePreviewApi | undefined
  source: ComposePreviewSource
  scope: string | null
  visible: boolean
  request: number
  inputRevision: number
  saved: string
  dirty: boolean
  autoRefresh: boolean
}) {
  const lastAttempt = useRef<RenderAttempt | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [error, setError] = useState<{ scope: string; message: string } | null>(null)
  const [pending, setPending] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const owned = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!api || !scope) {
      if (!api) {
        lastAttempt.current = null
      }
      setCancelled(false)
      setSnapshot(null)
      setPending(false)
      setError(null)
      return
    }
    if (!visible) {
      setPending(false)
      return
    }
    const previous = lastAttempt.current
    const explicit = request > 0 && previous?.request !== request
    const changed =
      previous?.scope === scope &&
      (previous.inputRevision !== inputRevision || previous.saved !== saved)
    if (!explicit && (!autoRefresh || dirty || !changed)) {
      setPending(false)
      return
    }
    const requestId = createNonSecureContextUuid()
    const attempt = { scope, inputRevision, saved, request }
    let current = true
    let running = false
    const timer = setTimeout(
      () => {
        running = true
        lastAttempt.current = attempt
        setPending(true)
        setError(null)
        setCancelled(false)
        void api
          .render({ ...source, requestId })
          .then((result) => {
            if (current) {
              setSnapshot({ ...attempt, result, finishedAt: Date.now() })
            }
          })
          .catch((err: unknown) => {
            if (current) {
              setError({ scope, message: err instanceof Error ? err.message : String(err) })
            }
          })
          .finally(() => {
            running = false
            if (current) {
              setPending(false)
            }
          })
      },
      explicit ? 0 : 750
    )
    const cancel = (): void => {
      current = false
      clearTimeout(timer)
      if (running) {
        void api.cancel({ requestId }).catch(() => undefined)
      }
      running = false
    }
    owned.current = () => {
      cancel()
      setPending(false)
      setCancelled(true)
    }
    return () => {
      cancel()
      owned.current = null
    }
  }, [api, autoRefresh, dirty, inputRevision, request, saved, scope, source, visible])

  const matching = snapshot?.scope === scope ? snapshot : null
  return {
    snapshot: matching,
    pending,
    cancelled,
    cancel: () => owned.current?.(),
    error: error?.scope === scope ? error.message : null,
    stale:
      !!matching &&
      (dirty || matching.saved !== saved || matching.inputRevision !== inputRevision || !!error)
  }
}
