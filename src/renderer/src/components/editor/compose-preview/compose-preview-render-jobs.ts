import type { ComposePreviewApi, ComposePreviewSource } from '../../../../../shared/compose-preview'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  recordParkedComposeRender,
  type ComposeRenderAttempt,
  type ComposeRenderOutcome
} from './compose-preview-view-cache'

export type ComposeRenderJob = {
  attempt: ComposeRenderAttempt
  outcome?: ComposeRenderOutcome
  listeners: Set<(outcome: ComposeRenderOutcome) => void>
  cancel: () => void
}

// Renders belong to their view, not its mount, so switching tabs does not cancel them.
const jobs = new Map<string, ComposeRenderJob>()

export function runningComposeRender(viewKey: string): ComposeRenderJob | undefined {
  return jobs.get(viewKey)
}

/** Starts a view's render, cancelling only that view's previous one. */
export function startComposeRender(
  viewKey: string,
  api: ComposePreviewApi,
  source: ComposePreviewSource,
  attempt: ComposeRenderAttempt
): ComposeRenderJob {
  const previous = jobs.get(viewKey)
  if (previous) {
    // Superseded, not cancelled by the user: its view should not report it.
    previous.listeners.clear()
    previous.cancel()
  }
  const requestId = createNonSecureContextUuid()
  const job: ComposeRenderJob = {
    attempt,
    listeners: new Set(),
    cancel: () => {
      if (!job.outcome) {
        void api.cancel({ requestId }).catch(() => undefined)
        settle({ cancelled: true })
      }
    }
  }
  function settle(outcome: ComposeRenderOutcome): void {
    if (job.outcome) {
      return
    }
    job.outcome = outcome
    if (jobs.get(viewKey) === job) {
      jobs.delete(viewKey)
    }
    if (job.listeners.size === 0) {
      recordParkedComposeRender(viewKey, attempt, outcome)
    }
    for (const listener of job.listeners) {
      listener(outcome)
    }
  }
  jobs.set(viewKey, job)
  api.render({ ...source, requestId }).then(
    (result) => settle({ result, finishedAt: Date.now() }),
    (err: unknown) => settle({ error: err instanceof Error ? err.message : String(err) })
  )
  return job
}
