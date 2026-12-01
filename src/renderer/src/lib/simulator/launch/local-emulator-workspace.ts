import type { AppState } from '@/store/types'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { resolveOwner } from '@/lib/workspace/ownership/resolve-owner'

export function selectLocalEmulatorWorkspace(state: AppState): string | null {
  const workspaceId = state.activeWorktreeId
  if (
    !workspaceId ||
    state.settings?.mobileEmulatorEnabled === false ||
    isPairedWebClientWindow()
  ) {
    return null
  }
  const owner = resolveOwner(state, { workspaceId })
  return owner.kind === 'resolved' &&
    owner.owner.endpoint.kind === 'self' &&
    owner.owner.at === 'local'
    ? workspaceId
    : null
}
