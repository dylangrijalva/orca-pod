import type { EmulatorSessionInfo } from '../emulator-types'
import { scrcpyVideoRegistry } from '../scrcpy-video-registry'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { ScrcpyStreamSession } from './scrcpy-stream-session'
import { canSuspendScrcpyInput } from './scrcpy-input-queue'

export type AndroidStreamHandle = { close: () => void; renewDisplay?: () => string | null }

export type StartAndroidStreamParams = {
  runner: AndroidCommandRunner
  sdk: AndroidSdkPaths
  serial: string
  instanceId?: string
  transportId?: string
  signal: AbortSignal
  jarPath: string
  maxSize?: number
}

export type StartAndroidStream = (
  params: StartAndroidStreamParams
) => Promise<{ info: EmulatorSessionInfo; handle: AndroidStreamHandle }>

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(buffer.byteLength)
  new Uint8Array(arrayBuffer).set(buffer)
  return arrayBuffer
}

export const startAndroidStreamSession: StartAndroidStream = async ({
  runner,
  sdk,
  serial,
  instanceId,
  transportId,
  signal,
  jarPath,
  maxSize
}) => {
  let session: ScrcpyStreamSession | null = null
  // Register before startup so early config/keyframes enter the replay cache.
  let streamId = scrcpyVideoRegistry.register(
    serial,
    instanceId,
    () => session?.close(),
    (paused) => session?.setVideoPaused(paused)
  )
  try {
    session = await ScrcpyStreamSession.start(
      { runner, sdk, serial, transportId, signal, localJarPath: jarPath, maxSize },
      {
        onMeta: (meta) => scrcpyVideoRegistry.pushMeta(streamId, meta),
        onFrame: (frame) =>
          scrcpyVideoRegistry.pushFrame(streamId, {
            config: frame.config,
            keyFrame: frame.keyFrame,
            pts: frame.pts.toString(),
            bytes: toArrayBuffer(frame.data)
          }),
        onError: () => scrcpyVideoRegistry.stop(streamId),
        onClose: () => scrcpyVideoRegistry.stop(streamId)
      }
    )
  } catch (error) {
    scrcpyVideoRegistry.stop(streamId)
    throw error
  }
  scrcpyVideoRegistry.attachControl(streamId, session)

  let closed = false
  return {
    info: {
      deviceUdid: serial,
      instanceId,
      streamUrl: `scrcpy://${streamId}`,
      wsUrl: '',
      streamCodec: 'h264',
      backend: 'android'
    },
    handle: {
      renewDisplay: () => {
        if (!session || !canSuspendScrcpyInput(session)) {
          return null
        }
        const nextId = scrcpyVideoRegistry.renewDisplay(streamId)
        if (!nextId) {
          return null
        }
        streamId = nextId
        return `scrcpy://${streamId}`
      },
      close: () => {
        if (closed) {
          return
        }
        closed = true
        session?.close()
        scrcpyVideoRegistry.stop(streamId)
      }
    }
  }
}
