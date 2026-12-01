import { identifyAndroidTarget } from './android-instance-identity'
import { ensureAdbOk } from './android-adb-result'
import { EmulatorError } from '../emulator-errors'
import { readAndroidDeviceSystemMetadata } from './android-device-system-metadata'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { adbDevicesArgs, parseAdbDevices, type AndroidAdbDevice } from './adb-devices'
import { AVD_NAME_PATTERN, listAvdsArgs, parseAvdList } from './avd-manager'
import type { EmulatorDevice } from '../backends/emulator-backend'

export async function listRunningAdbDevices(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths
): Promise<AndroidAdbDevice[]> {
  const result = await runner(sdk.adb, adbDevicesArgs, { timeoutMs: 3000 })
  ensureAdbOk(result, 'List Android devices')
  return parseAdbDevices(result.stdout).filter((device) => device.state === 'device')
}

/** Every adb state, including emulators still booting ("offline"). Null when adb fails, so a
 * failed census never reads as every device gone. */
export async function listConfirmedAdbDevices(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths
): Promise<AndroidAdbDevice[] | null> {
  const result = await runner(sdk.adb, adbDevicesArgs, { timeoutMs: 3000 })
  return result.code === 0 ? parseAdbDevices(result.stdout) : null
}

export async function listConfirmedAndroidDeviceIds(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths
): Promise<string[] | null> {
  const devices = await listConfirmedAdbDevices(runner, sdk)
  if (!devices) {
    return null
  }
  const identified = await Promise.all(
    devices.map((device) => identifyAndroidTarget(runner, sdk, device))
  )
  if (identified.some((target) => target.serial.startsWith('emulator-') && !target.instanceId)) {
    return null
  }
  return identified.flatMap((target) =>
    target.instanceId ? [target.serial, target.instanceId] : [target.serial]
  )
}

export async function resolveRunningAvdNames(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  running: AndroidAdbDevice[]
): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  await Promise.all(
    running
      .filter((device) => device.isEmulator)
      .map(async (device) => {
        const out = await runner(sdk.adb, ['-s', device.serial, 'emu', 'avd', 'name'], {
          timeoutMs: 3000
        })
        const lines = out.stdout.trim().split(/\r?\n/)
        if (lines.at(-1) === 'OK') {
          lines.pop()
        }
        let name = out.code === 0 ? lines.join('\n').trim() : ''
        if (!AVD_NAME_PATTERN.test(name) && device.state === 'device' && device.transportId) {
          // External emulators can use another console auth token while sharing our ADB server.
          const guest = await runner(
            sdk.adb,
            ['-t', device.transportId, 'shell', 'getprop', 'ro.boot.qemu.avd_name'],
            { timeoutMs: 3000 }
          )
          name = guest.code === 0 ? guest.stdout.trim() : ''
        }
        if (AVD_NAME_PATTERN.test(name)) {
          names.set(device.serial, name)
        }
      })
  )
  return names
}

export async function findRunningAvdSerial(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  avdName: string,
  devices: AndroidAdbDevice[]
): Promise<string | null> {
  const names = await resolveRunningAvdNames(runner, sdk, devices)
  const matches = [...names].filter(([, name]) => name === avdName)
  if (matches.length > 1) {
    throw new EmulatorError(
      'emulator_error',
      `Multiple Android instances use AVD ${avdName}. Select a running instance by serial or instance ID.`
    )
  }
  return matches[0]?.[0] ?? null
}

export async function listAndroidDevices(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  options: { includeSystemMetadata?: boolean } = {}
): Promise<EmulatorDevice[]> {
  const [running, avds] = await Promise.all([
    listConfirmedAdbDevices(runner, sdk),
    listAvdNames(runner, sdk)
  ])
  if (!running) {
    throw new EmulatorError(
      'emulator_error',
      'ADB could not list devices. Check the Android SDK path and run adb devices -l.'
    )
  }
  const runningAvdBySerial = await resolveRunningAvdNames(runner, sdk, running)
  const devices = mergeAndroidDevices(running, avds, runningAvdBySerial)
  return Promise.all(
    devices.map(async (device) => {
      const connection = running.find((entry) => entry.serial === device.id)
      const [target, metadata] = await Promise.all([
        connection ? identifyAndroidTarget(runner, sdk, connection) : undefined,
        options.includeSystemMetadata === false || !device.isAvailable
          ? {}
          : readAndroidDeviceSystemMetadata(device, runner, sdk).catch(() => ({}))
      ])
      return { ...device, ...metadata, instanceId: target?.instanceId }
    })
  )
}

export async function listAvdNames(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths
): Promise<string[]> {
  if (!sdk.emulator) {
    return []
  }
  const result = ensureAdbOk(
    await runner(sdk.emulator, listAvdsArgs),
    'List installed Android AVDs'
  )
  return parseAvdList(result.stdout)
}

export function mergeAndroidDevices(
  running: AndroidAdbDevice[],
  avds: string[],
  runningAvdBySerial: Map<string, string>
): EmulatorDevice[] {
  const devices: EmulatorDevice[] = []
  const bootedAvdNames = new Set(runningAvdBySerial.values())

  for (const device of running) {
    const avdName = runningAvdBySerial.get(device.serial)
    devices.push({
      backend: 'android',
      id: device.serial,
      name: avdName ?? device.model ?? device.serial,
      avdName,
      state: device.state === 'device' ? 'booted' : 'booting',
      detail: device.isEmulator ? 'emulator' : 'device',
      isAvailable: device.state === 'device',
      availabilityError:
        device.state === 'device'
          ? undefined
          : `ADB device is ${device.state}. Reconnect it or authorize USB debugging.`
    })
  }

  for (const avd of avds) {
    if (bootedAvdNames.has(avd)) {
      continue
    }
    devices.push({
      backend: 'android',
      id: avd,
      name: avd,
      avdName: avd,
      state: 'shutdown',
      detail: 'avd',
      isAvailable: true
    })
  }

  return devices
}
