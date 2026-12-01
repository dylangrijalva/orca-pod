import { terminalSafeLine } from '../../../shared/terminal/output/terminal-safe-text'
import { delayUnlessAborted } from '../../../shared/concurrency/abort-aware-delay'
import { spawnProcess } from '@orca/process-host'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import type { ChildProcess } from 'node:child_process'
import { EmulatorError } from '../emulator-errors'
import { emulatorFailureText } from '../../../shared/emulator/emulator-failure-copy'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { bootCompletedArgs, isBootCompleted, type AndroidAdbDevice } from './adb-devices'
import { AVD_NAME_PATTERN, bootAvdArgs } from './avd-manager'
import {
  findRunningAvdSerial,
  listAvdNames,
  listConfirmedAdbDevices
} from './android-device-inventory'
import { reserveAndroidConsolePort } from './android-console-ports'
import {
  androidTransportArgs,
  instanceSerial,
  isAndroidInstanceId,
  missingAndroidInstance
} from './android-instance-identity'

export type AndroidBootOptions = {
  bootTimeoutMs: number
  pollIntervalMs: number
  sleep: (ms: number) => Promise<void>
  signal: AbortSignal
  withEmulator?: (sdk: AndroidSdkPaths) => Promise<AndroidSdkPaths>
  onLaunch: (serial: string, child: ChildProcess) => void
}

const AVD_IN_USE = /\b(?:FATAL|ERROR)\s*\|\s*Running multiple emulators with the same AVD\b/i
const AVD_LOCK_RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 6000]

export async function bootAndroidDevice(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  selector: string,
  options: AndroidBootOptions
): Promise<string> {
  const deadline = performance.now() + options.bootTimeoutMs
  const devices = await listConfirmedAdbDevices(runner, sdk)
  options.signal.throwIfAborted()
  if (!devices) {
    throw new EmulatorError('emulator_error', 'ADB could not list Android devices.')
  }
  const direct = devices.find((device) => device.serial === (instanceSerial(selector) ?? selector))
  if (isAndroidInstanceId(selector) && !direct) {
    throw missingAndroidInstance()
  }
  if (direct && !direct.isEmulator) {
    return direct.serial
  }
  const existing = direct?.serial ?? (await findRunningAvdSerial(runner, sdk, selector, devices))
  if (existing) {
    return waitForAndroidBoot(
      runner,
      sdk,
      existing,
      direct ? undefined : selector,
      options,
      deadline
    )
  }
  const launchSdk = (await options.withEmulator?.(sdk)) ?? sdk
  if (!launchSdk.emulator) {
    throw new EmulatorError(
      'emulator_helper_failed',
      'Install Android Emulator in the SDK Manager to launch an AVD.'
    )
  }
  const avds = await listAvdNames(runner, launchSdk)
  if (!avds.includes(selector) || !AVD_NAME_PATTERN.test(selector)) {
    throw new EmulatorError(
      'emulator_device_not_found',
      emulatorFailureText('unknownDeviceOrAvd', { device: selector })
    )
  }
  let census = devices
  for (let attempt = 0; ; attempt++) {
    try {
      return await launchAvd(runner, launchSdk.emulator, sdk, selector, census, options, deadline)
    } catch (error) {
      // After desktop relaunch, a powered-off guest may disconnect before its emulator releases the AVD.
      const delay = AVD_LOCK_RETRY_DELAYS_MS[attempt]
      if (
        !(error instanceof EmulatorError) ||
        error.code !== 'emulator_helper_failed' ||
        !AVD_IN_USE.test(error.message) ||
        delay === undefined ||
        performance.now() + delay >= deadline
      ) {
        throw error
      }
      await delayUnlessAborted(delay, options.signal)
      options.signal.throwIfAborted()
      const fresh = await listConfirmedAdbDevices(runner, sdk)
      if (
        !fresh ||
        (await findRunningAvdSerial(
          runner,
          sdk,
          selector,
          fresh.filter((device) => device.state === 'device')
        ))
      ) {
        throw error
      }
      options.signal.throwIfAborted()
      if (performance.now() >= deadline) {
        throw error
      }
      census = fresh
    }
  }
}

