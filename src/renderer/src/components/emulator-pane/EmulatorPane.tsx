import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { EMULATOR_ATTACH_RPC_TIMEOUT_MS } from '../../../../shared/emulator/emulator-attach-timeouts'
import { AndroidSidebarToolbar } from './devices/android-sidebar-toolbar'
import { captureAndroidFrame } from './streaming/emulator-capture-frame'
import { emulatorOpeningMessage } from './session/emulator-opening-message'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { EmulatorPaneToolbar } from './devices/emulator-pane-toolbar'
import { EmulatorDeviceFrame } from './frame/emulator-device-frame'
import { MobileEmulatorAgentSetupGuideLayer } from './agent-setup/MobileEmulatorAgentSetupGuideLayer'
import { useEmulatorPaneSession } from './session/use-emulator-pane-session'
import { scrcpyDeviceIdFromStreamUrl } from './streaming/emulator-scrcpy-stream-url'
import { useEmulatorInputCheck } from './input/use-emulator-input-check'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useEffect, useMemo, useRef, useState } from 'react'
import { emulatorServerLabel } from '@/lib/simulator/runtime/emulator-runtime-target'
import { EMULATOR_STREAM_LOST_EVENT } from '@/lib/simulator/runtime/emulator-runtime-attach'

type EmulatorPaneProps = {
  tab?: Tab
  worktreeId: string
  /** When false, pane was pre-mounted for split safety and should not auto-attach until active. */
  isActive?: boolean
  androidSidebar?: boolean
}

