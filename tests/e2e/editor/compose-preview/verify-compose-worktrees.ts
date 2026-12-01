import { cpSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, type ElectronApplication, type Page } from '@stablyai/playwright-test'

export async function verifyComposeWorktrees(
  page: Page,
  app: ElectronApplication,
  original: string,
  firstImage: string
): Promise<void> {
  const sibling = await page.evaluate(() => {
    const s = window.__store!.getState()
    return Object.values(s.worktreesByRepo)
      .flat()
      .find((row) => row.id !== s.activeWorktreeId && !row.isMainWorktree)
  })
  if (!sibling) {
    throw new Error('The test requires a second local worktree.')
  }
  const project = join(sibling.path, 'Compose Fixture')
  cpSync(original, project, {
    recursive: true,
    filter: (p) => !['build', '.gradle', '.kotlin', 'local.properties'].includes(basename(p))
  })
  writeFileSync(
    join(project, 'app/src/main/res/values/strings.xml'),
    '<resources><string name="forecast">Other worktree</string></resources>'
  )
  const relative = 'app/src/main/java/dev/orcapod/fixture/app/Forecast.kt'
  const source = { worktreeId: sibling.id, sourcePath: join(project, relative) }
  await expect(
    page.evaluate((args) => window.api.composePreview!.inspect(args), {
      ...source,
      sourcePath: join(original, relative)
    })
  ).rejects.toThrow(/outside this workspace/)
  const target = await page.evaluate((args) => window.api.composePreview!.inspect(args), source)
  expect(target?.trusted).toBe(false)
  await expect(
    page.evaluate(
      (args) => window.api.composePreview!.render({ ...args, requestId: 'untrusted-sibling' }),
      source
    )
  ).rejects.toThrow(/Trust this Android project/)
  await approveFixtureDialog(app, project)
  const siblingImage = await page.evaluate(async (args) => {
    const api = window.api.composePreview!
    if (!(await api.trust(args))) {
      throw new Error('Fixture trust declined')
    }
    const { cards } = await api.render({ ...args, requestId: 'render-sibling' })
    return cards.find((card) => card.selector.endsWith('.ForecastKt.Harbor'))?.image
  }, source)
  expect(siblingImage).toMatch(/^data:image\/png;base64,/)
  expect(siblingImage).not.toBe(firstImage)
}

export async function approveFixtureDialog(
  app: ElectronApplication,
  project: string
): Promise<void> {
  // Answer only the native prompt for this disposable project and keep the window hidden.
  await app.evaluate(({ dialog }, root) => {
    dialog.showMessageBox = async (...args: unknown[]) => {
      const options = args.at(-1)
      if (
        !options ||
        typeof options !== 'object' ||
        !('title' in options) ||
        options.title !== 'Trust Android project' ||
        !('detail' in options) ||
        typeof options.detail !== 'string' ||
        !options.detail.startsWith(`${root}\n`)
      ) {
        throw new Error('Unexpected native approval prompt.')
      }
      return { response: 1, checkboxChecked: false }
    }
  }, project)
}
