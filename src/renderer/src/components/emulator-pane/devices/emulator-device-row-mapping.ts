import type { SimulatorDeviceRow } from '../session/emulator-pane-types'

export type RawEmulatorDevice = {
  id: string
  instanceId?: string
  avdName?: string
  name: string
  backend?: 'ios' | 'android'
  state: string
  detail?: string
  isAvailable?: boolean
  lastUsedAt?: string
  availabilityError?: string
  osVersion?: string
  apiLevel?: string
  configuredMemoryMb?: number
}

export function toSimulatorDeviceRows(raw: RawEmulatorDevice[]): SimulatorDeviceRow[] {
  return raw.map((device) => ({
    name: device.name,
    backend: device.backend,
    lastUsedAt: device.lastUsedAt,
    availabilityError: device.availabilityError,
    osVersion: device.osVersion,
    apiLevel: device.apiLevel,
    configuredMemoryMb: device.configuredMemoryMb,
    udid: device.id,
    instanceId: device.instanceId,
    avdName: device.avdName,
    state:
      device.state === 'booted' ? 'Booted' : device.state === 'booting' ? 'Booting' : 'Shutdown',
    runtime: device.detail,
    isAvailable: device.isAvailable
  }))
}
