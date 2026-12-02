import { useEffect, useState } from 'react'
import type {
  ComposePreviewApi,
  ComposePreviewSource,
  ComposePreviewTarget
} from '../../../../../shared/compose-preview'
import { inspectComposeSource } from './inspect-compose-source'
import { affectsComposePreview } from './compose-preview-inputs'

export function useComposeSource(
  api: ComposePreviewApi | undefined,
  source: ComposePreviewSource,
  buffer: string,
  dirty: boolean,
  trustRevision: number,
  restoredTarget?: ComposePreviewTarget | null
) {
  const [inputRevision, setInputRevision] = useState(0)
  const [inspection, setInspection] = useState<{
    source: ComposePreviewSource
    buffer: string
    inputRevision: number
    trustRevision: number
    target: ComposePreviewTarget | null
    knownTarget: ComposePreviewTarget | null
    error?: string
  } | null>(() =>
    restoredTarget
      ? {
          source,
          buffer,
          // Never counts as checked: actions wait for a fresh inspection.
          inputRevision: -1,
          trustRevision,
          target: null,
          knownTarget: restoredTarget
        }
      : null
  )
  const watched = (dirty || buffer.includes('@')) && buffer.length <= 1024 * 1024
  const candidate = api !== undefined && watched
  const projectRoot =
    inspection?.source === source ? inspection.knownTarget?.projectRoot : undefined
  useEffect(() => {
    if (!watched) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = window.api.fs.onFsChanged((payload) => {
      if (affectsComposePreview(payload, source.sourcePath, projectRoot)) {
        clearTimeout(timer)
        timer = setTimeout(() => setInputRevision((n) => n + 1), 100)
      }
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [watched, projectRoot, source.sourcePath])

  useEffect(() => {
    if (!api) {
      // Keep the last inspection so an inactive view still shows its previews.
      return
    }
    if (!candidate) {
      setInspection(null)
      return
    }
    const controller = new AbortController()
    const publish = (target: ComposePreviewTarget | null, error?: string): void => {
      if (!controller.signal.aborted) {
        setInspection((previous) => ({
          source,
          buffer,
          inputRevision,
          trustRevision,
          target,
          error,
          knownTarget:
            target ??
            ((dirty || error) && previous?.source === source ? previous.knownTarget : null)
        }))
      }
    }
    const timer = setTimeout(() => {
      async function inspect(): Promise<void> {
        if (controller.signal.aborted || !api) {
          return
        }
        try {
          publish(
            buffer.includes('@')
              ? await inspectComposeSource(api, { ...source, buffer }, controller.signal)
              : null
          )
        } catch (err) {
          publish(null, err instanceof Error ? err.message : String(err))
        }
      }
      void inspect()
    }, 90)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [api, buffer, candidate, dirty, inputRevision, source, trustRevision])

  const known = (candidate || !api) && inspection?.source === source ? inspection : null
  const checked =
    known?.buffer === buffer &&
    known.inputRevision === inputRevision &&
    known.trustRevision === trustRevision
  return {
    knownTarget: known?.knownTarget ?? null,
    target: checked ? known.target : null,
    diagnostic: checked ? known.error : undefined,
    inputRevision
  }
}
