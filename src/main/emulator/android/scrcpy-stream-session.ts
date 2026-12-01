import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@orca/process-host'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import { androidTransportArgs, runnerForAndroidTarget } from './android-instance-identity'
import { connect, type Socket } from 'node:net'
import { randomBytes } from 'node:crypto'
import { RelayFrameBuffer } from '../../../shared/remote-runtime/relay/relay-frame-buffer'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import {
  deployScrcpyServer,
  scrcpyRemoveForwardArgs,
  startScrcpyServerArgs
} from './scrcpy-server-deploy'
import {
  parseScrcpyVideoFrames,
  parseScrcpyVideoMeta,
  type ScrcpyVideoFrame,
  type ScrcpyVideoMeta
} from './scrcpy-video-frame-parser'
import { parseH264SpsPictureSize, type H264PictureSize } from './h264-sps-picture-size'
import { emulatorProbe, emulatorProbeError } from '../emulator-probe'

// Handshake and server options must match the pinned scrcpy protocol version.

const DEVICE_NAME_BYTES = 64
const DUMMY_BYTE = 1
const DYNAMIC_FORWARD_PORT = 0

export type ScrcpyStreamCallbacks = {
  onMeta: (meta: ScrcpyVideoMeta) => void
  onFrame: (frame: ScrcpyVideoFrame) => void
  onError: (message: string) => void
  onClose: () => void
}

export type ScrcpyStreamOptions = {
  runner: AndroidCommandRunner
  sdk: AndroidSdkPaths
  serial: string
  transportId?: string
  signal: AbortSignal
  localJarPath: string
  localPort?: number
  maxSize?: number
}

export type ScrcpyControlTarget = {
  // Touch positions must carry this size; the server drops events sized for another frame.
  videoSize(): H264PictureSize | null
  sendControl(message: Buffer): boolean
  /** True when the server can add a UHID keyboard without changing the device's keyboard configuration. */
  readonly uhidKeyboard?: boolean
}

function newScid(): string {
  // scrcpy expects a signed 32-bit scid formatted as eight hex digits.
  return (randomBytes(4).readUInt32BE(0) & 0x7fffffff).toString(16).padStart(8, '0')
}

export class ScrcpyStreamSession implements ScrcpyControlTarget {
  private server: ChildProcess | null = null
  private videoSocket: Socket | null = null
  private controlSocket: Socket | null = null
  private readonly pendingVideo = new RelayFrameBuffer()
  private metaSeen = false
  private keyFrameSeen = false
  private controlReady = false
  private forwardCreated = false
  private currentVideoSize: H264PictureSize | null = null
  private closed = false
  private readonly ready: Promise<void>
  private resolveReady: (() => void) | null = null
  private rejectReady: ((error: Error) => void) | null = null
  uhidKeyboard = false

