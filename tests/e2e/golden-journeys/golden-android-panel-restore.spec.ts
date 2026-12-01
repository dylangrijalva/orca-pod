import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import {
  attachRepoAndOpenTerminal,
  createRestartSession
} from '../desktop/electron-fixtures/orca-restart'

const avdName = 'Orca_Panel_Restore'
const viewport = { width: 1440, height: 900 }

test.skip(
  process.env.ORCA_E2E_ANDROID_PANEL !== '1',
  'Set ORCA_E2E_ANDROID_PANEL=1 with an Android SDK.'
)

async function expectStoppedAvd(page: Page): Promise<void> {
  const panel = page.locator('[data-right-sidebar-panel] [data-emulator-pane]')
  await expect(panel.getByRole('combobox', { name: 'Choose emulator' })).toContainText(avdName)
  await expect(panel.getByRole('button', { name: 'Launch', exact: true })).toBeEnabled()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(panel.locator('canvas')).toHaveCount(0)
}

async function panelWidth(page: Page): Promise<number> {
  return page
    .locator('[data-right-sidebar-panel]')
    .evaluate((panel) => panel.getBoundingClientRect().width)
}

test('restores the resized Android sidebar with its preferred AVD still stopped @golden', async ({
  seededRepoPath
}, testInfo) => {
  // This journey starts two complete Electron processes and waits for a graceful shutdown between them.
  test.setTimeout(180_000)
  // The real SDK discovers the fixture. It has no system image, so a broken restore cannot run a VM.
  const avdHome = testInfo.outputPath('test avds')
  const avd = path.join(avdHome, `${avdName}.avd`)
  await mkdir(avd, { recursive: true })
  await writeFile(
    path.join(avdHome, `${avdName}.ini`),
    `avd.ini.encoding=UTF-8\npath=${avd}\ntarget=android-35\n`
  )
  await writeFile(
    path.join(avd, 'config.ini'),
    `AvdId=${avdName}\navd.ini.displayname=Orca Panel Restore\n`
  )
  const session = createRestartSession(testInfo, { ANDROID_AVD_HOME: avdHome })
  let app: ElectronApplication | undefined
  try {
    const first = await session.launch()
    app = first.app
    await first.page.setViewportSize(viewport)
    const worktreeId = await attachRepoAndOpenTerminal(first.page, seededRepoPath)
    await first.page.evaluate(
      async ({ worktreeId, avdName }) => {
        await window.__store!.getState().updateSettings({
          mobileEmulatorWorkspaceAvds: [{ worktreeId, avdName }]
        })
      },
      { worktreeId, avdName }
    )
    const toggle = first.page.getByRole('button', { name: 'Toggle emulator panel' })
    if (await first.page.locator('[data-right-sidebar-panel]').isVisible()) {
      await first.page.getByRole('button', { name: 'Toggle right sidebar', exact: true }).click()
    }
    await expect(first.page.locator('[data-right-sidebar-panel]')).toHaveCount(0)
    await toggle.click()
    await expectStoppedAvd(first.page)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(first.page.locator('[data-right-sidebar-panel] [data-emulator-pane]')).toHaveCount(
      0
    )
    await toggle.click()
    await expectStoppedAvd(first.page)
    const initialWidth = await panelWidth(first.page)
    const handle = first.page.locator('.panel-drag-handle.is-edge-left:visible')
    const bounds = await handle.boundingBox()
    if (!bounds) {
      throw new Error('Missing right sidebar resize handle')
    }
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + bounds.height / 2
    await first.page.mouse.move(x, y)
    await first.page.mouse.down()
    await first.page.mouse.move(x - 80, y, { steps: 6 })
    await first.page.mouse.up()
    await expect.poll(() => panelWidth(first.page)).toBeCloseTo(initialWidth + 80, 0)

    await session.close(app)
    app = undefined

    const second = await session.launch()
    app = second.app
    await second.page.setViewportSize(viewport)
    await expect(
      second.page.getByRole('button', { name: 'Toggle emulator panel' })
    ).toHaveAttribute('aria-pressed', 'true')
    await expectStoppedAvd(second.page)
    expect(await panelWidth(second.page)).toBeCloseTo(initialWidth + 80, 0)
    await second.page.screenshot({ path: testInfo.outputPath('restored-android-sidebar.png') })
  } finally {
    await session.dispose(app)
  }
})
