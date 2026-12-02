import { expect } from '@stablyai/playwright-test'
import { writeFileSync, cpSync, existsSync, mkdirSync, constants } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { test } from '../desktop/electron-fixtures/orca-app'
import {
  approveFixtureDialog,
  verifyComposeWorktrees
} from '../editor/compose-preview/verify-compose-worktrees'
import { startComposeFixtureAdb } from '../editor/compose-preview/compose-fixture-adb'
import { verifyUnsavedCompose } from '../editor/compose-preview/verify-unsaved-compose'
import { withComposePreviewEmulators } from '../editor/compose-preview/with-compose-preview-emulators'
import { startHiddenRendererFrameCapture } from '../desktop/electron-fixtures/hidden-renderer-frame-capture'

const androidCache = process.env.ORCA_E2E_COMPOSE_ANDROID_CACHE
test.skip(!androidCache, 'Requires the installed Android CLI cache, SDK, and compatible JDK.')
test('renders the saved Android fixture in Split and Design, then hides previews for ordinary Kotlin', async ({
  electronApp,
  orcaPage,
  testRepoPath
}, info) => {
  // Real Gradle builds and two optional cold guest boots can each take minutes.
  test.setTimeout(540_000)
  const isolatedHome = await electronApp.evaluate(({ app }) => app.getPath('home'))
  // Seed only installed Android tooling; this profile owns its own locks, keys, and preferences.
  for (const part of ['cli/bundles', 'cli/packs', 'gradle', 'preview']) {
    const installed = join(androidCache!, part)
    if (existsSync(installed)) {
      const destination = join(isolatedHome, '.android', part)
      mkdirSync(destination, { recursive: true })
      cpSync(installed, destination, {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        filter: (p) => basename(p) !== 'lock'
      })
    }
  }
  const project = join(testRepoPath, 'Compose Fixture')
  cpSync(resolve('tests/fixtures/compose-preview'), project, {
    recursive: true,
    filter: (p) => !['build', '.gradle', '.kotlin', 'local.properties'].includes(basename(p))
  })
  await orcaPage.setViewportSize({ width: 1440, height: 900 })
  const stop = await startHiddenRendererFrameCapture(orcaPage)
  const stopAdb = await startComposeFixtureAdb(isolatedHome)
  try {
    await orcaPage.evaluate(() => {
      const state = window.__store!.getState()
      state.openSettingsTarget({ pane: 'android-development', repoId: null })
      state.openSettingsPage()
    })
    const enable = orcaPage.getByRole('switch', { name: 'Enable Jetpack Compose previews' })
    await expect(enable).not.toBeChecked()
    await expect(
      orcaPage.getByRole('switch', { name: 'Automatically refresh on saved changes' })
    ).toBeDisabled()
    await enable.click()
    await orcaPage.getByRole('button', { name: 'Check setup' }).click()
    await expect(orcaPage.getByText(/supports headless previews/)).toBeVisible({ timeout: 45_000 })
    await orcaPage.screenshot({ path: info.outputPath('android-development.png') })
    await orcaPage.evaluate(() => window.__store!.getState().closeSettingsPage())
    const open = async (name: string) => {
      const relativePath = `Compose Fixture/app/src/main/java/dev/orcapod/fixture/app/${name}`
      await orcaPage.evaluate(
        ({ relativePath, filePath }) => {
          const state = window.__store!.getState()
          state.openFile({
            filePath,
            relativePath,
            worktreeId: state.activeWorktreeId!,
            language: 'kotlin',
            mode: 'edit'
          })
        },
        { relativePath, filePath: join(testRepoPath, relativePath) }
      )
    }
    await orcaPage.evaluate(() => window.__store!.getState().setRightSidebarOpen(false))
    const toggle = orcaPage.getByRole('button', { name: 'Toggle Compose previews panel' })
    await toggle.click()
    const fileList = orcaPage.locator('[data-right-sidebar-panel]')
    const forecastGroup = fileList
      .locator('details')
      .filter({ has: orcaPage.locator('summary', { hasText: 'Forecast.kt' }) })
    await expect(forecastGroup.getByRole('button', { name: 'Tide', exact: true })).toBeVisible()
    await expect(
      fileList
        .locator('details')
        .filter({ hasText: 'RenderFailure.kt' })
        .getByRole('button', { name: 'Broken' })
    ).toBeVisible()
    await expect(fileList.getByText('Ordinary.kt', { exact: false })).toHaveCount(0)
    await toggle.click()
    await expect(forecastGroup).toHaveCount(0)
    // Keep the real file listing and inspection IPC, as on a desktop host from before inventory support.
    await electronApp.evaluate(({ ipcMain }) => ipcMain.removeHandler('composePreview:list'))
    await orcaPage.evaluate(() => {
      const state = window.__store!.getState()
      state.setActivityBarPosition('side')
      state.setRightSidebarTab('explorer')
      state.setRightSidebarOpen(true)
    })
    await orcaPage.getByRole('button', { name: 'Compose previews', exact: true }).click()
    // Returning to the panel shows the cached list without searching the workspace again.
    const refreshList = fileList.getByRole('button', { name: 'Refresh', exact: true })
    await refreshList.waitFor()
    expect(await refreshList.isDisabled()).toBe(false)
    expect(await forecastGroup.count()).toBe(1)
    await refreshList.click()
    await expect(fileList.getByText('Finding previews…')).toHaveCount(0, { timeout: 60_000 })
    await expect(forecastGroup.getByRole('button', { name: 'Tide', exact: true })).toBeVisible()
    await expect(fileList.getByRole('alert')).toHaveCount(0)
    await forecastGroup.getByRole('button', { name: 'Harbor', exact: true }).click()
    await toggle.click()
    const modes = orcaPage.getByLabel('Compose preview mode')
    await expect(modes).toBeVisible({ timeout: 30_000 })
    // A Kotlin file with previews opens in Split and renders once trusted, without a mode click.
    await expect(modes.getByRole('radio', { name: 'Split' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    const canvas = orcaPage.getByRole('region', { name: 'Compose preview', exact: true })
    await approveFixtureDialog(electronApp, project)
    await canvas.getByRole('button', { name: /trust/i }).click()
    await expect(canvas.locator('article img')).toHaveCount(9, { timeout: 180_000 })
    const harbor = canvas.getByRole('img', { name: 'Harbor', exact: true })
    await expect
      .poll(() => harbor.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
      .toEqual([420, 210])
    await orcaPage.evaluate(() => window.__store!.getState().setRightSidebarOpen(false))
    await canvas
      .getByRole('article')
      .filter({ has: orcaPage.getByRole('img', { name: 'Harbor', exact: true }) })
      .getByRole('button', { name: 'Go to declaration' })
      .click()
    await orcaPage.screenshot({ path: info.outputPath('compose-split.png') })
    await verifyUnsavedCompose(orcaPage, project)
    const previousImage = await harbor.getAttribute('src')
    writeFileSync(
      join(project, 'app/src/main/res/values/strings.xml'),
      '<resources><string name="forecast">Clear skies</string></resources>'
    )
    await expect(canvas.getByRole('status')).toContainText('Rendering saved previews')
    await expect(canvas.locator('.loading-spinner')).toBeVisible()
    await expect(harbor).toHaveAttribute('src', previousImage!)
    await expect(canvas.locator('article img')).toHaveCount(9)
    await expect
      .poll(
        async () => {
          const image = await harbor.getAttribute('src', { timeout: 1000 }).catch(() => null)
          return image !== null && image !== previousImage
        },
        { timeout: 90_000, message: 'Saving an Android resource rebuilds the displayed image' }
      )
      .toBe(true)
    const refresh = canvas.getByRole('button', { name: 'Refresh', exact: true })
    await orcaPage.evaluate(() =>
      window.__store!.getState().updateSettings({ composePreviewAutoRefresh: false })
    )
    const automaticImage = await harbor.getAttribute('src')
    writeFileSync(
      join(project, 'app/src/main/res/values/strings.xml'),
      '<resources><string name="forecast">Evening fog</string></resources>'
    )
    await expect(canvas.getByRole('status')).toContainText('Out of date.')
    await expect(refresh).toBeEnabled()
    expect(await harbor.getAttribute('src')).toBe(automaticImage)
    await refresh.click()
    await expect(canvas.getByRole('status')).not.toContainText('Out of date.', { timeout: 90_000 })
    expect(await harbor.getAttribute('src')).not.toBe(automaticImage)
    await orcaPage.evaluate(() =>
      window.__store!.getState().updateSettings({ composePreviewAutoRefresh: true })
    )
    await modes.getByText('Design', { exact: true }).click()
    await expect(harbor).toBeVisible()
    const renderedBeforeLeaving = await canvas.getByRole('status').innerText()
    await refresh.click()
    await expect(canvas.getByRole('status')).toContainText('Rendering saved previews')
    // Leaving mid-render must not cancel it; RenderFailure.kt queues behind it.
    await open('RenderFailure.kt')
    await expect(canvas.getByText(/Forecast unavailable/)).toBeVisible({ timeout: 60_000 })
    await expect(harbor).toHaveCount(0)
    await orcaPage.screenshot({ path: info.outputPath('compose-error.png') })
    await open('Forecast.kt')
    // Returning to the tab restores its mode and last render without a rebuild.
    await expect(modes.getByRole('radio', { name: 'Design' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(harbor).toBeVisible({ timeout: 5_000 })
    const status = canvas.getByRole('status')
    await expect(status).toContainText('Saved revision')
    await expect(status).not.toContainText(/Rendering saved previews|Render cancelled/)
    expect(await status.innerText()).not.toBe(renderedBeforeLeaving)
    await modes.getByText('Split', { exact: true }).click()
    await canvas.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(harbor).toBeVisible({ timeout: 60_000 })
    const image = await harbor.getAttribute('src')
    expect(image).toBeTruthy()
    await verifyComposeWorktrees(orcaPage, electronApp, project, image!)
    const profile = await electronApp.evaluate(({ app }) => app.getPath('userData'))
    await withComposePreviewEmulators(orcaPage, profile, info, async () => {
      await canvas.getByRole('button', { name: 'Refresh', exact: true }).click()
      await orcaPage.evaluate(async () => {
        const state = window.__store!.getState()
        await state.updateSettings({ composePreviewEnabled: false })
      })
      await expect(canvas).toHaveCount(0)
      await expect(modes).toHaveCount(0)
      await expect
        .poll(() =>
          orcaPage.evaluate(async () => (await window.api.settings.get()).composePreviewEnabled)
        )
        .toBe(false)
      await open('Ordinary.kt')
      await orcaPage.evaluate(() =>
        window.__store!.getState().updateSettings({ composePreviewEnabled: true })
      )
      await expect(
        orcaPage.locator('.editor-header-path').filter({ hasText: 'Ordinary.kt' }).first()
      ).toBeVisible()
      await expect(canvas).toHaveCount(0)
      await expect(modes).toHaveCount(0)
    })
  } finally {
    try {
      await stop()
    } finally {
      await stopAdb()
    }
  }
})
