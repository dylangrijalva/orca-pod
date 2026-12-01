import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'

type Device = { id: string; name: string; state: string; instanceId?: string; avdName?: string }

const firstName = process.env.ORCA_E2E_ANDROID_AVD_A
const secondName = process.env.ORCA_E2E_ANDROID_AVD_B
const exec = promisify(execFile)

test.skip(!firstName || !secondName, 'Set ORCA_E2E_ANDROID_AVD_A/B to two disposable AVD names.')

test('two Android emulators keep independent input, workspace selections and lifetimes', async ({
  electronApp,
  orcaPage
}, testInfo) => {
  // Two real Android cold boots and serial-scoped teardown can exceed the desktop fixture budget.
  test.setTimeout(480_000)
  if (!firstName || !secondName || firstName === secondName) {
    throw new Error('Two distinct test AVDs are required.')
  }
  const profile = await electronApp.evaluate(({ app }) => app.getPath('userData'))
  const cli = async <T>(...args: string[]): Promise<T> => {
    const { stdout } = await exec(
      process.execPath,
      [path.resolve('out/cli/index.js'), 'emulator', ...args, '--json'],
      {
        env: { ...process.env, ORCA_USER_DATA_PATH: profile },
        timeout: 150_000
      }
    )
    const response: { result: T } = JSON.parse(stdout)
    return response.result
  }
  const devices = () => cli<Device[]>('devices', '--worktree', 'all')
  const initial = await devices()
  for (const name of [firstName, secondName]) {
    expect(initial.find((row) => row.id === name && row.state === 'shutdown')).toBeDefined()
  }
  const worktrees = await orcaPage.evaluate(() => {
    const state = window.__store!.getState()
    const active = state.activeWorktreeId
    return [
      active,
      Object.values(state.worktreesByRepo)
        .flat()
        .find((row) => row.id !== active)?.id
    ]
  })
  const [firstWorkspace, secondWorkspace] = worktrees
  expect(firstWorkspace && secondWorkspace).toBeTruthy()
  const scopeA = `id:${firstWorkspace}`
  const scopeB = `id:${secondWorkspace}`
  const toggle = orcaPage.getByRole('button', { name: 'Toggle right sidebar', exact: true }).first()
  const panel = orcaPage.locator('[data-right-sidebar-panel] [data-emulator-pane]')
  const picker = panel.getByRole('combobox', { name: 'Choose emulator' })
  const canvas = panel.locator('canvas[data-emulator-video-frame]')
  const select = async (name: string) => {
    await picker.click()
    await orcaPage
      .getByRole('option')
      .filter({ has: orcaPage.getByText(name, { exact: true }) })
      .click()
    await expect(picker).toContainText(name, { timeout: 150_000 })
    await expect(canvas).toBeVisible({ timeout: 150_000 })
  }
  try {
    await orcaPage.setViewportSize({ width: 1440, height: 900 })
    const emulators = orcaPage.getByRole('button', { name: 'Emulators', exact: true })
    if (!(await emulators.isVisible())) {
      await toggle.click()
    }
    await emulators.click()
    await select(firstName)
    await cli('attach', secondName, '--worktree', scopeB)
    const both = await devices()
    const first = both.find((d) => d.avdName === firstName)
    const second = both.find((d) => d.avdName === secondName)
    if (!first?.instanceId || !second?.instanceId) {
      throw new Error('Missing running instance identity.')
    }
    expect(first.id).not.toBe(second.id)

    const switchStart = performance.now()
    await select(secondName)
    await testInfo.attach('booted-device-switch-ms', {
      body: String(Math.round(performance.now() - switchStart)),
      contentType: 'text/plain'
    })
    await select(firstName)
    const selected = async (scope: string) =>
      (await cli<{ sessions: { instanceId: string }[] }>('list', '--worktree', scope)).sessions[0]
        ?.instanceId
    expect(await Promise.all([selected(scopeA), selected(scopeB)])).toEqual([
      first.instanceId,
      second.instanceId
    ])
    const shell = (scope: string, cmd: string) =>
      cli<string>('exec', '--command', cmd, '--worktree', scope)
    await Promise.all(
      [scopeA, scopeB].map(async (scope) => {
        await shell(scope, 'input keyevent KEYCODE_WAKEUP')
        await shell(scope, 'wm dismiss-keyguard')
        await shell(scope, 'am start -W -a android.settings.SETTINGS')
      })
    )
    await panel.getByRole('button', { name: 'Home', exact: true }).click()
    const foreground = (scope: string) =>
      shell(scope, 'dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity"')
    await expect.poll(() => foreground(scopeA)).not.toContain('com.android.settings/')
    expect(await foreground(scopeB)).toContain('com.android.settings/')
    await select(secondName)
    await orcaPage.screenshot({ path: testInfo.outputPath('two-android-emulators.png') })
    await toggle.click()
    await expect(canvas).toHaveCount(0)
    expect(
      (await devices()).filter((d) => [first.instanceId, second.instanceId].includes(d.instanceId))
        .length
    ).toBe(2)
    await toggle.click()
    await expect(canvas).toBeVisible({ timeout: 20_000 })
    await expect(picker).toContainText(secondName)
    await cli('shutdown', '--device', first.instanceId, '--worktree', scopeA)
    const afterStop = await devices()
    expect(afterStop.find((d) => d.name === firstName)?.state).toBe('shutdown')
    expect(afterStop.find((d) => d.name === secondName)?.instanceId).toBe(second.instanceId)
    await expect(canvas).toBeVisible()
  } finally {
    const remaining = await devices()
    for (const device of remaining) {
      if (device.instanceId && (device.avdName === firstName || device.avdName === secondName)) {
        await cli('shutdown', '--device', device.instanceId, '--worktree', 'all')
      }
    }
  }
})
