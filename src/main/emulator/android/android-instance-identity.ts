import type { AndroidAdbDevice } from './adb-devices'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { EmulatorError } from '../emulator-errors'

const PREFIX = 'android-instance:'

export type AndroidTarget = Pick<AndroidAdbDevice, 'serial' | 'transportId'> & {
  instanceId?: string
}

export function isAndroidInstanceId(selector: string): boolean {
  return selector.startsWith(PREFIX)
}

export function instanceSerial(selector: string): string | undefined {
  if (!isAndroidInstanceId(selector)) {
    return undefined
  }
  const match = /^android-instance:([^:]+):\d+:[\w-]+$/.exec(selector)
  try {
    return match ? decodeURIComponent(match[1]) : undefined
  } catch {
    return undefined
  }
}

export function missingAndroidInstance(): EmulatorError {
  return new EmulatorError(
    'emulator_device_not_found',
    'This Android instance disconnected or restarted. Refresh devices and select it again.'
  )
}

export async function identifyAndroidTarget(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  device: AndroidAdbDevice
): Promise<AndroidTarget> {
  const { serial, transportId } = device
  if (!transportId || device.state !== 'device') {
    return { serial, transportId }
  }
  // The server can recycle transport IDs after its own restart. Pair them with a guest boot marker.
  const boot = await runner(
    sdk.adb,
    [
      '-t',
      transportId,
      'shell',
      'cat /proc/sys/kernel/random/boot_id 2>/dev/null || getprop ro.runtime.firstboot'
    ],
    { timeoutMs: 3000 }
  )
  const marker = boot.stdout.trim()
  const instanceId =
    boot.code === 0 && /^(?:[\da-f-]{36}|\d{8,})$/i.test(marker)
      ? `${PREFIX}${encodeURIComponent(serial)}:${transportId}:${marker}`
      : undefined
  return { serial, transportId, instanceId }
}

export function androidTransportArgs(
  args: readonly string[],
  target: AndroidTarget
): readonly string[] {
  return target.transportId && args[0] === '-s' && args[1] === target.serial
    ? ['-t', target.transportId, ...args.slice(2)]
    : args
}

// Pin every command in a multi-step operation to the connection captured at its start.
export function runnerForAndroidTarget(
  runner: AndroidCommandRunner,
  target: AndroidTarget
): AndroidCommandRunner {
  return (binary, args, options) => runner(binary, androidTransportArgs(args, target), options)
}
