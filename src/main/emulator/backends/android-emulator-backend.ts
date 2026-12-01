import { EmulatorError, emulatorErrorCodedMessage } from '../emulator-errors'
import { emulatorCodedMessage } from '../../../shared/emulator/emulator-failure-copy'
import type { EmulatorSessionInfo } from '../emulator-types'
import type {
  BackendAvailability,
  EmulatorBackend,
  EmulatorBackendCapabilities,
  EmulatorDevice
} from './emulator-backend'
import type { AndroidSdkPaths } from '../android/android-sdk-discovery'
import { AndroidSdkState } from '../android/android-sdk-state'
import { androidExec, androidRotate } from '../android/android-input-commands'
import { AndroidDeviceInput } from '../android/android-device-input'
import {
  execFileAndroidCommandRunner,
  type AndroidCommandRunner
} from '../android/android-command-runner'
import { AndroidDeviceLifecycle } from '../android/android-device-lifecycle'
import {
  identifyAndroidTarget,
  instanceSerial,
  isAndroidInstanceId,
  missingAndroidInstance,
  runnerForAndroidTarget
} from '../android/android-instance-identity'
import { listAndroidDevices, listConfirmedAdbDevices } from '../android/android-device-inventory'
import {
  captureAndroidLogcat,
  dumpAndroidAccessibilityTree,
  installAndroidApk,
  launchAndroidApp,
  setAndroidPermission
} from '../android/android-capability-operations'
import type { AndroidPermissionOp } from '../android/android-permissions'
import { ensureScrcpyServerJar } from '../android/scrcpy-server-download'
import {
  startAndroidStreamSession,
  type StartAndroidStream
} from '../android/android-stream-session-starter'
import { AndroidStreamController } from '../android/android-stream-controller'
import { ANDROID_AVD_BOOT_TIMEOUT_MS } from '../../../shared/emulator/emulator-attach-timeouts'
import type { EmulatorGesturePoint } from '../emulator-gesture-sender'

export type AndroidEmulatorBackendOptions = {
  runner?: AndroidCommandRunner
  // undefined discovers the host SDK; null explicitly disables it.
  sdk?: AndroidSdkPaths | null
  bootTimeoutMs?: number
  pollIntervalMs?: number
  sleep?: (ms: number) => Promise<void>
  ensureJar?: () => Promise<string>
  startStreamSession?: StartAndroidStream
  streamMaxSize?: number
}

const DEFAULT_POLL_INTERVAL_MS = 2_000

export class AndroidEmulatorBackend implements EmulatorBackend {
  readonly kind = 'android' as const
  readonly streamCodec = 'h264' as const
  readonly capabilities: EmulatorBackendCapabilities = {
    install: true,
    launch: true,
    permissions: true,
    accessibilityTree: true,
    logcat: true
  }

  private readonly runner: AndroidCommandRunner
  private readonly sdkState: AndroidSdkState
  private readonly streams: AndroidStreamController
  private readonly input: AndroidDeviceInput
  private readonly lifecycle: AndroidDeviceLifecycle

  constructor(options: AndroidEmulatorBackendOptions = {}) {
    this.runner = options.runner ?? execFileAndroidCommandRunner
    this.sdkState = new AndroidSdkState(options.sdk !== undefined, options.sdk ?? null)
    const sleep = options.sleep ?? defaultSleep
    this.streams = new AndroidStreamController({
      runner: this.runner,
      sdk: () => this.requireSdk(),
      ensureJar: options.ensureJar ?? ensureScrcpyServerJar,
      startStreamSession: options.startStreamSession ?? startAndroidStreamSession,
      maxSize: options.streamMaxSize ?? 1280
    })
    this.lifecycle = new AndroidDeviceLifecycle({
      runner: this.runner,
      sdk: () => this.requireSdk(),
      bootTimeoutMs: options.bootTimeoutMs ?? ANDROID_AVD_BOOT_TIMEOUT_MS,
      pollIntervalMs: options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
      sleep,
      disconnect: ({ serial, instanceId }) => {
        this.streams.stop(serial, instanceId)
        this.input.forgetScreenSize(serial)
      }
    })
    this.input = new AndroidDeviceInput({
      runner: this.runner,
      sdk: () => this.requireSdk(),
      resolveTarget: (deviceId) => this.lifecycle.resolve(deviceId),
      sleep
    })
  }

