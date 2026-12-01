import { expect, it } from 'vitest'
import { ScrcpyVideoRegistry, type ScrcpyVideoEvent } from './scrcpy-video-registry'

it('keeps an unseedable display serving existing viewers until the last disconnect', () => {
  const registry = new ScrcpyVideoRegistry()
  let closed = false
  const id = registry.register('emulator-5554', 'instance', () => {
    closed = true
  })
  const bytes = Uint8Array.of(7).buffer
  registry.pushFrame(id, { config: true, keyFrame: false, pts: '0', bytes })
  registry.pushFrame(id, { config: false, keyFrame: true, pts: '1', bytes })
  expect(registry.canReplay(id)).toBe(true)
  const existing: ScrcpyVideoEvent[] = []
  const leave = registry.subscribe(id, (event) => existing.push(event))
  for (let pts = 2; pts <= 121; pts++) {
    registry.pushFrame(id, { config: false, keyFrame: false, pts: String(pts), bytes })
  }
  expect(registry.canReplay(id)).toBe(false)
  expect(registry.renewDisplay(id)).toBeNull()
  expect(registry.retireWhileViewed(id)).toBe(true)
  const late: ScrcpyVideoEvent[] = []
  registry.subscribe(id, (event) => late.push(event))
  expect(late).toEqual([{ type: 'end' }])
  const frame = { config: false, keyFrame: false, pts: '122', bytes }
  registry.pushFrame(id, frame)
  expect(existing.at(-1)).toEqual({ type: 'frame', frame })
  expect(closed).toBe(false)
  leave()
  expect(closed).toBe(true)
})

it('pauses an unobserved stream after startup and replays its first frame when displayed', () => {
  const registry = new ScrcpyVideoRegistry()
  let paused = false
  const id = registry.register(
    'emulator-5554',
    'instance',
    () => {},
    (value) => {
      paused = value
    }
  )
  const frame = { config: false, keyFrame: true, pts: '4', bytes: Uint8Array.of(1, 2).buffer }
  registry.pushFrame(id, frame)
  const control = { sendControl: () => true, videoSize: () => null }
  registry.attachControl(id, control)
  expect(paused).toBe(true)
  expect(registry.control(id)).toBe(control)
  const events: ScrcpyVideoEvent[] = []
  const unsubscribe = registry.subscribe(id, (event) => events.push(event))
  expect(paused).toBe(false)
  expect(events).toEqual([{ type: 'frame', frame }])
  unsubscribe()
  expect(paused).toBe(true)
})

it('isolates subscriptions and input when the same serial acquires a new display', () => {
  const registry = new ScrcpyVideoRegistry()
  const first = registry.register('emulator-5554', 'old-instance', () => {})
  const second = registry.register('emulator-5554', 'new-instance', () => {})
  const firstEvents: ScrcpyVideoEvent[] = []
  const secondEvents: ScrcpyVideoEvent[] = []
  registry.subscribe(first, (event) => firstEvents.push(event))
  registry.subscribe(second, (event) => secondEvents.push(event))
  const control = { sendControl: () => true, videoSize: () => null }
  registry.attachControl(second, control)
  registry.stop(first)
  registry.pushMeta(first, { codecId: 'h264', width: 360, height: 800 })
  registry.pushMeta(second, { codecId: 'h264', width: 800, height: 360 })

  expect(firstEvents).toEqual([{ type: 'end' }])
  expect(secondEvents).toEqual([
    { type: 'meta', meta: { codecId: 'h264', width: 800, height: 360 } }
  ])
  expect(registry.control(first)).toBeNull()
  expect(registry.controlForDevice('emulator-5554', 'old-instance')).toBeNull()
  expect(registry.controlForDevice('emulator-5554', 'new-instance')).toBe(control)
})
