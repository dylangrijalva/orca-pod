import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { expect, type Page, type TestInfo } from '@stablyai/playwright-test'
import { EMULATOR_ATTACH_RPC_TIMEOUT_MS } from '../../../../src/shared/emulator/emulator-attach-timeouts'

const exec = promisify(execFile)

export async function withComposePreviewEmulators(
  page: Page,
  profile: string,
  info: TestInfo,
  exercisePreview: () => Promise<void>
): Promise<void> {
  const first = process.env.ORCA_E2E_ANDROID_AVD_A
  const second = process.env.ORCA_E2E_ANDROID_AVD_B
  if (!first && !second) {
    await exercisePreview()
    return
  }
  if (!first || !second || first === second || !process.env.ANDROID_AVD_HOME) {
    throw new Error(
      'The Compose coexistence check requires two distinct disposable AVDs in ANDROID_AVD_HOME.'
    )
  }
  async function cli(...args: string[]): Promise<unknown> {
    try {
      const { stdout } = await exec(
        process.execPath,
        [resolve('out/cli/index.js'), 'emulator', ...args, '--json'],
        {
          env: { ...process.env, ORCA_USER_DATA_PATH: profile },
          timeout: EMULATOR_ATTACH_RPC_TIMEOUT_MS + 10_000
        }
      )
      return z.object({ result: z.unknown() }).parse(JSON.parse(stdout)).result
    } catch (error) {
      if (
        error instanceof Error &&
        'stdout' in error &&
        typeof error.stdout === 'string' &&
        error.stdout.trim()
      ) {
        throw new Error(`Orca emulator ${args[0]} failed: ${error.stdout.slice(0, 1800)}`, {
          cause: error
        })
      }
      throw error
    }
  }
  const inventory = z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      avdName: z.string().nullish(),
      instanceId: z.string().nullish()
    })
  )
  const devices = async () => inventory.parse(await cli('devices', '--worktree', 'all'))
  const initial = await devices()
  const names = [first, second]
  for (const name of names) {
    expect(initial.find((d) => d.id === name)?.state).toBe('shutdown')
  }
  const [scope, otherScope] = await page.evaluate(() => {
    const state = window.__store!.getState()
    const other = Object.values(state.worktreesByRepo)
      .flat()
      .find((row) => row.id !== state.activeWorktreeId)
    if (!state.activeWorktreeId || !other) {
      throw new Error('Two local worktrees are required for the simultaneous emulator check.')
    }
    return [`id:${state.activeWorktreeId}`, `id:${other.id}`]
  })

  const panel = page.locator('[data-right-sidebar-panel] [data-emulator-pane]')
  const picker = panel.getByRole('combobox', { name: 'Choose emulator' })
  const canvas = panel.locator('canvas[data-emulator-video-frame]')
  const instances = new Map<string, string>()
  try {
    const tab = page.getByRole('button', { name: 'Emulators', exact: true })
    if (!(await tab.isVisible())) {
      await page.getByRole('button', { name: 'Toggle right sidebar', exact: true }).first().click()
    }
    await tab.click()
    for (const name of names) {
      const workspace = name === first ? scope : otherScope
      try {
        await cli('attach', name, '--worktree', workspace)
      } catch (error) {
        const booted = (await devices()).find(
          (device) => device.avdName === name && device.state === 'booted'
        )
        if (!booted?.instanceId) {
          throw error
        }
        await cli('attach', booted.instanceId, '--worktree', workspace)
      }
      const device = (await devices()).find((d) => d.avdName === name && d.instanceId)
      if (!device?.instanceId) {
        throw new Error(`Missing running emulator instance for ${name}.`)
      }
      instances.set(name, device.instanceId)
    }
    expect(new Set(instances.values()).size).toBe(2)
    for (const name of names) {
      await picker.click()
      await page
        .getByRole('option')
        .filter({ has: page.getByText(name, { exact: true }) })
        .click()
      await expect(picker).toContainText(name)
      await expect(canvas).toBeVisible({ timeout: 120_000 })
    }
    const preview = page.getByRole('region', { name: 'Compose preview', exact: true })
    const refresh = preview.getByRole('button', { name: 'Refresh', exact: true })
    await refresh.click()
    await expect(refresh).toBeDisabled()
    await expect(refresh).toBeEnabled({ timeout: 120_000 })
    await expect(preview.getByRole('img').first()).toBeVisible()
    await page.screenshot({ path: info.outputPath('compose-with-two-emulators.png') })
    await exercisePreview()
    const surviving = await devices()
    for (const [name, id] of instances) {
      expect(surviving.find((d) => d.avdName === name)?.instanceId).toBe(id)
      expect(
        await cli(
          'exec',
          '--command',
          'getprop ro.boot.qemu.avd_name',
          '--device',
          id,
          '--worktree',
          scope
        )
      ).toContain(name)
    }
  } finally {
    for (const device of await devices()) {
      if (device.instanceId && names.includes(device.avdName ?? '')) {
        await cli('shutdown', '--device', device.instanceId, '--worktree', 'all')
      }
    }
  }
}