export default function EmulatorPane({
  tab,
  worktreeId,
  isActive = true,
  androidSidebar = false
}: EmulatorPaneProps) {
  const t = useTranslate()
  useUiLanguageRevision()
  const pane = useRef<HTMLDivElement>(null)
  const [operation, setOperation] = useState<
    'starting' | 'switching' | 'stopping' | 'restarting' | null
  >(null)
  const {
    devices,
    selectedUdid,
    setSelectedUdid,
    loading,
    error,
    selectionRequired,
    setError,
    targetInstanceId,
    refreshDevices,
    attach,
    markStreamLost,
    shutdown,
    sendTap,
    sendButton,
    sendGesture,
    sendRotate,
    displayName,
    deviceId,
    previewUrl,
    wsUrl,
    streamKey,
    isLive,
    visualOrientation
  } = useEmulatorPaneSession({
    worktreeId,
    tabId: tab?.id,
    autoAttachOnMount: isActive,
    androidSidebar
  })
  const { inputError, checkOnInteraction } = useEmulatorInputCheck(
    worktreeId,
    isLive ? (previewUrl ?? null) : null,
    streamKey
  )
  const visibleError = error ?? inputError
  const serverLabel = useMemo(() => emulatorServerLabel(worktreeId), [worktreeId])
  // A server workspace's stream forward closed (the server disconnected): offer Connect again.
  useEffect(() => {
    const onLost = (event: Event): void => {
      if (event instanceof CustomEvent && event.detail?.worktreeId === worktreeId) {
        markStreamLost()
      }
    }
    window.addEventListener(EMULATOR_STREAM_LOST_EVENT, onLost)
    return () => window.removeEventListener(EMULATOR_STREAM_LOST_EVENT, onLost)
  }, [markStreamLost, worktreeId])

  const selected = devices.find((row) => row.udid === selectedUdid)
  const run = (action: Promise<unknown>) => {
    void action.catch((cause: unknown) => {
      setError(
        cause instanceof Error
          ? cause.message
          : t('emulator.sidebar.actionFailed', 'Device action failed.')
      )
    })
  }
  const select = (target: string) => {
    const row = devices.find(
      (candidate) => candidate.instanceId === target || candidate.udid === target
    )
    if (!row || row.isAvailable === false) {
      return
    }
    setSelectedUdid(row.udid)
    setOperation(row.state === 'Shutdown' ? 'starting' : 'switching')
    run(attach(row.instanceId ?? row.udid).finally(() => setOperation(null)))
  }
  const stoppableDevice =
    selected?.runtime === 'emulator' && selected.instanceId === targetInstanceId ? selected : null
  const stop = async (restart = false) => {
    if (!targetInstanceId || !stoppableDevice || (restart && !stoppableDevice.avdName)) {
      return
    }
    setOperation(restart ? 'restarting' : 'stopping')
    try {
      if (restart) {
        await callRuntimeRpc(
          { kind: 'local' },
          'emulator.attach',
          {
            device: targetInstanceId,
            restart: true,
            backend: 'android',
            userInitiated: true,
            worktree: worktreeId,
            sidebar: true,
            focus: false
          },
          { timeoutMs: EMULATOR_ATTACH_RPC_TIMEOUT_MS }
        )
        void refreshDevices()
      } else {
        await shutdown(targetInstanceId)
      }
    } finally {
      setOperation(null)
    }
  }
  const statusLabels = {
    stopping: t('emulator.sidebar.stopping', 'Stopping…'),
    restarting: t('emulator.sidebar.restarting', 'Restarting…'),
    starting: t('emulator.sidebar.booting', 'Booting Android…'),
    switching: t('emulator.sidebar.switching', 'Connecting…'),
    loading: t('emulator.sidebar.loading', 'Checking devices…'),
    connected: t('emulator.sidebar.connected', 'Connected'),
    disconnected: t('emulator.sidebar.disconnected', 'Disconnected'),
    idle: ''
  }
  const connection = isLive ? 'connected' : selected?.state === 'Booted' ? 'disconnected' : 'idle'
  const status = statusLabels[operation ?? (loading ? 'loading' : connection)]
  const frame = (
    <>
      {!isLive && !loading && !visibleError ? (
        <p className="mb-4 text-center text-xs text-muted-foreground">
          {t('auto.components.emulator.pane.EmulatorPane.59b08fa031', 'No emulator connected')}
        </p>
      ) : null}
      {(!androidSidebar || isLive) && (
        <EmulatorDeviceFrame
          key={previewUrl}
          worktreeId={worktreeId}
          deviceId={deviceId}
          previewUrl={previewUrl}
          wsUrl={wsUrl}
          streamKey={streamKey}
          deviceName={displayName}
          loading={loading || operation !== null}
          isLive={isLive}
          visualOrientation={visualOrientation}
          isActive={isActive}
          onTap={(x, y) => void sendTap(x, y)}
          onGesture={(points) => void sendGesture(points)}
          onStreamLost={scrcpyDeviceIdFromStreamUrl(previewUrl) ? markStreamLost : undefined}
        />
      )}
    </>
  )
  return (
    <div
      ref={pane}
      data-emulator-pane
      className="flex h-full min-h-0 flex-col bg-background text-sm text-foreground"
    >
      {androidSidebar ? (
        <AndroidSidebarToolbar
          devices={devices}
          selectedUdid={selectedUdid}
          isLive={isLive}
          status={status}
          loading={loading || operation !== null}
          canStop={Boolean(targetInstanceId && stoppableDevice)}
          canRestart={Boolean(targetInstanceId && stoppableDevice?.avdName)}
          onSelect={select}
          onRefresh={() => void refreshDevices()}
          onConnect={() => selected && select(selected.instanceId ?? selected.udid)}
          onShutdown={() => run(stop())}
          onRestart={() => run(stop(true))}
          onCapture={() => pane.current && run(captureAndroidFrame(pane.current, displayName))}
          onButton={(button) => run(sendButton(button))}
          onRotate={() => run(sendRotate())}
        />
      ) : (
        <EmulatorPaneToolbar
          displayName={displayName}
          isLive={isLive}
          loading={loading}
          devices={devices}
          selectedUdid={selectedUdid}
          serverLabel={serverLabel}
          onSelectDevice={(udid) => {
            setSelectedUdid(udid)
            void attach(udid)
          }}
          onAttach={() => void attach(selectedUdid ?? undefined)}
          onShutdown={() => void shutdown(selectedUdid ?? undefined)}
          onHome={() => void sendButton('home')}
          onRotate={() => void sendRotate()}
        />
      )}

      {selectionRequired && (
        <p role="status" className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
          {emulatorOpeningMessage(selectionRequired, t, serverLabel)}
        </p>
      )}
      {visibleError ? (
        <div
          role="alert"
          className="border-b border-border bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {visibleError}
        </div>
      ) : null}

      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-muted px-3 py-6"
        onPointerDownCapture={checkOnInteraction}
        onWheelCapture={checkOnInteraction}
        onKeyDownCapture={checkOnInteraction}
        onPasteCapture={checkOnInteraction}
      >
        {androidSidebar ? (
          frame
        ) : (
          <MobileEmulatorAgentSetupGuideLayer isActive={isActive}>
            {frame}
          </MobileEmulatorAgentSetupGuideLayer>
        )}
      </div>
    </div>
  )
}
