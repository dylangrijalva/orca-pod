import assert from 'node:assert/strict'
import {
  discoverAndroidPreviews,
  probeAndroidCli,
  renderAndroidPreviews
} from '../../../src/main/compose-preview/android-cli'

async function verify() {
  const { executable, version } = await probeAndroidCli(process.env.ORCA_ANDROID_CLI)
  const target = {
    executable,
    projectRoot: import.meta.dirname,
    module: ':app',
    variant: 'debug'
  }
  const started = performance.now()
  const inventory = await discoverAndroidPreviews(target)
  const listed = performance.now()
  const prefix = 'dev.orcapod.fixture.app.ForecastKt.'
  const selectors = ['Harbor', 'Tide', 'Nested', 'Daylight', 'Station'].map((name) => prefix + name)
  assert.ok(selectors.every((selector) => inventory.some((entry) => selector === entry.selector)))
  const cards = await renderAndroidPreviews(target, selectors, inventory)
  const rendered = performance.now()
  assert.equal(cards.length, 9)
  assert.ok(
    cards.every((card) => card.dataUrl?.startsWith('data:image/png;base64,') && !card.error)
  )
  for (const selector of ['Tide', 'Nested']) {
    const images = cards.filter((card) => card.selector === prefix + selector)
    assert.deepEqual(images.map((image) => image.name).sort(), ['Day', 'Night'])
    assert.ok(images.every((image) => image.group === 'Sky'))
    assert.notEqual(images[0]?.dataUrl, images[1]?.dataUrl)
  }
  const dark = cards.find((card) => card.selector === `${prefix}Daylight` && card.name === 'Dark')
  assert.equal(dark?.configuration?.uiMode, 33)
  const provider = cards.filter((card) => card.selector === `${prefix}Station`)
  assert.equal(provider.length, 2)
  assert.notEqual(provider[0]?.dataUrl, provider[1]?.dataUrl)
  const mixed = await renderAndroidPreviews(
    target,
    [`${prefix}Harbor`, 'dev.orcapod.fixture.app.RenderFailureKt.Broken'],
    inventory
  )
  assert.ok(mixed.find((card) => card.name === 'Harbor')?.dataUrl)
  assert.match(
    mixed.find((card) => card.selector.endsWith('.Broken'))?.error ?? '',
    /Forecast unavailable/
  )
  const repeats = 'dev.orcapod.fixture.app.RepeatsKt.'
  const repeated = await renderAndroidPreviews(
    target,
    [`${repeats}Repeated`, `${repeats}Combined`],
    inventory
  )
  assert.deepEqual(
    repeated
      .filter((card) => card.dataUrl)
      .map((card) => card.name)
      .sort(),
    ['Chart', 'Day', 'Narrow', 'Night', 'Wide']
  )
  const libraryTarget = { ...target, module: ':templates' }
  const librarySelector = 'dev.orcapod.fixture.templates.LibraryBarKt.LibraryBar'
  const libraryInventory = await discoverAndroidPreviews(libraryTarget)
  assert.ok(libraryInventory.some((entry) => entry.selector === librarySelector))
  const library = await renderAndroidPreviews(libraryTarget, [librarySelector], libraryInventory)
  assert.equal(library.length, 1)
  assert.ok(library[0].dataUrl)
  console.log(
    `Android CLI ${version}: discovered in ${Math.round(listed - started)} ms; rendered nine images in ${Math.round(rendered - listed)} ms. Also verified independent repeated/custom variants, a library preview and partial failure.`
  )
}

void verify().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
