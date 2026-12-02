import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  NEW_TAB_MENU_LAYOUT_SETTING,
  normalizeNewTabMenuLayout
} from '../../../shared/new-tab-menu/new-tab-menu-layout'

type LegacyTerminalScrollbackSettingsUpdate = Partial<GlobalSettings> & {
  terminalScrollbackBytes?: unknown
}

export function sanitizeRendererSettingsUpdate(
  args: Partial<GlobalSettings>
): Partial<GlobalSettings> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This legacy field is removed before the typed update is returned.
  const { terminalScrollbackBytes: _legacyScrollbackBytes, ...sanitizedArgs } =
    args as LegacyTerminalScrollbackSettingsUpdate
  void _legacyScrollbackBytes
  // Only the native executable picker may select a host command.
  delete sanitizedArgs.androidCliPath
  // Only main's native confirmation may approve a project to run its Gradle build.
  delete sanitizedArgs.composePreviewTrustedProjects
  for (const key of ['composePreviewEnabled', 'composePreviewAutoRefresh'] as const) {
    if (key in sanitizedArgs && typeof sanitizedArgs[key] !== 'boolean') {
      delete sanitizedArgs[key]
    }
  }
  // Plugin consent and enablement require main's reviewed-fingerprint handlers.
  // Account configuration must stop old writers and commit through the host account operation.
  delete sanitizedArgs.antigravityChatAuth
  delete sanitizedArgs.pluginConsents
  delete sanitizedArgs.disabledPlugins
  delete sanitizedArgs.pluginExternalHostGrants
  // Main-owned: the frozen Floating Workspace cohort and its one-shot stamp are written only on load.
  delete sanitizedArgs.floatingWorkspaceInSettings
  delete sanitizedArgs.floatingTerminalDefaultedForAllUsers
  // Telemetry identity, consent, and cohorts are main-owned.
  delete sanitizedArgs.telemetry
  if (
    'browserPasswordsFillRequiresReauth' in sanitizedArgs &&
    typeof sanitizedArgs.browserPasswordsFillRequiresReauth !== 'boolean'
  ) {
    delete sanitizedArgs.browserPasswordsFillRequiresReauth
  }
  for (const key of Object.values(NEW_TAB_MENU_LAYOUT_SETTING)) {
    if (key in sanitizedArgs) {
      sanitizedArgs[key] = normalizeNewTabMenuLayout(sanitizedArgs[key])
    }
  }
  return sanitizedArgs
}
