import { COMPOSE_PREVIEW_TRUSTED_PROJECT_LIMIT } from '../../shared/compose-preview'
import type { Store } from '../persistence/loading-store/store'

export function isComposePreviewProjectTrusted(store: Store, key: string): boolean {
  return store.getSettings().composePreviewTrustedProjects?.includes(key) === true
}

export async function trustComposePreviewProject(store: Store, key: string): Promise<void> {
  const trusted = (store.getSettings().composePreviewTrustedProjects ?? []).filter((k) => k !== key)
  // Oldest approvals fall off so the persisted list stays bounded.
  await store.updateSettingsAndFlush({
    composePreviewTrustedProjects: [...trusted, key].slice(-COMPOSE_PREVIEW_TRUSTED_PROJECT_LIMIT)
  })
}
