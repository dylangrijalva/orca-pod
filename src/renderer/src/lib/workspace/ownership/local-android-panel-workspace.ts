import type { AppState } from '@/store/types'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { resolveOwner } from '@/lib/workspace/ownership/resolve-owner'

function localDesktopWorkspace(state: AppState): string | null {
  const workspaceId = state.activeWorktreeId
  if (!workspaceId || isPairedWebClientWindow()) {
    return null
  }
  const owner = resolveOwner(state, { workspaceId })
  return owner.kind === 'resolved' &&
    owner.owner.endpoint.kind === 'self' &&
    owner.owner.at === 'local'
    ? workspaceId
    : null
}

export function selectLocalEmulatorWorkspace(state: AppState): string | null {
  return state.settings?.mobileEmulatorEnabled === false ? null : localDesktopWorkspace(state)
}

export function selectComposePreviewWorkspace(state: AppState): string | null {
  return state.settings?.composePreviewEnabled && globalThis.window?.api?.composePreview
    ? localDesktopWorkspace(state)
    : null
}