  isSupportedOnHost(): boolean {
    return this.sdkState.resolve() !== null
  }

  async checkAvailability(): Promise<BackendAvailability> {
    const sdk = this.sdkState.resolve()
    if (!sdk) {
      return { available: false, devices: [], ...emulatorCodedMessage('androidSdkMissing') }
    }
    const sdkPath = sdk.sdkRoot ?? sdk.adb
    let devices: EmulatorDevice[] = []
    try {
      devices = await this.listDevices()
    } catch (error) {
      return {
        available: false,
        devices: [],
        ...emulatorErrorCodedMessage(error, 'adbUnavailable'),
        sdkPath
      }
    }
    if (devices.length === 0) {
      return {
        available: false,
        devices,
        ...(sdk.emulator
          ? emulatorCodedMessage('noAndroidDevices')
          : {
              message:
                'Android Emulator is missing. Install it in Android Studio’s SDK Manager or connect an Android device.'
            }),
        sdkPath
      }
    }
    return { available: true, devices, message: 'Ready', sdkPath }
  }

  async listDevices(): Promise<EmulatorDevice[]> {
    const sdk = this.sdkState.resolve()
    return sdk ? this.lifecycle.applyTransitions(await listAndroidDevices(this.runner, sdk)) : []
  }

  async listRunningDeviceIds(): Promise<string[] | null> {
    const sdk = this.sdkState.resolve()
    if (!sdk) {
      return null
    }
    const devices = await listConfirmedAdbDevices(this.runner, sdk)
    if (!devices) {
      return null
    }
    const identified = await Promise.all(
      devices.map((device) => identifyAndroidTarget(this.runner, sdk, device))
    )
    if (identified.some((target) => target.serial.startsWith('emulator-') && !target.instanceId)) {
      return null
    }
    return identified.flatMap((target) =>
      target.instanceId ? [target.serial, target.instanceId] : [target.serial]
    )
  }

  async ownsDevice(id: string): Promise<boolean> {
    if (isAndroidInstanceId(id)) {
      return true
    }
    if (!this.sdkState.resolve()) {
      return false
    }
    const sdk = this.requireSdk()
    const devices = await listAndroidDevices(this.runner, sdk, { includeSystemMetadata: false })
    return devices.some((device) => device.id === id || device.name === id)
  }

  async resolveDeviceId(deviceOrName: string): Promise<string> {
    return (await this.lifecycle.resolve(deviceOrName)).serial
  }

  async bootAvdInstance(avdName: string): Promise<string> {
    const serial = await this.lifecycle.ensureBooted(avdName)
    const target = await this.lifecycle.resolve(serial)
    if (!target.instanceId || (await this.lifecycle.avdName(serial)) !== avdName) {
      throw missingAndroidInstance()
    }
    return target.instanceId
  }

  async startSession(deviceId: string): Promise<EmulatorSessionInfo> {
    const serial = await this.lifecycle.ensureBooted(deviceId)
    const target = await this.lifecycle.resolve(isAndroidInstanceId(deviceId) ? deviceId : serial)
    if (/^emulator-\d+$/.test(serial) && !target.instanceId) {
      throw new EmulatorError(
        'emulator_error',
        'Could not identify this Android emulator. Check its ADB connection and reconnect.'
      )
    }
    const avdName = await this.lifecycle.avdName(serial)
    if (deviceId !== serial && !isAndroidInstanceId(deviceId) && avdName !== deviceId) {
      throw missingAndroidInstance()
    }
    const info = await this.streams.start(serial, target.instanceId, target.transportId)
    return { ...info, instanceId: target.instanceId, avdName }
  }

