import { useEffect } from 'react'
import {
  cancelPendingSimulatorPaneShutdown,
  scheduleSimulatorPaneManagedShutdown
} from '@/lib/simulator/tabs/simulator-pane-shutdown-scheduler'
import type { SimulatorDeviceRow } from './emulator-pane-types'

type UseEmulatorPaneLifecycleArgs = {
  mountedRef: { current: boolean }
  refreshDevices: () => Promise<SimulatorDeviceRow[]>
  tabId?: string
  androidSidebar?: boolean
  worktreeId: string
}

export function useEmulatorPaneLifecycle({
  mountedRef,
  refreshDevices,
  tabId,
  androidSidebar,
  worktreeId
}: UseEmulatorPaneLifecycleArgs): void {
  useEffect(() => {
    mountedRef.current = true
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshDevices()
      }
    }
    if (androidSidebar) {
      window.addEventListener('focus', refreshVisible)
      document.addEventListener('visibilitychange', refreshVisible)
    } else {
      cancelPendingSimulatorPaneShutdown(worktreeId)
      void refreshDevices()
    }
    return () => {
      mountedRef.current = false
      if (androidSidebar) {
        window.removeEventListener('focus', refreshVisible)
        document.removeEventListener('visibilitychange', refreshVisible)
      } else {
        scheduleSimulatorPaneManagedShutdown(worktreeId, tabId)
      }
    }
  }, [androidSidebar, mountedRef, refreshDevices, tabId, worktreeId])
}
