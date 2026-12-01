import type { ChildProcess } from 'node:child_process'
import { EmulatorError } from '../emulator-errors'
import type { EmulatorDevice } from '../backends/emulator-backend'
import type { AndroidCommandRunner } from './android-command-runner'
import { bootAndroidDevice, terminateAndroidChild } from './android-avd-boot'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import {
  findRunningAvdSerial,
  listConfirmedAdbDevices,
  listRunningAdbDevices,
  resolveRunningAvdNames
} from './android-device-inventory'
import {
  identifyAndroidTarget,
  instanceSerial,
  isAndroidInstanceId,
  missingAndroidInstance,
  runnerForAndroidTarget,
  type AndroidTarget
} from './android-instance-identity'
import { emulatorFailureText } from '../../../shared/emulator/emulator-failure-copy'
import { ensureAdbOk } from './android-adb-result'

type LifecycleOptions = {
  runner: AndroidCommandRunner
  sdk: () => AndroidSdkPaths
  withEmulator?: (sdk: AndroidSdkPaths) => Promise<AndroidSdkPaths>
  bootTimeoutMs: number
  pollIntervalMs: number
  sleep: (ms: number) => Promise<void>
  disconnect: (target: AndroidTarget) => void
}

type PendingBoot = {
  controller: AbortController
  promise: Promise<string>
  serial?: string
}

export class AndroidDeviceLifecycle {
  private readonly boots = new Map<string, PendingBoot>()
  private readonly children = new Map<string, ChildProcess>()
  private readonly stopping = new Map<string, Promise<string>>()

  constructor(private readonly options: LifecycleOptions) {}

  applyTransitions(devices: EmulatorDevice[]): EmulatorDevice[] {
    return devices.map((device) => {
      const name = device.avdName ?? device.id
      if (!this.boots.has(name) && !this.stopping.has(device.id)) {
        return device
      }
      return {
        ...device,
        state: 'booting',
        isAvailable: false,
        availabilityError: this.stopping.has(device.id)
          ? 'Stopping Android emulator…'
          : 'Starting Android emulator…'
      }
    })
  }

  async resolve(selector: string): Promise<AndroidTarget> {
    const { runner, sdk } = this.options
    const paths = sdk()
    const devices = await listRunningAdbDevices(runner, paths)
    const requestedSerial = instanceSerial(selector)
    let candidate = devices.find((device) => device.serial === (requestedSerial ?? selector))
    if (!candidate && !isAndroidInstanceId(selector)) {
      const serial = await findRunningAvdSerial(runner, paths, selector, devices)
      candidate = devices.find((device) => device.serial === serial)
    }
    if (!candidate) {
      if (isAndroidInstanceId(selector)) {
        throw missingAndroidInstance()
      }
      throw new EmulatorError(
        'emulator_device_not_found',
        emulatorFailureText('androidDeviceNotRunning', { device: selector })
      )
    }
    const target = await identifyAndroidTarget(runner, paths, candidate)
    if (isAndroidInstanceId(selector) && target.instanceId !== selector) {
      throw missingAndroidInstance()
    }
    return target
  }

  async avdName({ serial, transportId }: AndroidTarget): Promise<string | undefined> {
    if (!/^emulator-\d+$/.test(serial)) {
      return undefined
    }
    const names = await resolveRunningAvdNames(this.options.runner, this.options.sdk(), [
      { serial, transportId, isEmulator: true, state: 'device' }
    ])
    return names.get(serial)
  }

  async ensureBooted(selector: string): Promise<string> {
    const starting = this.boots.get(selector)
    if (starting) {
      return starting.promise
    }
    if (this.stopping.has(instanceSerial(selector) ?? selector)) {
      throw new EmulatorError(
        'emulator_error',
        'This emulator is stopping. Wait for shutdown before starting it again.'
      )
    }
    const controller = new AbortController()
    const { runner, sdk } = this.options
    const boot = bootAndroidDevice(runner, sdk(), selector, {
      ...this.options,
      signal: controller.signal,
      onLaunch: (serial, child) => {
        pending.serial = serial
        this.children.set(serial, child)
        const forget = () => {
          if (this.children.get(serial) === child) {
            this.children.delete(serial)
          }
        }
        child.once('exit', forget)
        child.once('error', forget)
      }
    }).finally(() => this.boots.delete(selector))
    const pending: PendingBoot = { controller, promise: boot }
    this.boots.set(selector, pending)
    const serial = await boot
    if (this.stopping.has(serial)) {
      throw new EmulatorError('emulator_error', 'This emulator is stopping.')
    }
    return serial
  }

  async shutdown(selector: string): Promise<string> {
    const direct = this.stopping.get(instanceSerial(selector) ?? selector)
    if (direct) {
      return direct
    }
    const pending =
      this.boots.get(selector) ?? [...this.boots.values()].find((boot) => boot.serial === selector)
    if (pending) {
      pending.controller.abort(
        new EmulatorError('emulator_error', 'Android emulator startup canceled.')
      )
      await pending.promise.catch(() => {})
      // A pending attach to an existing instance never owned a child.
      if (pending.serial) {
        return pending.serial
      }
      if (!(await this.resolve(selector).catch(() => null))) {
        return selector
      }
    }
    const target = await this.resolve(selector)
    if (!/^emulator-\d+$/.test(target.serial) || !target.transportId) {
      throw new EmulatorError(
        'emulator_unsupported',
        'Shutdown requires an Android emulator with a live ADB transport.'
      )
    }
    const stopping = this.stopping.get(target.serial)
    if (stopping) {
      return stopping
    }
    const work = this.stopRunning(target).finally(() => this.stopping.delete(target.serial))
    this.stopping.set(target.serial, work)
    return work
  }

  private async stopRunning(target: AndroidTarget): Promise<string> {
    const { runner, sdk, disconnect, sleep } = this.options
    const paths = sdk()
    const child = this.children.get(target.serial)
    disconnect(target)
    // Console ports/serials can be recycled. Guest poweroff is bound to the captured transport.
    const result = await runnerForAndroidTarget(runner, target)(
      paths.adb,
      ['-s', target.serial, 'shell', 'reboot', '-p'],
      { timeoutMs: 3000 }
    )
    const waitForExit = async (timeoutMs: number) => {
      const deadline = performance.now() + timeoutMs
      do {
        const devices = await listConfirmedAdbDevices(runner, paths)
        if (
          (!child || child.exitCode !== null || child.signalCode !== null) &&
          devices &&
          !devices.some(
            (device) => device.serial === target.serial && device.transportId === target.transportId
          )
        ) {
          return true
        }
        await sleep(200)
      } while (performance.now() < deadline)
      return false
    }
    if (await waitForExit(8000)) {
      return target.serial
    }
    if (child) {
      await terminateAndroidChild(child)
      if (await waitForExit(5000)) {
        return target.serial
      }
    }
    ensureAdbOk(result, 'Power off Android emulator')
    throw new EmulatorError(
      'emulator_error',
      `Android emulator ${target.serial} did not finish shutting down. Refresh devices and try again.`
    )
  }
}
