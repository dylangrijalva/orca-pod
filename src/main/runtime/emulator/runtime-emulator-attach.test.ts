import { describe, expect, it } from 'vitest'
import type { EmulatorBridge } from '../../emulator/emulator-bridge'
import type { EmulatorSessionInfo } from '../../emulator/emulator-types'
import type { RuntimeEmulatorCommandHost } from './runtime-emulator-commands'
import { RuntimeEmulatorAttach } from './runtime-emulator-attach'

const agentAndroid: EmulatorSessionInfo = {
  deviceUdid: 'emulator-5554',
  instanceId: 'android-instance:emulator-5554:1:01234567-89ab-cdef-0123-456789abcdef',
  streamUrl: 'scrcpy://emulator-5554',
  wsUrl: '',
  backend: 'android'
}

/** A workspace whose agent attached an Android emulator, whose stream may have exited since;
 *  `late`: the agent attaches only while the desktop's attach is listing devices. */
function agentWorkspace(
  reusable: boolean,
  late = false,
  resolveEmulatorWorkspaceId = async (selector: string) => selector
) {
  const stopped: string[] = []
  let agentAttached = !late
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fake of only the bridge calls attach makes on these paths.
  const bridge = {
    getActiveForWorktree: () => (agentAttached ? agentAndroid : null),
    getReusableActiveForWorktree: async () => (reusable && agentAttached ? agentAndroid : null),
    listAllDevices: async () => {
      agentAttached = true
      return [
        { id: 'IOS-1', name: 'iPhone', backend: 'ios', state: 'booted', isAvailable: true },
        {
          id: 'emulator-5554',
          name: 'Pixel',
          backend: 'android',
          state: 'booted',
          isAvailable: true
        }
      ]
    },
    stopActiveForSwitch: async (worktreeId: string) => void stopped.push(worktreeId),
    acquireHelperForDevice: async () => {
      throw new Error('no device should start')
    }
  } as unknown as EmulatorBridge
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fake of only the host calls attach makes.
  const host = {
    getSettings: () => ({}),
    resolveEmulatorWorkspaceId
  } as unknown as RuntimeEmulatorCommandHost
  const attach = new RuntimeEmulatorAttach(
    host,
    () => bridge,
    () => {}
  )
  return { attach, stopped }
}

describe('a backend-limited emulator attach', () => {
  it('restores a settled workspace while a different workspace is still attaching', async () => {
    const slow = Promise.withResolvers<string>()
    const { attach } = agentWorkspace(true, false, async (selector) =>
      selector === 'slow' ? slow.promise : selector
    )
    const background = attach.attach({ worktree: 'slow' })
    try {
      await attach.attach({ worktree: 'ready' })
      const restored = await attach.attach({
        worktree: 'ready',
        device: agentAndroid.instanceId,
        backend: 'android',
        restoreOnly: true
      })
      expect(restored.info?.instanceId).toBe(agentAndroid.instanceId)
    } finally {
      slow.resolve('slow')
      await background
    }
  })

  it.each([true, false])(
    "never switches away another backend's session (stream live: %s)",
    async (reusable) => {
      const { attach, stopped } = agentWorkspace(reusable)

      await expect(
        attach.attach({ worktree: 'wt', backend: 'ios', userInitiated: true })
      ).rejects.toMatchObject({ code: 'emulator_backend_unsupported' })
      await expect(
        attach.attach({ worktree: 'wt', backend: 'ios', device: 'emulator-5554' })
      ).rejects.toMatchObject({ code: 'emulator_backend_unsupported' })
      expect(stopped).toEqual([])
    }
  )

  it("never switches away another backend's session that attached while it was choosing", async () => {
    const { attach, stopped } = agentWorkspace(false, true)

    await expect(attach.attach({ worktree: 'wt', backend: 'ios' })).rejects.toMatchObject({
      code: 'emulator_backend_unsupported'
    })
    expect(stopped).toEqual([])
  })
})
