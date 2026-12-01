import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { SimulatorDeviceRow } from './emulator-pane-types'

export async function restoreSidebarDevice(
  worktreeId: string,
  devices: SimulatorDeviceRow[]
): Promise<SimulatorDeviceRow | undefined> {
  const { sessions, preferredAvdName } = await callRuntimeRpc<{
    sessions: { backend?: string; instanceId?: string }[]
    preferredAvdName?: string
  }>({ kind: 'local' }, 'emulator.list', { worktree: worktreeId })
  const active = sessions[0]
  if (active) {
    return active.backend === 'android' && active.instanceId
      ? devices.find((row) => row.instanceId === active.instanceId)
      : undefined
  }
  if (!preferredAvdName) {
    return undefined
  }
  const matching = devices.filter((device) => device.avdName === preferredAvdName)
  return matching.length === 1 ? matching[0] : undefined
}
