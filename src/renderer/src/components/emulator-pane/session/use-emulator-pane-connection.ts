import { useEmulatorDeviceInventory } from '../devices/use-emulator-device-inventory'
import type { EmulatorSelectionRequired } from '../../../../../shared/emulator/emulator-opening-preferences'
import { useCallback, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import {
  deviceLabel,
  simulatorPreviewStreamUrl,
  type EmulatorPaneSession
} from './emulator-pane-types'
import { markSimulatorDeviceShutdown } from '../devices/emulator-device-state'
import { useEmulatorPaneControls } from './use-emulator-pane-controls'
import {
  consumePrelaunchedSimulatorSession,
  isManualSimulatorLaunchPending
} from '@/lib/simulator/launch/simulator-launch-coordination'
import { buildPrelaunchedEmulatorSessionState } from './emulator-prelaunched-session'
import { SIMULATOR_DEFAULT_TAB_LABEL } from '@/lib/simulator/tabs/simulator-tab-label'

export function useEmulatorPaneConnection(
  worktreeId: string,
  tabId: string | undefined,
  androidSidebar: boolean,
  configuredDefaultUdid: string | null
) {
  // Consume the handoff only at mount; useRef(expr) would consume and discard later prelaunches on rerender.
  const [prelaunchedSession] = useState<EmulatorPaneSession['info'] | null>(() =>
    androidSidebar ? null : consumePrelaunchedSimulatorSession(worktreeId)
  )
  const prelaunchedState = buildPrelaunchedEmulatorSessionState(
    prelaunchedSession,
    configuredDefaultUdid
  )
  const [selectedUdid, setSelectedUdid] = useState<string | null>(prelaunchedState.selectedUdid)
  const [session, setSession] = useState<EmulatorPaneSession | null>(prelaunchedState.session)
  const [loading, setLoading] = useState(
    !androidSidebar && !prelaunchedState.session && isManualSimulatorLaunchPending(worktreeId)
  )
  const [selectionRequired, setSelectionRequired] = useState<EmulatorSelectionRequired | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [streamKey, setStreamKey] = useState<string | null>(prelaunchedState.streamKey)
  const mountedRef = useRef(true)
  const liveTargetRef = useRef<string | null>(prelaunchedState.liveTarget)
  const { devices, setDevices, refreshDevices, deviceRefreshErrorRef, markDeviceBooted } =
    useEmulatorDeviceInventory(worktreeId, mountedRef, setError, androidSidebar)
  const suppressAutoAttachRef = useRef(false)
  const refreshStreamKey = useCallback(() => setStreamKey(String(Date.now())), [])
  const controls = useEmulatorPaneControls(
    worktreeId,
    session?.info?.instanceId ?? session?.info?.deviceUdid ?? session?.info?.device,
    refreshStreamKey
  )

  const { resetVisualOrientation } = controls

  const applySession = useCallback(
    (info: EmulatorPaneSession['info'], attached = true, deviceRows = devices) => {
      if (!mountedRef.current) {
        return
      }
      const target = info?.deviceUdid || info?.device
      if (androidSidebar && info && !info.instanceId) {
        suppressAutoAttachRef.current = true
        setLoading(false)
        setSession(null)
        liveTargetRef.current = null
        setStreamKey(null)
        setSelectedUdid(null)
        return
      }
      const rows = attached ? markDeviceBooted(deviceRows, target) : deviceRows
      if (attached && target && target !== liveTargetRef.current) {
        resetVisualOrientation()
      }
      const row = rows.find((d) => d.udid === target || d.name === target)
      const displayName = row?.name || deviceLabel(info)
      const enriched = { ...info, displayName, state: attached ? 'Booted' : info?.state }
      setSession({ attached, info: enriched })
      liveTargetRef.current = attached ? target || null : null
      setLoading(false)
      if (attached) {
        setSelectionRequired(null)
        suppressAutoAttachRef.current = false
      }
      setError(null)
      if (attached && simulatorPreviewStreamUrl(enriched)) {
        setStreamKey(String(Date.now()))
      }
      if (info?.deviceUdid || info?.device) {
        setSelectedUdid(info.deviceUdid || info.device || null)
      }
      if (tabId) {
        useAppStore.getState().setTabLabel(tabId, displayName)
      }
    },
    [androidSidebar, devices, markDeviceBooted, resetVisualOrientation, tabId]
  )

  const clearSessionAfterShutdown = useCallback(
    (deviceTarget?: string | null) => {
      if (!mountedRef.current) {
        return
      }
      const target =
        deviceTarget || session?.info?.deviceUdid || session?.info?.device || selectedUdid
      if (
        deviceTarget &&
        liveTargetRef.current &&
        liveTargetRef.current !== deviceTarget &&
        session?.info?.instanceId !== deviceTarget
      ) {
        void refreshDevices()
        return
      }
      if (androidSidebar) {
        setSelectedUdid(session?.info?.avdName ?? null)
      } else {
        setDevices((current) => markSimulatorDeviceShutdown(current, target))
      }
      setSession(null)
      liveTargetRef.current = null
      suppressAutoAttachRef.current = true
      setStreamKey(null)
      resetVisualOrientation()
      setError(null)
      if (tabId) {
        const row = devices.find((device) => device.udid === target || device.name === target)
        useAppStore.getState().setTabLabel(tabId, row?.name || SIMULATOR_DEFAULT_TAB_LABEL)
      }
    },
    [
      androidSidebar,
      devices,
      refreshDevices,
      resetVisualOrientation,
      selectedUdid,
      session,
      setDevices,
      tabId
    ]
  )

  // Unlike iOS MJPEG, a dead Android stream never reconnects itself; show it disconnected so Connect restarts it.
  const disconnectedAvd = session?.info?.avdName
  const markStreamLost = useCallback(() => {
    const lost = liveTargetRef.current
    liveTargetRef.current = null
    setSession((s) => s && { ...s, attached: false })
    if (androidSidebar && lost) {
      void refreshDevices().then((rows) => {
        // A dead helper can reconnect to its live VM. A stopped VM offers Launch by AVD name.
        if (
          mountedRef.current &&
          !liveTargetRef.current &&
          rows.some((row) => row.udid === disconnectedAvd && row.state === 'Shutdown')
        ) {
          setSelectedUdid((current) => (current === lost ? (disconnectedAvd ?? null) : current))
        }
      })
    }
  }, [androidSidebar, disconnectedAvd, refreshDevices])

  return {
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
  }
}
