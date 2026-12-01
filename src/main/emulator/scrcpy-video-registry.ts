import { randomUUID } from 'node:crypto'
import type { ScrcpyVideoMeta } from './android/scrcpy-video-frame-parser'
import type { ScrcpyControlTarget } from './android/scrcpy-stream-session'

// Cache metadata, decoder config, and the current GOP for late subscribers. The entry also
// holds the session's control channel so input reaches the server that produces the video.

// A late decoder can only replay a complete run from a keyframe.
const MAX_GOP_FRAMES = 120
const MAX_GOP_BYTES = 8 * 1024 * 1024

export type ScrcpyVideoFrameMessage = {
  config: boolean
  keyFrame: boolean
  pts: string
  bytes: ArrayBuffer
}

export type ScrcpyVideoEvent =
  | { type: 'meta'; meta: ScrcpyVideoMeta }
  | { type: 'frame'; frame: ScrcpyVideoFrameMessage }
  // The scrcpy session is gone; subscribers must restart it rather than wait for frames.
  | { type: 'end' }

export type ScrcpyVideoSubscriber = (event: ScrcpyVideoEvent) => void

type RegistryEntry = {
  serial: string
  instanceId?: string
  meta?: ScrcpyVideoMeta
  config?: ScrcpyVideoFrameMessage
  gop: ScrcpyVideoFrameMessage[]
  gopBytes: number
  subscribers: Set<ScrcpyVideoSubscriber>
  close: () => void
  setVideoPaused?: (paused: boolean) => void
  control?: ScrcpyControlTarget
  retired?: boolean
  decoderFailed?: boolean
}

export class ScrcpyVideoRegistry {
  private readonly entries = new Map<string, RegistryEntry>()

  register(
    serial: string,
    instanceId: string | undefined,
    close: () => void,
    setVideoPaused?: (paused: boolean) => void
  ): string {
    const streamId = randomUUID()
    this.entries.set(streamId, {
      serial,
      instanceId,
      subscribers: new Set(),
      gop: [],
      gopBytes: 0,
      close,
      setVideoPaused
    })
    return streamId
  }

  controlForDevice(serial: string, instanceId?: string): ScrcpyControlTarget | null {
    for (const entry of this.entries.values()) {
      if (
        !entry.retired &&
        entry.serial === serial &&
        (!instanceId || instanceId === entry.instanceId)
      ) {
        return entry.control ?? null
      }
    }
    return null
  }

  attachControl(deviceId: string, control: ScrcpyControlTarget): void {
    const entry = this.entries.get(deviceId)
    if (entry) {
      entry.control = control
      entry.setVideoPaused?.(entry.subscribers.size === 0)
    }
  }

  control(deviceId: string): ScrcpyControlTarget | null {
    return this.entries.get(deviceId)?.control ?? null
  }

  renewDisplay(deviceId: string): string | null {
    const entry = this.entries.get(deviceId)
    if (!entry || !this.canReplay(deviceId)) {
      return null
    }
    this.entries.delete(deviceId)
    const nextId = randomUUID()
    this.entries.set(nextId, entry)
    const subscribers = [...entry.subscribers]
    entry.subscribers.clear()
    entry.setVideoPaused?.(true)
    for (const subscriber of subscribers) {
      subscriber({ type: 'end' })
    }
    return nextId
  }

  pushMeta(deviceId: string, meta: ScrcpyVideoMeta): void {
    const entry = this.entries.get(deviceId)
    if (!entry) {
      return
    }
    entry.meta = meta
    for (const subscriber of entry.subscribers) {
      subscriber({ type: 'meta', meta })
    }
  }

  pushFrame(deviceId: string, frame: ScrcpyVideoFrameMessage): void {
    const entry = this.entries.get(deviceId)
    if (!entry) {
      return
    }
    if (frame.config) {
      entry.config = frame
      entry.gop = []
      entry.gopBytes = 0
    } else if (frame.keyFrame || entry.gop.length > 0) {
      if (frame.keyFrame) {
        entry.gop = []
        entry.gopBytes = 0
      }
      entry.gopBytes += frame.bytes.byteLength
      if (entry.gop.length < MAX_GOP_FRAMES && entry.gopBytes <= MAX_GOP_BYTES) {
        entry.gop.push(frame)
      } else {
        entry.gop = []
        entry.gopBytes = 0
      }
    }
    for (const subscriber of entry.subscribers) {
      subscriber({ type: 'frame', frame })
    }
  }

  subscribe(deviceId: string, subscriber: ScrcpyVideoSubscriber): () => void {
    const entry = this.entries.get(deviceId)
    if (!entry || entry.retired) {
      subscriber({ type: 'end' })
      return () => {}
    }
    if (entry.meta) {
      subscriber({ type: 'meta', meta: entry.meta })
    }
    if (entry.config) {
      subscriber({ type: 'frame', frame: entry.config })
    }
    for (const frame of entry.gop) {
      subscriber({ type: 'frame', frame })
    }
    entry.subscribers.add(subscriber)
    entry.setVideoPaused?.(false)
    return () => {
      if (entry.subscribers.delete(subscriber) && entry.subscribers.size === 0) {
        if (entry.retired) {
          this.stop(deviceId)
        } else {
          entry.setVideoPaused?.(true)
        }
      }
    }
  }

  stop(deviceId: string): void {
    const entry = this.entries.get(deviceId)
    if (!entry) {
      return
    }
    this.entries.delete(deviceId)
    entry.close()
    for (const subscriber of entry.subscribers) {
      subscriber({ type: 'end' })
    }
    entry.subscribers.clear()
  }

  canReplay(deviceId: string): boolean {
    const entry = this.entries.get(deviceId)
    return (
      !!entry?.config && entry.gop[0]?.keyFrame === true && !entry.retired && !entry.decoderFailed
    )
  }

  markDecoderFailed(deviceId: string): void {
    const entry = this.entries.get(deviceId)
    if (entry) {
      entry.decoderFailed = true
    }
  }

  retireWhileViewed(deviceId: string): boolean {
    const entry = this.entries.get(deviceId)
    if (!entry?.subscribers.size) {
      return false
    }
    entry.retired = true
    return true
  }

  stopRetired(serial?: string, instanceId?: string): void {
    for (const [id, entry] of this.entries) {
      if (
        entry.retired &&
        (!serial || entry.serial === serial) &&
        (!instanceId || entry.instanceId === instanceId)
      ) {
        this.stop(id)
      }
    }
  }
}

export const scrcpyVideoRegistry = new ScrcpyVideoRegistry()
