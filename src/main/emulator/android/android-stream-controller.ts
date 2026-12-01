import type { EmulatorSessionInfo } from '../emulator-types'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidStreamHandle, StartAndroidStream } from './android-stream-session-starter'
import { scrcpyVideoRegistry } from '../scrcpy-video-registry'

const WARM_DISPLAY_MS = 60_000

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
  private warm: { serial: string; claim: StreamClaim; timer: NodeJS.Timeout } | null = null
  private disposed = false

  constructor(private readonly deps: AndroidStreamControllerDeps) {}

  start(serial: string, instanceId?: string, transportId?: string): Promise<EmulatorSessionInfo> {
    if (this.disposed) {
      return Promise.reject(new Error('Android display service is closing.'))
    }
    const previous = this.claims.get(serial)
    if (
      previous &&
      previous.instanceId === instanceId &&
      (!previous.info || this.isReusable(previous.info))
    ) {
      this.cancelExpiry(previous)
      return previous.info ? Promise.resolve(previous.info) : previous.result
    }
    if (
      previous?.info &&
      previous.instanceId === instanceId &&
      scrcpyVideoRegistry.retireWhileViewed(previous.info.streamUrl.slice('scrcpy://'.length))
    ) {
      this.cancelExpiry(previous)
      this.claims.delete(serial)
    } else {
      this.closeCurrent(serial)
    }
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
      scrcpyVideoRegistry.canReplay(info.streamUrl.slice('scrcpy://'.length))
    )
  }

  stop(serial: string, instanceId?: string): void {
    scrcpyVideoRegistry.stopRetired(serial, instanceId)
    this.closeCurrent(serial, instanceId)
  }

  private closeCurrent(serial: string, instanceId?: string): void {
    const claim = this.claims.get(serial)
    if (claim && (!instanceId || claim.instanceId === instanceId)) {
      this.cancelExpiry(claim)
      this.claims.delete(serial)
      claim.lifetime.abort()
      claim.handle?.close()
    }
  }

  releaseAfterSwitch(info: EmulatorSessionInfo): void {
    const serial = info.deviceUdid
    const claim = this.claims.get(serial)
    if (!claim?.info || claim.info.streamUrl !== info.streamUrl) {
      return
    }
    const streamUrl = info.instanceId && claim.handle?.renewDisplay?.()
    if (!streamUrl) {
      this.closeCurrent(serial, info.instanceId)
      return
    }
    if (this.warm) {
      this.closeCurrent(this.warm.serial, this.warm.claim.instanceId)
    }
    claim.info = { ...claim.info, streamUrl }
    const timer = setTimeout(() => {
      if (this.warm?.timer === timer && this.claims.get(serial) === claim) {
        this.closeCurrent(serial, claim.instanceId)
      }
    }, WARM_DISPLAY_MS)
    timer.unref()
    this.warm = { serial, claim, timer }
  }

  dispose(): void {
    this.disposed = true
    scrcpyVideoRegistry.stopRetired()
    for (const serial of this.claims.keys()) {
      this.stop(serial)
    }
  }

  private cancelExpiry(claim: StreamClaim): void {
    if (this.warm?.claim === claim) {
      clearTimeout(this.warm.timer)
      this.warm = null
    }
  }
}