  async stopHelperForDevice(
    deviceId: string,
    _options: { helperPid?: number; includeOrphaned?: boolean } = {}
  ): Promise<void> {
    const serial = instanceSerial(deviceId)
    if (serial || /^emulator-\d+$/.test(deviceId)) {
      this.streams.stop(serial ?? deviceId, serial ? deviceId : undefined)
    } else {
      const target = await this.lifecycle.resolve(deviceId)
      this.streams.stop(target.serial, target.instanceId)
    }
  }

  async shutdownDevice(deviceId: string): Promise<string> {
    return this.lifecycle.shutdown(deviceId)
  }

  async isSessionReusable(info: EmulatorSessionInfo): Promise<boolean> {
    if (!this.streams.isReusable(info)) {
      return false
    }
    return (
      !info.instanceId ||
      (await this.lifecycle.resolve(info.instanceId).then(
        () => true,
        () => false
      ))
    )
  }

  async tap(deviceId: string, x: number, y: number): Promise<void> {
    await this.input.tap(deviceId, x, y)
  }

  async gesture(
    deviceId: string,
    points: EmulatorGesturePoint[],
    _wsUrl: string | null
  ): Promise<void> {
    await this.input.gesture(deviceId, points)
  }

  async type(deviceId: string, text: string, paste = false): Promise<void> {
    await this.input.type(deviceId, text, paste)
  }

  async button(deviceId: string, name: string): Promise<void> {
    await this.input.button(deviceId, name)
  }

  async rotate(deviceId: string, orientation: string): Promise<void> {
    await this.withSerial(deviceId, (runner, sdk, serial) => {
      this.input.forgetScreenSize(serial)
      return androidRotate(runner, sdk, serial, orientation)
    })
  }

  async exec(deviceId: string, command: string): Promise<unknown> {
    return this.withSerial(deviceId, (runner, sdk, serial) =>
      androidExec(runner, sdk, serial, command)
    )
  }

  async installApp(
    deviceId: string,
    apkPath: string,
    options?: { reinstall?: boolean }
  ): Promise<void> {
    await this.withSerial(deviceId, (runner, sdk, serial) =>
      installAndroidApk(runner, sdk, serial, apkPath, options)
    )
  }

  async launchApp(deviceId: string, packageName: string, activity?: string): Promise<void> {
    await this.withSerial(deviceId, (runner, sdk, serial) =>
      launchAndroidApp(runner, sdk, serial, packageName, activity)
    )
  }

  async setPermission(
    deviceId: string,
    op: AndroidPermissionOp,
    packageName: string,
    permission?: string
  ): Promise<void> {
    await this.withSerial(deviceId, (runner, sdk, serial) =>
      setAndroidPermission(runner, sdk, serial, op, packageName, permission)
    )
  }

  async accessibilityTree(deviceId: string): Promise<unknown> {
    return this.withSerial(deviceId, (runner, sdk, serial) =>
      dumpAndroidAccessibilityTree(runner, sdk, serial)
    )
  }

  async logcat(
    deviceId: string,
    options?: { lines?: number; filters?: readonly string[] }
  ): Promise<unknown> {
    return this.withSerial(deviceId, (runner, sdk, serial) =>
      captureAndroidLogcat(runner, sdk, serial, options)
    )
  }

  private async withSerial<T>(
    deviceId: string,
    run: (runner: AndroidCommandRunner, sdk: AndroidSdkPaths, serial: string) => Promise<T>
  ): Promise<T> {
    const target = await this.lifecycle.resolve(deviceId)
    return run(runnerForAndroidTarget(this.runner, target), this.requireSdk(), target.serial)
  }

  private requireSdk(): AndroidSdkPaths {
    return this.sdkState.require()
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
