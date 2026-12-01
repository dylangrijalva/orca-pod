import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@stablyai/playwright-test'
import { verifyComposeGallery } from './verify-compose-gallery'

export async function verifyUnsavedCompose(page: Page, project: string): Promise<void> {
  await verifyComposeGallery(page)
  const source = join(project, 'app/src/main/java/dev/orcapod/fixture/app/Forecast.kt')
  const saved = readFileSync(source, 'utf8')
  const canvas = page.getByRole('region', { name: 'Compose preview', exact: true })
  const cards = canvas.locator('article img')
  const names = () =>
    cards.evaluateAll((images) => images.map((image) => image.getAttribute('alt')))
  const before = await names()
  expect(before).toHaveLength(9)
  expect(before.filter((name) => name === 'Harbor')).toHaveLength(1)
  await canvas
    .getByRole('article')
    .filter({ has: page.getByRole('img', { name: 'Harbor', exact: true }) })
    .getByRole('button', { name: 'Go to declaration' })
    .click()
  const annotation = page
    .locator('.monaco-editor:visible .view-lines .view-line')
    .filter({ hasText: /@Preview.*Harbor/ })
  await expect(annotation).toBeVisible()
  await annotation.click({ position: { x: 2, y: 4 } })
  await page.keyboard.press('Home')
  for (let index = 0; index < '@Preview(name = "'.length; index++) {
    await page.keyboard.press('ArrowRight')
  }
  await page.keyboard.insertText('X')
  try {
    await expect(annotation).toContainText(/@Preview\(name\s*=\s*"XHarbor"/)
    await expect.poll(names).toEqual(before.filter((name) => name !== 'Harbor'))
    await expect(canvas.getByRole('status')).toContainText('Unsaved edits are excluded.')
    expect(readFileSync(source, 'utf8')).toBe(saved)
  } finally {
    await page.keyboard.press('Backspace')
  }
  await expect(annotation).toContainText(/@Preview\(name\s*=\s*"Harbor"/)
  await expect.poll(names).toEqual(before)
  expect(readFileSync(source, 'utf8')).toBe(saved)
}
