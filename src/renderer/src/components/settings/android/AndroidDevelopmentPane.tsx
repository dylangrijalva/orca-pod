import { useState } from 'react'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

export function AndroidDevelopmentPane({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const enabled = settings.composePreviewEnabled === true
  const autoRefresh = settings.composePreviewAutoRefresh !== false
  const api = window.api.composePreview
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  async function action(run: () => Promise<string | void>): Promise<void> {
    setStatus('')
    setPending(true)
    try {
      setStatus((await run()) || '')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
    }
    setPending(false)
  }
  return (
    <>
      <SettingsGroup
        id="android-compose-preview"
        title={t('android.compose.title', 'Jetpack Compose')}
      >
        <SettingsSwitchRow
          label={t('android.compose.enable', 'Enable Jetpack Compose previews')}
          description={t(
            'android.compose.enableDetail',
            'Render previews from a local Android project in the Kotlin editor. Each project needs your approval to run Gradle.'
          )}
          checked={enabled}
          onChange={() => {
            setStatus('')
            void updateSettings({ composePreviewEnabled: !enabled })
          }}
        />
        <SettingsSwitchRow
          label={t('android.compose.autoRefresh', 'Automatically refresh on saved changes')}
          description={t(
            'android.compose.autoRefreshDetail',
            'Rebuild while a trusted project’s preview is open.'
          )}
          disabled={!enabled}
          checked={autoRefresh}
          onChange={() => void updateSettings({ composePreviewAutoRefresh: !autoRefresh })}
        />
      </SettingsGroup>
      <SettingsGroup
        id="android-preview-tooling"
        title={t('android.compose.tools', 'Android tooling')}
      >
        <SettingsRow
          label={t('android.compose.cli', 'Android CLI executable')}
          description={
            <span className="break-all">
              {settings.androidCliPath ||
                t('android.compose.detect', 'Auto-detect on this computer')}
            </span>
          }
          control={
            <div className="flex gap-2">
              {settings.androidCliPath && api ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!enabled || pending}
                  onClick={() => void action(() => api.resetExecutable())}
                >
                  {t('android.compose.reset', 'Auto-detect')}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                disabled={!enabled || pending || !api}
                onClick={() => api && void action(() => api.chooseExecutable())}
              >
                {t('android.compose.browse', 'Browse…')}
              </Button>
            </div>
          }
        />
        <SettingsRow
          label={t('android.compose.sdk', 'Android SDK')}
          description={
            <span className="break-all">
              {settings.androidSdkPath ||
                t('android.compose.sdkAuto', 'Use the Android SDK detected on this computer.')}
            </span>
          }
          control={
            <div className="flex gap-2">
              {settings.androidSdkPath ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void updateSettings({ androidSdkPath: null })}
                >
                  {t('android.compose.reset', 'Auto-detect')}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  void action(async () => {
                    const path = await window.api.shell.pickDirectory({
                      defaultPath: settings.androidSdkPath ?? undefined
                    })
                    if (path) {
                      await updateSettings({ androidSdkPath: path })
                    }
                  })
                }
              >
                {t('android.compose.browse', 'Browse…')}
              </Button>
            </div>
          }
        />
        <SettingsRow
          label={t('android.compose.capability', 'Headless preview support')}
          description={t(
            'android.compose.capabilityDetail',
            'Check the installed CLI version and commands. Google’s CLI may collect usage data.'
          )}
          control={
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  openAppHttpLink('https://developer.android.com/tools/agents/android-cli')
                }
              >
                {t('android.compose.setupGuide', 'Setup guide')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!enabled || pending || !api}
                onClick={() => api && void action(() => api.checkSetup())}
              >
                {t('android.compose.check', 'Check setup')}
              </Button>
            </div>
          }
        />
        {status && enabled ? (
          <p role="status" className="break-words py-2 text-sm">
            {status}
          </p>
        ) : null}
      </SettingsGroup>
    </>
  )
}