async function launchAvd(
  runner: AndroidCommandRunner,
  emulator: string,
  sdk: AndroidSdkPaths,
  selector: string,
  devices: AndroidAdbDevice[],
  options: AndroidBootOptions,
  deadline: number
): Promise<string> {
  const reservation = await reserveAndroidConsolePort(
    new Set(devices.map((device) => device.serial))
  )
  let child: ChildProcess | undefined
  try {
    options.signal.throwIfAborted()
    const serial = `emulator-${reservation.port}`
    child = spawnProcess({
      program: emulator,
      args: [...bootAvdArgs(selector, { noWindow: true }), '-port', String(reservation.port)],
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const output = createOutputSink(4096, 'tail')
    child.stdout?.on('data', output.write)
    child.stderr?.on('data', output.write)
    let failure: string | undefined
    child.on('error', (error) => {
      failure = error.message
    })
    child.on('exit', (code, signal) => {
      failure = signal ?? `exit code ${code}`
    })
    child.unref()
    options.onLaunch(serial, child)
    return await waitForAndroidBoot(runner, sdk, serial, selector, options, deadline, () => {
      if (!failure) {
        return undefined
      }
      const lines = output.text().trim().split(/\r?\n/)
      return (
        terminalSafeLine(
          lines.find((line) => AVD_IN_USE.test(line)) ?? lines.slice(-3).join(' ')
        ) || failure
      )
    })
  } catch (error) {
    if (child) {
      await terminateAndroidChild(child)
    }
    throw error
  } finally {
    child?.stdout?.destroy()
    child?.stderr?.destroy()
    reservation.release()
  }
}

async function waitForAndroidBoot(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  serial: string,
  avdName: string | undefined,
  options: AndroidBootOptions,
  deadline: number,
  failure?: () => string | undefined
): Promise<string> {
  do {
    options.signal.throwIfAborted()
    const detail = failure?.()
    if (detail) {
      throw new EmulatorError(
        'emulator_helper_failed',
        emulatorFailureText('avdExitedBeforeBoot', { avdName: avdName ?? serial, detail })
      )
    }
    const devices = await listConfirmedAdbDevices(runner, sdk)
    const current = devices?.find((device) => device.serial === serial && device.state === 'device')
    if (current) {
      const same =
        !avdName || (await findRunningAvdSerial(runner, sdk, avdName, [current])) === serial
      if (same) {
        const boot = await runner(
          sdk.adb,
          androidTransportArgs(bootCompletedArgs(serial), current),
          { timeoutMs: 3000 }
        )
        options.signal.throwIfAborted()
        if (!failure?.() && boot.code === 0 && isBootCompleted(boot.stdout)) {
          return serial
        }
      } else if (failure) {
        throw new EmulatorError(
          'emulator_helper_failed',
          `Another process took port ${serial}. Launch the AVD again.`
        )
      }
    }
    await options.sleep(options.pollIntervalMs)
  } while (performance.now() < deadline)
  throw new EmulatorError(
    'emulator_helper_failed',
    emulatorFailureText('avdBootTimeout', { avdName: avdName ?? serial })
  )
}

export async function terminateAndroidChild(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
    return
  }
  await new Promise<void>((resolve, reject) => {
    const force = setTimeout(() => child.kill('SIGKILL'), 3000)
    const timeout = setTimeout(() => {
      cleanup()
      reject(
        new EmulatorError('emulator_helper_failed', 'The Android emulator process did not exit.')
      )
    }, 8000)
    function cleanup(): void {
      clearTimeout(force)
      clearTimeout(timeout)
      child.off('exit', finish)
    }
    function finish(): void {
      cleanup()
      resolve()
    }
    child.once('exit', finish)
    child.kill('SIGTERM')
  })
}
