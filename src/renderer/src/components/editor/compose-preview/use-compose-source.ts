import { useEffect, useRef, useState } from 'react'
import type {
  ComposePreviewApi,
  ComposePreviewSource,
  ComposePreviewTarget
} from '../../../../../shared/compose-preview'
import { affectsComposePreview } from './compose-preview-inputs'

export function useComposeSource(
  api: ComposePreviewApi | undefined,
  source: ComposePreviewSource,
  buffer: string,
  trustRevision: number
) {
  const inspecting = useRef<Promise<void> | null>(null)
  const [inputRevision, setInputRevision] = useState(0)
  const [inspection, setInspection] = useState<{
    source: ComposePreviewSource
    buffer: string
    inputRevision: number
    trustRevision: number
    target: ComposePreviewTarget | null
    error?: string
  } | null>(null)
  const candidate = api !== undefined && buffer.includes('@') && buffer.length <= 1024 * 1024
  const projectRoot = inspection?.source === source ? inspection.target?.projectRoot : undefined
  useEffect(() => {
    if (!candidate) {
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
  }, [candidate, projectRoot, source.sourcePath])

  useEffect(() => {
    if (!api || !candidate) {
      setInspection(null)
      return
    }
    let current = true
    const publish = (target: ComposePreviewTarget | null, error?: string): void => {
      if (current) {
        setInspection({ source, buffer, inputRevision, trustRevision, target, error })
      }
    }
    const timer = setTimeout(() => {
      async function inspect(): Promise<void> {
        if (!current || !api) {
          return
        }
        try {
          publish(await api.inspect({ ...source, buffer }))
        } catch (err) {
          publish(null, err instanceof Error ? err.message : String(err))
        }
      }
      const task = (inspecting.current ?? Promise.resolve()).then(inspect)
      inspecting.current = task
      void task.finally(() => {
        if (inspecting.current === task) {
          inspecting.current = null
        }
      })
    }, 90)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [api, buffer, candidate, inputRevision, source, trustRevision])

  const known = candidate && inspection?.source === source ? inspection : null
  const checked =
    known?.buffer === buffer &&
    known.inputRevision === inputRevision &&
    known.trustRevision === trustRevision
  return {
    knownTarget: known?.target ?? null,
    target: checked ? known.target : null,
    diagnostic: checked ? known.error : undefined,
    inputRevision
  }
}
