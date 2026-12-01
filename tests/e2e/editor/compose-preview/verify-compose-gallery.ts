import { expect, type Page } from '@stablyai/playwright-test'

export async function verifyComposeGallery(page: Page): Promise<void> {
  const canvas = page.getByRole('region', { name: 'Compose preview', exact: true })
  const articles = canvas.getByRole('article')
  const harbor = canvas.getByRole('img', { name: 'Harbor', exact: true })
  const grid = canvas.getByRole('button', { name: 'Grid view', exact: true })
  const list = canvas.getByRole('button', { name: 'List view', exact: true })
  const firstPairLayout = () =>
    articles.evaluateAll((cards) => {
      const [first, second] = cards.slice(0, 2).map((card) => card.getBoundingClientRect())
      if (!first || !second) {
        return 'empty'
      }
      if (second.left > first.left && second.top === first.top) {
        return 'row'
      }
      return second.left === first.left && second.top > first.top ? 'column' : 'other'
    })

  await expect(grid).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(firstPairLayout).toBe('row')
  await list.click()
  await expect(list).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(firstPairLayout).toBe('column')
  await grid.click()
  await expect.poll(firstPairLayout).toBe('row')

  const width = () => harbor.evaluate((img) => img.getBoundingClientRect().width)
  const fittedWidth = await width()
  const zoomIn = canvas.getByRole('button', { name: 'Zoom in', exact: true })
  const zoomOut = canvas.getByRole('button', { name: 'Zoom out', exact: true })
  const fit = canvas.getByRole('button', { name: 'Fit previews', exact: true })
  await zoomOut.click()
  await expect.poll(width).toBeCloseTo(fittedWidth * 0.75, 0)
  await fit.click()
  await zoomIn.click()
  await expect(canvas.getByText('125%', { exact: true })).toBeVisible()
  await expect.poll(width).toBeCloseTo(fittedWidth * 1.25, 0)
  await zoomOut.click()
  await expect.poll(width).toBeCloseTo(fittedWidth, 0)
  await fit.click()
  await expect.poll(width).toBe(fittedWidth)
  const fitted = await harbor.boundingBox()
  expect(fitted && fitted.height / fitted.width).toBeCloseTo(0.5, 2)

  const opener = canvas.getByRole('button', { name: 'Focus Harbor', exact: true })
  const image = await harbor.getAttribute('src')
  if (!image) {
    throw new Error('The gallery has no rendered Harbor image.')
  }
  await opener.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Harbor', exact: true })
  await expect(dialog.getByRole('img', { name: 'Harbor', exact: true })).toHaveAttribute(
    'src',
    image
  )
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(opener).toBeFocused()

  const group = canvas.getByRole('combobox', { name: 'Preview group', exact: true })
  await group.click()
  await page.getByRole('listbox').getByRole('option', { name: 'Sky', exact: true }).click()
  await expect(articles).toHaveCount(4)
  await expect(canvas.getByRole('img', { name: 'Day', exact: true })).toHaveCount(2)
  await expect(canvas.getByRole('img', { name: 'Night', exact: true })).toHaveCount(2)
  await expect(harbor).toHaveCount(0)
  await group.click()
  await page.getByRole('listbox').getByRole('option', { name: 'All groups', exact: true }).click()
  await expect(articles).toHaveCount(9)
  await expect(harbor).toBeVisible()
}
