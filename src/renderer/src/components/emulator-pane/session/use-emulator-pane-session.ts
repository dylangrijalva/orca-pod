import { restoreSidebarDevice } from './android-sidebar-preference'
import { useConfiguredDefaultEmulatorUdid } from './use-configured-default-emulator-udid'
import { supportsEmulatorOpeningPreferences } from '@/lib/simulator/launch/emulator-opening-preferences-capability'
import { useCallback, useEffect, useRef } from 'react'
import { emulatorRuntimeTarget } from '@/lib/simulator/runtime/emulator-runtime-target'
import {
  assertEmulatorDeviceShownHere,
  attachEmulatorOnRuntime
} from '@/lib/simulator/runtime/emulator-runtime-attach'
import { useAppStore } from '@/store/index'
import type { EmulatorPaneAttachResult, UseEmulatorPaneSessionArgs } from './emulator-pane-types'
import { useEmulatorPaneSessionEvents } from './use-emulator-pane-session-events'
import { shutdownManagedSimulatorIfNoPane } from '@/lib/simulator/tabs/simulator-pane-shutdown-scheduler'
import { useEmulatorPaneManualLaunchEvents } from './use-emulator-pane-manual-launch-events'
import { buildEmulatorPaneSessionView } from './emulator-pane-session-view'
import { attachWithAvdFallback } from './emulator-attach-target'
import { useEmulatorPaneLifecycle } from './use-emulator-pane-lifecycle'
import { useEmulatorPaneShutdown } from './use-emulator-pane-shutdown'
import { emulatorStartErrorText, noEmulatorDevicesError } from './emulator-pane-error-copy'
import {
  SIMULATOR_DEFAULT_TAB_LABEL,
  formatSimulatorTabLabel
} from '@/lib/simulator/tabs/simulator-tab-label'
import { useTranslate } from '@/i18n/use-translate'
import { useEmulatorPaneConnection } from './use-emulator-pane-connection'

