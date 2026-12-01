import { cp } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import { expect, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import { EMULATOR_ATTACH_RPC_TIMEOUT_MS } from '../../../src/shared/emulator/emulator-attach-timeouts'
import { test } from '../desktop/electron-fixtures/orca-app'
import {
  attachRepoAndOpenTerminal,
  createRestartSession
} from '../desktop/electron-fixtures/orca-restart'

const targetAvd = process.env.ORCA_E2E_ANDROID_RESTART_AVD
const peerAvd = process.env.ORCA_E2E_ANDROID_PEER_AVD
const viewport = { width: 1440, height: 900 }
type Device = { id: string; state: string; avdName?: string; instanceId?: string }

test.skip(
  !targetAvd || !peerAvd,
  'Set ORCA_E2E_ANDROID_RESTART_AVD and ORCA_E2E_ANDROID_PEER_AVD to disposable AVD names.'
)

function sidebar(page: Page) {
  return page.locator('[data-right-sidebar-panel] [data-emulator-pane]')
}

async function expectLive(page: Page, name: string): Promise<void> {
  const panel = sidebar(page)
  await expect(panel.getByRole('combobox', { name: 'Choose emulator' })).toContainText(name, {
    timeout: EMULATOR_ATTACH_RPC_TIMEOUT_MS
  })
  await expect(panel.locator('canvas[data-emulator-video-frame]')).toBeVisible({
    timeout: EMULATOR_ATTACH_RPC_TIMEOUT_MS
  })
  await expect(panel.getByRole('status')).toHaveText('Connected')
}

test('restarts the selected Android guest after a desktop relaunch while its peer keeps running @golden', async ({
  seededRepoPath
}, testInfo) => {
  // The journey performs up to three real cold boots, with a graceful desktop quit between boots.
  test.setTimeout(3 * EMULATOR_ATTACH_RPC_TIMEOUT_MS + 60_000)
  if (!targetAvd || !peerAvd || targetAvd === peerAvd) {
    throw new Error('Two distinct disposable AVDs are required.')
  }
  const session = createRestartSession(testInfo)
  const cli = async <T>(...args: string[]): Promise<T> => {
    const { code, stdout, stderr } = await runProcess({
      program: process.execPath,
      args: [path.resolve('out/cli/index.js'), 'emulator', ...args, '--json'],
      env: { ...process.env, ORCA_USER_DATA_PATH: session.userDataDir },
      timeoutMs: EMULATOR_ATTACH_RPC_TIMEOUT_MS
    })
    expect(code, stderr || stdout).toBe(0)
    const response: { result: T } = JSON.parse(stdout)
    return response.result
  }
  const devices = () => cli<Device[]>('devices', '--worktree', 'all')
  const instance = (rows: Device[], name: string) =>
    rows.find((row) => row.avdName === name && row.instanceId)?.instanceId
  const launched = new Set<string>()
  let app: ElectronApplication | undefined
  try {
    const cache = process.env.ORCA_E2E_ANDROID_SCRCPY_CACHE
    if (cache) {
      await cp(cache, path.join(session.userDataDir, 'scrcpy'), { recursive: true })
    }
    const first = await session.launch()
    app = first.app
    await first.page.setViewportSize(viewport)
    const worktreeId = await attachRepoAndOpenTerminal(first.page, seededRepoPath)
    const initial = await devices()
    for (const name of [peerAvd, targetAvd]) {
      expect(initial).toContainEqual(expect.objectContaining({ id: name, state: 'shutdown' }))
      expect(instance(initial, name)).toBeUndefined()
    }
    await first.page.getByRole('button', { name: 'Toggle emulator panel' }).click()
    for (const name of [peerAvd, targetAvd]) {
      await sidebar(first.page).getByRole('combobox', { name: 'Choose emulator' }).click()
      const option = first.page
        .getByRole('option')
        .filter({ has: first.page.getByText(name, { exact: true }) })
      launched.add(name)
      await option.click()
      await expectLive(first.page, name)
    }
    const before = await devices()
    const target = instance(before, targetAvd)
    const peer = instance(before, peerAvd)
    if (!target || !peer || target === peer) {
      throw new Error('Expected two distinct running instances.')
    }
    await session.close(app)
    app = undefined

    const second = await session.launch()
    app = second.app
    await second.page.setViewportSize(viewport)
    await expectLive(second.page, targetAvd)
    const restored = await devices()
    expect(instance(restored, targetAvd)).toBe(target)
    expect(instance(restored, peerAvd)).toBe(peer)
    await sidebar(second.page).getByRole('button', { name: 'Device actions' }).click()
    await second.page.getByRole('menuitem', { name: 'Restart emulator' }).click()
    await expect
      .poll(
        async () => {
          const selected = await cli<{ sessions: { instanceId?: string }[] }>(
            'list',
            '--worktree',
            `id:${worktreeId}`
          )
          const replacement = instance(await devices(), targetAvd)
          return (
            !!replacement &&
            replacement !== target &&
            selected.sessions[0]?.instanceId === replacement
          )
        },
        { timeout: EMULATOR_ATTACH_RPC_TIMEOUT_MS }
      )
      .toBe(true)
    await expectLive(second.page, targetAvd)
    expect(instance(await devices(), peerAvd)).toBe(peer)
  } finally {
    try {
      if (launched.size) {
        app ??= (await session.launch()).app
        for (const row of await devices()) {
          if (row.avdName && launched.has(row.avdName) && row.instanceId) {
            await cli('shutdown', '--device', row.instanceId, '--worktree', 'all')
          }
        }
      }
    } finally {
      await session.dispose(app)
    }
  }
})
