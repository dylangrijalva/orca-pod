import {
  useCallback,
  useRef,
  useState,
  type RefObject,
  type Dispatch,
  type SetStateAction
} from 'react'
import { emulatorMessageText } from '@/lib/simulator/launch/emulator-error-copy'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { emulatorRuntimeTarget } from '@/lib/simulator/runtime/emulator-runtime-target'
import { toSimulatorDeviceRows, type RawEmulatorDevice } from './emulator-device-row-mapping'
import { markSimulatorDeviceBooted } from './emulator-device-state'
import { emulatorListDevicesErrorText } from '../session/emulator-pane-error-copy'
import type { SimulatorDeviceRow } from '../session/emulator-pane-types'

async function listPaneDevices(
  worktreeId: string,
  androidOnly: boolean
): Promise<SimulatorDeviceRow[]> {
  const target = emulatorRuntimeTarget(worktreeId)
  const raw = await callRuntimeRpc<RawEmulatorDevice[]>(target, 'emulator.listDevices', {})
  const list = toSimulatorDeviceRows(
    androidOnly ? raw.filter((row) => row.backend === 'android') : raw
  )
  if (androidOnly && !list.length) {
    const { android } = await callRuntimeRpc<{
      android: Parameters<typeof emulatorMessageText>[0]
    }>(target, 'emulator.availability', {})
    throw new Error(emulatorMessageText(android))
  }
  return list
}

export function useEmulatorDeviceInventory(
  worktreeId: string,
  mountedRef: RefObject<boolean>,
  setError: Dispatch<SetStateAction<string | null>>,
  androidOnly = false
) {
  const [devices, setDevices] = useState<SimulatorDeviceRow[]>([])
  const refreshGeneration = useRef(0)
  const deviceRefreshErrorRef = useRef<unknown>(null)
  const refreshDevices = useCallback(
    async (bootedTarget?: string | null) => {
      const generation = ++refreshGeneration.current
      try {
        const list = await listPaneDevices(worktreeId, androidOnly)
        const next = androidOnly ? list : markSimulatorDeviceBooted(list, bootedTarget)
        if (!mountedRef.current || generation !== refreshGeneration.current) {
          return next
        }
        const hadRefreshError = deviceRefreshErrorRef.current !== null
        deviceRefreshErrorRef.current = null
        setDevices(next)
        if (hadRefreshError) {
          setError(null)
        }
        return next
      } catch (error) {
        if (mountedRef.current && generation === refreshGeneration.current) {
          deviceRefreshErrorRef.current = error
          setDevices([])
          setError(emulatorListDevicesErrorText(error))
        }
        return []
      }
    },
    [androidOnly, mountedRef, setError, worktreeId]
  )

  const markDeviceBooted = useCallback(
    (rows: SimulatorDeviceRow[], target?: string | null) => {
      const next = androidOnly ? rows : markSimulatorDeviceBooted(rows, target)
      if (mountedRef.current && next !== rows) {
        setDevices(next)
      }
      return next
    },
    [androidOnly, mountedRef]
  )
  return { devices, setDevices, refreshDevices, deviceRefreshErrorRef, markDeviceBooted }
}
