import { useEffect, useRef } from 'react'
import type {
  ComposePreviewResult,
  ComposePreviewTarget
} from '../../../../../shared/compose-preview'
import { affectsComposePreview } from './compose-preview-inputs'

export type ComposeRenderAttempt = {
  scope: string
  inputRevision: number
  saved: string
  request: number
}
export type ComposeRenderSnapshot = ComposeRenderAttempt & {
  result: ComposePreviewResult
  finishedAt: number
}
export type ComposeRenderOutcome =
  | { result: ComposePreviewResult; finishedAt: number }
  | { error: string }
  | { cancelled: true }
export type ComposePreviewView = {
  ratio: number
  variant: string | undefined
  knownTarget: ComposePreviewTarget | null
  attempt: ComposeRenderAttempt | null
  snapshot: ComposeRenderSnapshot | null
  error: { scope: string; message: string } | null
}
type ParkedView = ComposePreviewView & { inputsChanged: boolean; stop: () => void }

// Snapshots hold rendered PNG data URLs, so keep only the most recently left views.
const MAX_PARKED_VIEWS = 50
const parked = new Map<string, ParkedView>()

export function buildComposePreviewViewKey(viewId: string, fileKey: string): string {
  return `${viewId}\u0000${fileKey}`
}

/** Keeps a view's state across unmounts, watching its inputs so a stale render is not shown as current. */
export function parkComposePreviewView(
  key: string,
  view: ComposePreviewView,
  sourcePath: string
): void {
  parked.get(key)?.stop()
  parked.delete(key)
  const entry: ParkedView = { ...view, inputsChanged: false, stop: () => {} }
  if (view.snapshot || view.attempt) {
    const projectRoot = view.knownTarget?.projectRoot
    entry.stop = window.api.fs.onFsChanged((payload) => {
      if (affectsComposePreview(payload, sourcePath, projectRoot)) {
        entry.inputsChanged = true
        entry.stop()
      }
    })
  }
  parked.set(key, entry)
  if (parked.size > MAX_PARKED_VIEWS) {
    const oldest = parked.keys().next()
    if (!oldest.done) {
      parked.get(oldest.value)?.stop()
      parked.delete(oldest.value)
    }
  }
}

/** Parks the view's latest committed state when it unmounts. */
export function useParkComposePreviewView(
  key: string,
  sourcePath: string,
  view: () => ComposePreviewView
): void {
  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
  })
  useEffect(
    () => () => parkComposePreviewView(key, latest.current(), sourcePath),
    [key, sourcePath]
  )
}

/** Rebases render bookkeeping onto a fresh mount: input revision 0, or -1 when inputs changed while away. */
export function restoreComposePreviewView(key: string): ComposePreviewView | undefined {
  const entry = parked.get(key)
  if (!entry) {
    return undefined
  }
  const inputRevision = entry.inputsChanged ? -1 : 0
  return {
    ratio: entry.ratio,
    variant: entry.variant,
    knownTarget: entry.knownTarget,
    attempt: entry.attempt && { ...entry.attempt, inputRevision, request: 0 },
    snapshot: entry.snapshot && { ...entry.snapshot, inputRevision, request: 0 },
    error: entry.error
  }
}

/** Stores the outcome of a render that finished after its view was left. */
export function recordParkedComposeRender(
  key: string,
  attempt: ComposeRenderAttempt,
  outcome: ComposeRenderOutcome
): void {
  const entry = parked.get(key)
  if (entry?.attempt?.scope !== attempt.scope || entry.attempt.saved !== attempt.saved) {
    return
  }
  if ('result' in outcome) {
    entry.snapshot = { ...attempt, result: outcome.result, finishedAt: outcome.finishedAt }
    entry.error = null
  } else if ('error' in outcome) {
    entry.error = { scope: attempt.scope, message: outcome.error }
  }
}
