import { useEffect, useRef, useState } from 'react'
import type { ComposePreviewApi, ComposePreviewSource } from '../../../../../shared/compose-preview'
import {
  runningComposeRender,
  startComposeRender,
  type ComposeRenderJob
} from './compose-preview-render-jobs'
import type {
  ComposePreviewView,
  ComposeRenderAttempt,
  ComposeRenderSnapshot
} from './compose-preview-view-cache'

type TrackedJob = { job: ComposeRenderJob; attempt: ComposeRenderAttempt }

export function useComposeRender({
  viewKey,
  api,
  source,
  scope,
  visible,
  request,
  inputRevision,
  saved,
  dirty,
  autoRefresh,
  restored
}: {
  viewKey: string
  api: ComposePreviewApi | undefined
  source: ComposePreviewSource
  scope: string | null
  visible: boolean
  request: number
  inputRevision: number
  saved: string
  dirty: boolean
  autoRefresh: boolean
  restored?: Pick<ComposePreviewView, 'attempt' | 'snapshot' | 'error'>
}) {
  const [tracked, setTracked] = useState<TrackedJob | null>(() => {
    const job = runningComposeRender(viewKey)
    // A render left running by an earlier mount; its attempt is rebased like the restored one.
    return job
      ? { job, attempt: restored?.attempt ?? { ...job.attempt, inputRevision: -1, request: 0 } }
      : null
  })
  const lastAttempt = useRef<ComposeRenderAttempt | null>(
    restored?.attempt ?? tracked?.attempt ?? null
  )
  const [snapshot, setSnapshot] = useState<ComposeRenderSnapshot | null>(restored?.snapshot ?? null)
  const [error, setError] = useState(restored?.error ?? null)
  const [cancelled, setCancelled] = useState(false)

  useEffect(() => {
    if (!tracked) {
      return
    }
    const { job, attempt } = tracked
    const deliver = (outcome: NonNullable<ComposeRenderJob['outcome']>): void => {
      setTracked((current) => (current?.job === job ? null : current))
      if ('result' in outcome) {
        setSnapshot({ ...attempt, result: outcome.result, finishedAt: outcome.finishedAt })
      } else if ('error' in outcome) {
        setError({ scope: attempt.scope, message: outcome.error })
      } else {
        setCancelled(true)
      }
    }
    if (job.outcome) {
      deliver(job.outcome)
      return
    }
    job.listeners.add(deliver)
    return () => {
      job.listeners.delete(deliver)
    }
  }, [tracked])

  useEffect(() => {
    // Keep the snapshot while inactive or re-inspecting; `matching` hides it outside its scope.
    if (!api || !scope) {
      if (!api && lastAttempt.current) {
        // The next session numbers its requests from 1 again.
        lastAttempt.current = { ...lastAttempt.current, request: 0 }
      }
      setCancelled(false)
      return
    }
    if (!visible) {
      return
    }
    const previous = lastAttempt.current
    const explicit = request > 0 && previous?.request !== request
    // A newly opened file (or variant) renders once; later automatic renders follow saved changes.
    const first = previous?.scope !== scope
    const changed = !first && (previous.inputRevision !== inputRevision || previous.saved !== saved)
    if (!explicit && !first && (!autoRefresh || dirty || !changed)) {
      return
    }
    const attempt = { scope, inputRevision, saved, request }
    // Leaving the view clears only this debounce; a started render keeps running.
    const timer = setTimeout(
      () => {
        lastAttempt.current = attempt
        setError(null)
        setCancelled(false)
        setTracked({ job: startComposeRender(viewKey, api, source, attempt), attempt })
      },
      explicit ? 0 : 750
    )
    return () => clearTimeout(timer)
  }, [api, autoRefresh, dirty, inputRevision, request, saved, scope, source, viewKey, visible])

  const matching = snapshot?.scope === scope ? snapshot : null
  return {
    retained: () => ({ attempt: lastAttempt.current, snapshot, error }),
    snapshot: matching,
    pending: tracked !== null,
    cancelled,
    cancel: () => tracked?.job.cancel(),
    error: error?.scope === scope ? error.message : null,
    stale:
      !!matching &&
      (dirty || matching.saved !== saved || matching.inputRevision !== inputRevision || !!error)
  }
}