export function useEmulatorPaneSession({
  worktreeId,
  tabId,
  autoAttachOnMount,
  androidSidebar = false
}: UseEmulatorPaneSessionArgs) {
  const t = useTranslate()
  const configuredDefault = useConfiguredDefaultEmulatorUdid(worktreeId)
  const configuredDefaultUdid = androidSidebar ? null : configuredDefault
  const attachRequestRef = useRef(0)
  const {
    controls,
    selectedUdid,
    setSelectedUdid,
    session,
    setSession,
    loading,
    setLoading,
    error,
    setError,
    streamKey,
    setStreamKey,
    mountedRef,
    liveTargetRef,
    devices,
    refreshDevices,
    deviceRefreshErrorRef,
    markDeviceBooted,
    suppressAutoAttachRef,
    applySession,
    clearSessionAfterShutdown,
    selectionRequired,
    setSelectionRequired,
    markStreamLost
  } = useEmulatorPaneConnection(worktreeId, tabId, androidSidebar, configuredDefaultUdid)
  const { resetVisualOrientation } = controls

  const attach = useCallback(
    async (deviceTarget?: string, automatic = false) => {
      if (loading) {
        return
      }
      const request = ++attachRequestRef.current
      suppressAutoAttachRef.current = androidSidebar
      setSelectionRequired(null)
      setLoading(true)
      setError(null)
      if (tabId) {
        useAppStore.getState().setTabLabel(tabId, 'Starting…')
      }
      let requestedTarget: string | undefined
      try {
        let list = devices
        if (list.length === 0) {
          list = (await refreshDevices()) ?? []
        }
        if (list.length === 0 && deviceRefreshErrorRef.current) {
          throw deviceRefreshErrorRef.current
        }
        const runtimeTarget = emulatorRuntimeTarget(worktreeId)
        const supportsPreferences = await supportsEmulatorOpeningPreferences(runtimeTarget)
        if (request !== attachRequestRef.current) {
          return
        }
        if (!supportsPreferences && list.length === 0 && !deviceTarget && !configuredDefaultUdid) {
          throw noEmulatorDevicesError()
        }
        let target =
          deviceTarget ||
          (!automatic ? (selectedUdid ?? configuredDefaultUdid ?? undefined) : undefined)
        if (androidSidebar && automatic) {
          const restored = await restoreSidebarDevice(worktreeId, list)
          if (
            !mountedRef.current ||
            request !== attachRequestRef.current ||
            liveTargetRef.current
          ) {
            return
          }
          setSelectedUdid(restored?.udid ?? null)
          if (
            !restored?.instanceId ||
            restored.isAvailable === false ||
            restored.state !== 'Booted'
          ) {
            return
          }
          target = restored.instanceId
        }
        if (androidSidebar && !target) {
          return
        }
        requestedTarget = target
        assertEmulatorDeviceShownHere(runtimeTarget, list, target)
        if (target) {
          setSelectedUdid(list.find((row) => row.instanceId === target)?.udid ?? target)
        }
        if (target !== liveTargetRef.current) {
          setSession(null)
          setStreamKey(null)
          liveTargetRef.current = null
          resetVisualOrientation()
        }
        const res = await attachWithAvdFallback(list, target, setSelectedUdid, (device) =>
          attachEmulatorOnRuntime<EmulatorPaneAttachResult>(
            worktreeId,
            {
              ...(device ? { device } : {}),
              ...(androidSidebar
                ? { backend: 'android', sidebar: true, ...(automatic ? { restoreOnly: true } : {}) }
                : {}),
              ...(supportsPreferences ? { userInitiated: true } : {}),
              focus: false
            },
            runtimeTarget
          )
        )
        if (request !== attachRequestRef.current) {
          return
        }
        if (!mountedRef.current) {
          // Attach may finish after unmount cleanup ran before the session was registered.
          if (!androidSidebar) {
            await shutdownManagedSimulatorIfNoPane(worktreeId, tabId)
          }
          return
        }
        if (androidSidebar && automatic && !res.attached) {
          return
        }
        if (res.selectionRequired) {
          suppressAutoAttachRef.current = true
          setSelectionRequired(res.selectionRequired)
          setSelectedUdid(null)
          if (tabId) {
            useAppStore.getState().setTabLabel(tabId, SIMULATOR_DEFAULT_TAB_LABEL)
          }
          return
        }
        const attached = !!res?.attached
        const bootedTarget = res?.info?.deviceUdid || res?.info?.device || target
        const nextList = attached ? markDeviceBooted(list, bootedTarget) : list
        applySession(res?.info, attached, nextList)
        if (attached) {
          void refreshDevices(bootedTarget)
        }
      } catch (e: unknown) {
        if (request !== attachRequestRef.current) {
          return
        }
        if (requestedTarget && liveTargetRef.current === requestedTarget) {
          return
        }
        // Prevent mount auto-attach from erasing actionable setup errors.
        suppressAutoAttachRef.current = true
        setError(emulatorStartErrorText(e))
        // A refused device leaves the live one on screen, so selection and Shut down stay on it.
        setSelectedUdid((selected) => liveTargetRef.current ?? selected)
        if (tabId) {
          const label = liveTargetRef.current ? session?.info?.displayName : undefined
          useAppStore.getState().setTabLabel(tabId, label ?? SIMULATOR_DEFAULT_TAB_LABEL)
        }
      } finally {
        if (mountedRef.current && request === attachRequestRef.current) {
          setLoading(false)
        }
      }
    },
    [
      androidSidebar,
      applySession,
      setLoading,
      liveTargetRef,
      setSelectedUdid,
      setError,
      setSelectionRequired,
      suppressAutoAttachRef,
      setSession,
      setStreamKey,
      mountedRef,
      deviceRefreshErrorRef,
      markDeviceBooted,
      configuredDefaultUdid,
      devices,
      loading,
      refreshDevices,
      resetVisualOrientation,
      selectedUdid,
      session,
      tabId,
      worktreeId
    ]
  )

  if (!selectedUdid && configuredDefaultUdid) {
    setSelectedUdid(configuredDefaultUdid)
  }

  const shutdown = useEmulatorPaneShutdown({
    loading,
    mountedRef,
    refreshDevices,
    setError,
    setLoading,
    tabId,
    worktreeId
  })

  useEmulatorPaneLifecycle({ mountedRef, refreshDevices, tabId, worktreeId, androidSidebar })

  useEffect(() => {
    if (!autoAttachOnMount || session || loading || suppressAutoAttachRef.current) {
      return
    }
    void attach(undefined, true)
  }, [attach, autoAttachOnMount, loading, session, suppressAutoAttachRef])

  useEmulatorPaneSessionEvents({
    worktreeId,
    applySession,
    refreshDevices,
    clearSessionAfterShutdown
  })

  useEmulatorPaneManualLaunchEvents({
    worktreeId,
    tabId,
    session,
    mountedRef,
    setLoading,
    setError
  })

  const view = buildEmulatorPaneSessionView({ devices, selectedUdid, session })

  return {
    ...view,
    devices,
    selectedUdid,
    setSelectedUdid,
    loading,
    error,
    selectionRequired,
    refreshDevices,
    setError,
    targetInstanceId: session?.info?.instanceId,
    attach,
    markStreamLost,
    shutdown,
    ...controls,
    displayName: formatSimulatorTabLabel(view.displayName, t),
    streamKey: streamKey ?? undefined
  }
}
