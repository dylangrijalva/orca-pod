import { expect, it, vi } from 'vitest'
import { scrcpyVideoRegistry } from '../scrcpy-video-registry'
import { AndroidStreamController } from './android-stream-controller'

it('retains one live helper with a fresh display ID and expires only the unclaimed helper', async () => {
  vi.useFakeTimers()
  const opened: string[] = []
  const closed: string[] = []
  const controller = new AndroidStreamController({
    sdk: () => ({ adb: 'adb', sdkRoot: null, emulator: null }),
    ensureJar: async () => 'server.jar',
    maxSize: 720,
    runner: async () => {
      throw new Error('unexpected ADB command')
    },
    startStreamSession: async ({ serial, instanceId }) => {
      opened.push(serial)
      let id = scrcpyVideoRegistry.register(serial, instanceId, () => closed.push(serial))
      const bytes = Uint8Array.of(1).buffer
      scrcpyVideoRegistry.pushFrame(id, { config: true, keyFrame: false, pts: '0', bytes })
      scrcpyVideoRegistry.pushFrame(id, { config: false, keyFrame: true, pts: '1', bytes })
      return {
        info: { deviceUdid: serial, instanceId, streamUrl: `scrcpy://${id}`, wsUrl: '' },
        handle: {
          close: () => scrcpyVideoRegistry.stop(id),
          renewDisplay: () => {
            id = scrcpyVideoRegistry.renewDisplay(id)!
            return `scrcpy://${id}`
          }
        }
      }
    }
  })
  try {
    const a = await controller.start('emulator-5554', 'first')
    const b = await controller.start('emulator-5556', 'second')
    controller.releaseAfterSwitch(a)
    expect(controller.isReusable(a)).toBe(false)
    const reclaimed = await controller.start('emulator-5554', 'first')
    expect(reclaimed.streamUrl).not.toBe(a.streamUrl)
    expect(opened).toEqual(['emulator-5554', 'emulator-5556'])
    controller.releaseAfterSwitch(b)
    vi.advanceTimersByTime(60_000)
    expect(closed).toEqual(['emulator-5556'])
    expect(controller.isReusable(reclaimed)).toBe(true)

    const replacement = await controller.start('emulator-5556', 'replacement')
    controller.releaseAfterSwitch(reclaimed)
    controller.releaseAfterSwitch(replacement)
    expect(closed).toEqual(['emulator-5556', 'emulator-5554'])
    controller.dispose()
    expect(closed).toEqual(['emulator-5556', 'emulator-5554', 'emulator-5556'])
  } finally {
    controller.dispose()
    vi.useRealTimers()
  }
})
