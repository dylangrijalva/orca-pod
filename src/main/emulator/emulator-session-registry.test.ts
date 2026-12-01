import { expect, it } from 'vitest'
import { EmulatorSessionRegistry } from './emulator-session-registry'
import type { EmulatorSessionInfo } from './emulator-types'

it('drops workspace selections for a stopped VM when its serial is reused', () => {
  const registry = new EmulatorSessionRegistry()
  const original: EmulatorSessionInfo = {
    backend: 'android',
    deviceUdid: 'emulator-5554',
    instanceId: 'first-boot',
    wsUrl: '',
    streamUrl: 'scrcpy://first'
  }
  registry.registerActive('login', original)
  registry.registerActive('cart', { ...original, streamUrl: 'scrcpy://reconnect' })
  expect(registry.getActiveForWorktree('login')?.instanceId).toBe('first-boot')

  registry.registerActive('cart', {
    ...original,
    instanceId: 'second-boot',
    streamUrl: 'scrcpy://second'
  })
  expect(registry.getActiveForWorktree('login')).toBeNull()
  expect(registry.getActiveForWorktree('cart')?.instanceId).toBe('second-boot')
})
