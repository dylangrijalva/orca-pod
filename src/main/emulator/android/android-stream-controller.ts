import type { EmulatorSessionInfo } from '../emulator-types'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidStreamHandle, StartAndroidStream } from './android-stream-session-starter'
import { scrcpyVideoRegistry } from '../scrcpy-video-registry'

export type AndroidStreamControllerDeps = {
  runner: AndroidCommandRunner
  sdk: () => AndroidSdkPaths
  ensureJar: () => Promise<string>
  startStreamSession: StartAndroidStream
  maxSize: number
}

type StreamClaim = {
  instanceId?: string
  result: Promise<EmulatorSessionInfo>
  lifetime: AbortController
  info?: EmulatorSessionInfo
  handle?: AndroidStreamHandle
}

export class AndroidStreamController {
  private readonly claims = new Map<string, StreamClaim>()

  constructor(private readonly deps: AndroidStreamControllerDeps) {}

  start(serial: string, instanceId?: string, transportId?: string): Promise<EmulatorSessionInfo> {
    const previous = this.claims.get(serial)
    if (
      previous &&
      previous.instanceId === instanceId &&
      (!previous.info || this.isReusable(previous.info))
    ) {
      return previous.result
    }
    this.stop(serial)
    const lifetime = new AbortController()
    const result = this.begin(serial, instanceId, transportId, lifetime.signal)
    const claim: StreamClaim = { instanceId, result, lifetime }
    this.claims.set(serial, claim)
    return result
  }

  private async begin(
    serial: string,
    instanceId: string | undefined,
    transportId: string | undefined,
    signal: AbortSignal
  ): Promise<EmulatorSessionInfo> {
    try {
      const jarPath = await this.deps.ensureJar()
      signal.throwIfAborted()
      const { info, handle } = await this.deps.startStreamSession({
        runner: this.deps.runner,
        sdk: this.deps.sdk(),
        serial,
        instanceId,
        transportId,
        signal,
        jarPath,
        maxSize: this.deps.maxSize
      })
      const claim = this.claims.get(serial)
      if (!claim || claim.lifetime.signal !== signal) {
        handle.close()
        throw new Error('Android display session was replaced.')
      }
      claim.info = info
      claim.handle = handle
      return info
    } catch (error) {
      if (this.claims.get(serial)?.lifetime.signal === signal) {
        this.claims.delete(serial)
      }
      throw error
    }
  }

  isReusable(info: EmulatorSessionInfo): boolean {
    const current = this.claims.get(info.deviceUdid)?.info
    return (
      !!current &&
      current.instanceId === info.instanceId &&
      current.streamUrl === info.streamUrl &&
      scrcpyVideoRegistry.has(info.streamUrl.slice('scrcpy://'.length))
    )
  }

  stop(serial: string, instanceId?: string): void {
    const claim = this.claims.get(serial)
    if (claim && (!instanceId || claim.instanceId === instanceId)) {
      this.claims.delete(serial)
      claim.lifetime.abort()
      claim.handle?.close()
    }
  }
}
