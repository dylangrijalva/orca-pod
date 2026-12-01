import { EmulatorError } from './emulator-errors'
import type { AndroidEmulatorBackend } from './backends/android-emulator-backend'
import type { EmulatorBackend } from './backends/emulator-backend'
import type { EmulatorSessionRegistry } from './emulator-session-registry'

type Target = { backend: EmulatorBackend; device: string }

export async function stopEmulatorHelper(
  target: Target,
  registry: EmulatorSessionRegistry
): Promise<string> {
  const udid = await target.backend.resolveDeviceId(target.device)
  const session = registry.getSession(udid)
  await target.backend.stopHelperForDevice(
    target.backend.kind === 'android' ? target.device : udid,
    {
      helperPid: session?.pid,
      includeOrphaned: true
    }
  )
  if (session === registry.getSession(udid)) {
    registry.clearSessionAndWorktrees(udid)
  }
  return udid
}

export async function shutdownEmulator(
  target: Target,
  registry: EmulatorSessionRegistry
): Promise<string> {
  const backend = target.backend
  if (backend.kind === 'android') {
    const sessions = registry.listSessions()
    const serial = await backend.shutdownDevice(target.device)
    const udid = serial || target.device
    const previous = sessions.find((entry) => entry.deviceUdid === udid)
    if (previous && registry.getSession(udid) === previous) {
      registry.clearSessionAndWorktrees(udid)
    }
    return udid
  }
  const udid = await backend.resolveDeviceId(target.device)
  await backend.stopHelperForDevice(udid, {
    helperPid: registry.getSession(udid)?.pid,
    includeOrphaned: true
  })
  await backend.shutdownDevice(udid)
  registry.clearSessionAndWorktrees(udid)
  return udid
}

export async function closeEmulatorSessions(
  registry: EmulatorSessionRegistry,
  backends: EmulatorBackend[]
): Promise<void> {
  await Promise.allSettled(
    registry.listSessions().map(async (session) => {
      const backend = backends.find((candidate) => candidate.kind === session.backend)
      if (!session.managed) {
        await backend?.restoreHardwareKeyboardLayout?.(session.deviceUdid)
        return
      }
      await backend
        ?.stopHelperForDevice(session.instanceId ?? session.deviceUdid, {
          helperPid: session.pid
        })
        .catch(() => {})
      if (backend?.kind === 'ios') {
        await backend.shutdownDevice(session.deviceUdid).catch(() => {})
      }
    })
  )
  registry.clear()
}

export async function restartAndroidInstance(
  backend: AndroidEmulatorBackend,
  instanceId: string,
  registry: EmulatorSessionRegistry
): Promise<string> {
  const device = (await backend.listDevices()).find(
    (row) => row.instanceId === instanceId && row.detail === 'emulator'
  )
  if (!device?.avdName) {
    throw new EmulatorError(
      'emulator_device_not_found',
      'This Android instance cannot be restarted. Refresh the device list.'
    )
  }
  await shutdownEmulator({ backend, device: instanceId }, registry)
  return backend.bootAvdInstance(device.avdName)
}
