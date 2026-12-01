import { resolveExecutableCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { discoverAndroidSdkFromHost } from './android-sdk-host-discovery'
import { EmulatorError } from '../emulator-errors'
import { emulatorFailureText } from '../../../shared/emulator/emulator-failure-copy'
import type { AndroidSdkPaths } from './android-sdk-discovery'

// Rediscover host SDKs per call so installs and settings changes work without restarting.
export class AndroidSdkState {
  private emulatorLookup?: { key: string; expires: number; path: Promise<string | null> }

  constructor(
    private readonly injected: boolean,
    private readonly injectedSdk: AndroidSdkPaths | null
  ) {}

  resolve(): AndroidSdkPaths | null {
    return this.injected ? this.injectedSdk : discoverAndroidSdkFromHost()
  }

  async resolveForAvds(): Promise<AndroidSdkPaths | null> {
    const sdk = this.resolve()
    return sdk ? this.withEmulator(sdk) : null
  }

  async withEmulator(sdk: AndroidSdkPaths): Promise<AndroidSdkPaths> {
    if (sdk.emulator || this.injected) {
      return sdk
    }
    const pathEnv = process.env.PATH ?? process.env.Path ?? ''
    const key = JSON.stringify([sdk.sdkRoot, sdk.adb, pathEnv])
    const now = performance.now()
    if (this.emulatorLookup?.key !== key || this.emulatorLookup.expires <= now) {
      this.emulatorLookup = {
        key,
        expires: now + 5000,
        path: resolveExecutableCommandAsync('emulator', { pathEnv }).catch(() => null)
      }
    }
    return { ...sdk, emulator: await this.emulatorLookup.path }
  }

  require(): AndroidSdkPaths {
    const sdk = this.resolve()
    if (!sdk) {
      throw new EmulatorError('emulator_error', emulatorFailureText('androidSdkMissing'))
    }
    return sdk
  }
}
