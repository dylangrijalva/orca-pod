import type { PersistedUIState } from '../../../../shared/orca-profiles/persisted-ui-state-types'
import type { AppState } from '../../store/types'

const sidebarFields = ['rightSidebarWidth', 'rightSidebarOpen', 'rightSidebarTab'] as const
type UnloadState = Pick<
  AppState,
  | 'activeView'
  | 'persistedUIReady'
  | 'persistedUIWriteBaseline'
  | 'persistedUIWriteInFlightCounts'
  | (typeof sidebarFields)[number]
>

export function buildUiUnloadPatch(state: UnloadState): Partial<PersistedUIState> {
  if (!state.persistedUIReady) {
    return {}
  }
  const patch: Partial<PersistedUIState> = { activeView: state.activeView }
  const baseline = state.persistedUIWriteBaseline
  if (baseline) {
    for (const field of sidebarFields) {
      // An in-flight write may still hold an earlier value, even after the user flips back.
      if (state[field] !== baseline[field] || state.persistedUIWriteInFlightCounts[field]) {
        Object.assign(patch, { [field]: state[field] })
      }
    }
  }
  return patch
}
