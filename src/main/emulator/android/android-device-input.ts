import { EmulatorError } from '../emulator-errors'
import type { EmulatorGesturePoint } from '../emulator-gesture-sender'
import { scrcpyVideoRegistry } from '../scrcpy-video-registry'
import { parseWmSize, wmSizeArgs } from './adb-devices'
import type { AndroidCommandRunner } from './android-command-runner'
import { runnerForAndroidTarget, type AndroidTarget } from './android-instance-identity'
import { androidButton, androidSwipe, androidTap, androidTypeText } from './android-input-commands'
import type { DeviceScreenSize } from './android-input-mapping'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { sendScrcpyGesture, sendScrcpyTap } from './scrcpy-control-input'
import { sendScrcpyKey, sendScrcpyText } from './scrcpy-input-queue'
import type { ScrcpyControlTarget } from './scrcpy-stream-session'

export type AndroidDeviceInputDeps = {
  runner: AndroidCommandRunner
  sdk: () => AndroidSdkPaths
  resolveTarget: (deviceId: string) => Promise<AndroidTarget>
  sleep: (ms: number) => Promise<void>
}

type ControlSender = (control: ScrcpyControlTarget) => boolean | Promise<boolean>
type AdbSender = (
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  serial: string
) => Promise<void>

// Input prefers the live scrcpy control socket; adb shell input stays the fallback when no
// stream is open (CLI-only use) or its socket is gone.
export class AndroidDeviceInput {
  private readonly screenSizes = new Map<string, DeviceScreenSize>()

  constructor(private readonly deps: AndroidDeviceInputDeps) {}

  async tap(deviceId: string, x: number, y: number): Promise<void> {
    await this.route(
      deviceId,
      (control) => sendScrcpyTap(control, x, y),
      async (runner, sdk, serial) =>
        androidTap(runner, sdk, serial, x, y, await this.screenSize(runner, sdk, serial))
    )
  }

  async gesture(deviceId: string, points: EmulatorGesturePoint[]): Promise<void> {
    await this.route(
      deviceId,
      (control) => sendScrcpyGesture(control, points, this.deps.sleep),
      async (runner, sdk, serial) =>
        androidSwipe(runner, sdk, serial, points, await this.screenSize(runner, sdk, serial))
    )
  }

  async type(deviceId: string, text: string, paste = false): Promise<void> {
    await this.route(
      deviceId,
      (control) => sendScrcpyText(control, text, { paste }),
      (runner, sdk, serial) => androidTypeText(runner, sdk, serial, text)
    )
  }

  async button(deviceId: string, name: string): Promise<void> {
    await this.route(
      deviceId,
      (control) => sendScrcpyKey(control, name),
      (runner, sdk, serial) => androidButton(runner, sdk, serial, name)
    )
  }

  forgetScreenSize(serial: string): void {
    this.screenSizes.delete(serial)
  }

  private async route(deviceId: string, viaControl: ControlSender, viaAdb: AdbSender) {
    const target = await this.deps.resolveTarget(deviceId)
    const control = scrcpyVideoRegistry.controlForDevice(target.serial, target.instanceId)
    if (control && (await viaControl(control))) {
      return
    }
    await viaAdb(runnerForAndroidTarget(this.deps.runner, target), this.deps.sdk(), target.serial)
  }

  private async screenSize(
    runner: AndroidCommandRunner,
    sdk: AndroidSdkPaths,
    serial: string
  ): Promise<DeviceScreenSize> {
    const cached = this.screenSizes.get(serial)
    if (cached) {
      return cached
    }
    const result = await runner(sdk.adb, wmSizeArgs(serial))
    const size = parseWmSize(result.stdout)
    if (!size) {
      throw new EmulatorError('emulator_error', `Could not read screen size for ${serial}.`)
    }
    this.screenSizes.set(serial, size)
    return size
  }
}