  private constructor(
    private readonly options: ScrcpyStreamOptions,
    private readonly callbacks: ScrcpyStreamCallbacks,
    private readonly scid: string,
    private port: number
  ) {
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve
      this.rejectReady = reject
    })
  }

  static async start(
    options: ScrcpyStreamOptions,
    callbacks: ScrcpyStreamCallbacks
  ): Promise<ScrcpyStreamSession> {
    const scid = newScid()
    const port = options.localPort ?? DYNAMIC_FORWARD_PORT
    emulatorProbe('scrcpy.start', { serial: options.serial, port, scid })
    const session = new ScrcpyStreamSession(
      { ...options, runner: runnerForAndroidTarget(options.runner, options) },
      callbacks,
      scid,
      port
    )
    try {
      const deployed = await deployScrcpyServer(session.options, scid, port)
      session.port = deployed.port
      session.forwardCreated = true
      session.uhidKeyboard = deployed.uhidKeyboard
      options.signal.throwIfAborted()
      session.spawnServer()
      session.openVideoSocket(0)
      const abort = () => session.fail('Android display startup was cancelled.')
      options.signal.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(
        () => session.fail('Timed out connecting Android video and input.'),
        15_000
      )
      try {
        await session.ready
      } finally {
        clearTimeout(timeout)
        options.signal.removeEventListener('abort', abort)
      }
    } catch (error) {
      session.close()
      throw error
    }
    return session
  }

  private spawnServer(): void {
    const { sdk, serial, maxSize } = this.options
    // The command runner's timeout is unsuitable for the long-running server.
    this.server = spawnProcess({
      program: sdk.adb,
      args: androidTransportArgs(
        startScrcpyServerArgs(serial, { scid: this.scid, maxSize }),
        this.options
      ),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const serverLog = createOutputSink(1_000, 'tail')
    this.server.stdout?.on('data', serverLog.write)
    this.server.stderr?.on('data', serverLog.write)
    this.server.on('error', (error) => this.fail(error.message))
    this.server.on('exit', (code) => {
      emulatorProbe('scrcpy.server.exit', { code, log: serverLog.text().trim() })
      if (!this.keyFrameSeen || !this.controlReady) {
        this.fail('scrcpy server exited before the video stream started')
        return
      }
      this.close()
    })
  }

  // adb can accept TCP before scrcpy is ready; require its dummy byte before connecting control.
  private openVideoSocket(attempt: number): void {
    if (this.closed) {
      return
    }
    const socket = connect(this.port, '127.0.0.1')
    this.videoSocket = socket
    // error and close can both fire; settle once to avoid duplicate retry chains.
    let settled = false
    const retry = (): void => {
      if (settled || this.closed) {
        return
      }
      settled = true
      socket.destroy()
      if (attempt >= 100) {
        emulatorProbeError('scrcpy.socket.fail', new Error('no data'), { attempt })
        this.fail('scrcpy video stream did not start')
        return
      }
      setTimeout(() => this.openVideoSocket(attempt + 1), 100)
    }
    socket.once('data', (chunk: Buffer) => {
      if (settled || this.closed) {
        return
      }
      settled = true
      socket.setTimeout(0)
      emulatorProbe('scrcpy.video.connected', { attempt, bytes: chunk.length })
      this.videoSocket = socket
      socket.on('data', (next: Buffer) => this.handleVideoChunk(next))
      socket.on('error', (error) => this.fail(error.message))
      socket.once('close', () => this.fail('Android video connection closed.'))
      this.handleVideoChunk(chunk)
      this.openControlSocket()
    })
    socket.once('error', retry)
    socket.once('close', retry)
    // Retry accepted connections that never deliver the readiness byte.
    socket.setTimeout(2000, retry)
  }

  private openControlSocket(): void {
    if (this.closed) {
      return
    }
    const socket = connect(this.port, '127.0.0.1')
    // Touch messages are tiny; Nagle would hold them back behind unacknowledged writes.
    socket.setNoDelay(true)
    socket.once('connect', () => {
      this.controlReady = true
      this.checkReady()
    })
    socket.on('error', (error) => this.fail(error.message))
    socket.once('close', () =>
      this.fail(
        this.keyFrameSeen
          ? 'Android input connection closed.'
          : 'The Android display closed before producing a frame. Check that the device can record its screen using H.264.'
      )
    )
    // Device messages (UHID keyboard LED reports, clipboard) are unused; reading them keeps them from backing up.
    socket.on('data', () => {})
    this.controlSocket = socket
  }

  private handleVideoChunk(chunk: Buffer): void {
    const buffer = this.pendingVideo
    if (chunk.length > 0) {
      // Socket chunks and emitted frames must not share mutable pending storage.
      buffer.append(Buffer.from(chunk))
    }
    // The first socket carries a 1-byte readiness marker + the 64-byte device name.
    if (!this.metaSeen) {
      const headerLen = DUMMY_BYTE + DEVICE_NAME_BYTES
      if (buffer.length < headerLen + 12) {
        return
      }
      buffer.discard(headerLen)
      const meta = parseScrcpyVideoMeta(buffer.peek(12))!
      this.metaSeen = true
      this.currentVideoSize = { width: meta.width, height: meta.height }
      emulatorProbe('scrcpy.meta', meta)
      this.callbacks.onMeta(meta)
      buffer.discard(12)
    }
    // Route malformed frames through session teardown instead of throwing from the data listener.
    let frames: ScrcpyVideoFrame[]
    try {
      frames = parseScrcpyVideoFrames(buffer)
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error))
      return
    }
    for (const frame of frames) {
      if (frame.config) {
        this.updateVideoSize(frame.data)
      }
      if (frame.keyFrame) {
        this.keyFrameSeen = true
      }
      this.callbacks.onFrame(frame)
    }
    this.checkReady()
  }

  private checkReady(): void {
    if (this.keyFrameSeen && this.controlReady) {
      this.resolveReady?.()
      this.resolveReady = null
      this.rejectReady = null
    }
  }

  // The encoder restarts with a new SPS when the device rotates.
  private updateVideoSize(config: Buffer): void {
    const size = parseH264SpsPictureSize(config)
    const current = this.currentVideoSize
    if (!size || (size.width === current?.width && size.height === current.height)) {
      return
    }
    this.currentVideoSize = size
    emulatorProbe('scrcpy.video.size', { serial: this.options.serial, ...size })
  }

  setVideoPaused(paused: boolean): void {
    if (paused) {
      this.videoSocket?.pause()
    } else {
      this.videoSocket?.resume()
    }
  }

  videoSize(): H264PictureSize | null {
    return this.currentVideoSize
  }

  // Returns false once the control socket is gone so callers can fall back to adb.
  sendControl(message: Buffer): boolean {
    const socket = this.controlSocket
    if (this.closed || !socket || socket.destroyed) {
      return false
    }
    socket.write(message)
    return true
  }

  private fail(message: string): void {
    if (this.closed) {
      return
    }
    emulatorProbeError('scrcpy.fail', new Error(message), { serial: this.options.serial })
    this.rejectReady?.(new Error(message))
    this.resolveReady = null
    this.rejectReady = null
    this.callbacks.onError(message)
    this.close()
  }

  close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    emulatorProbe('scrcpy.close', { serial: this.options.serial })
    this.videoSocket?.destroy()
    this.controlSocket?.destroy()
    this.server?.kill()
    if (this.forwardCreated) {
      void this.options
        .runner(this.options.sdk.adb, scrcpyRemoveForwardArgs(this.options.serial, this.port))
        .catch(() => {})
    }
    this.callbacks.onClose()
  }
}
