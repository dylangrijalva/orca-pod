import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PNG } from 'pngjs'
import {
  discoverAndroidPreviews,
  probeAndroidCli,
  renderAndroidPreviews
} from '../../../src/main/compose-preview/android-cli'
import { resolveComposeSource } from '../../../src/main/compose-preview/source-model'

async function writeSwatch(directory: string, color: string) {
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'swatch.xml'),
    `<resources><color name="preview_swatch">#${color}</color></resources>`
  )
}

async function createFlavoredFixture(root: string) {
  const fixture = import.meta.dirname
  for (const name of [
    'gradle',
    'gradlew',
    'gradlew.bat',
    'gradle.properties',
    'settings.gradle.kts',
    'build.gradle.kts',
    'app',
    'templates'
  ]) {
    await cp(join(fixture, name), join(root, name), {
      recursive: true,
      filter: (file) =>
        !['build', '.gradle', '.kotlin', 'local.properties'].includes(
          file.split(/[\\/]/).at(-1) ?? ''
        )
    })
  }
  const appScript = join(root, 'app/build.gradle.kts')
  const original = await readFile(appScript, 'utf8')
  await writeFile(
    appScript,
    original.replace(
      'android {',
      `android {
    flavorDimensions += "edition"
    productFlavors {
        create("coastal") { dimension = "edition" }
        create("inland") { dimension = "edition" }
    }`
    )
  )
  for (const module of ['app', 'templates']) {
    const path = join(root, module, 'src/main/java/dev/orcapod/fixture', module, 'Swatch.kt')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(
      path,
      `package dev.orcapod.fixture.${module}
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.tooling.preview.Preview

@Preview(name = "Swatch", widthDp = 64, heightDp = 64)
@Composable
fun Swatch() {
    Box(Modifier.fillMaxSize().background(colorResource(R.color.preview_swatch)))
}
`
    )
  }
  await writeSwatch(join(root, 'templates/src/main/res/values'), '166534')
  await writeSwatch(join(root, 'app/src/main/res/values'), '808080')
  await writeSwatch(join(root, 'app/src/coastal/res/values'), '155E75')
  await writeSwatch(join(root, 'app/src/inland/res/values'), 'B45309')
}

async function verifyFlavors() {
  const { executable } = await probeAndroidCli(process.env.ORCA_ANDROID_CLI)
  const root = await mkdtemp(join(tmpdir(), 'orca-compose-flavors-'))
  const source = (module: string) =>
    join(root, module, 'src/main/java/dev/orcapod/fixture', module, 'Swatch.kt')
  try {
    await createFlavoredFixture(root)
    const ambiguous = await resolveComposeSource(root, source('app'))
    assert.equal(ambiguous?.variant, '')
    assert.equal(ambiguous.requiresVariantSelection, true)
    assert.deepEqual(ambiguous.variants, [
      'coastalDebug',
      'coastalRelease',
      'inlandDebug',
      'inlandRelease'
    ])
    const hashes = new Set<string>()
    for (const [module, variant, color] of [
      ['app', 'coastalDebug', '155e75'],
      ['app', 'inlandDebug', 'b45309'],
      ['templates', 'debug', '166534']
    ]) {
      const target = await resolveComposeSource(root, source(module), undefined, variant)
      const selector = `dev.orcapod.fixture.${module}.SwatchKt.Swatch`
      assert.deepEqual(
        target?.declarations.map((entry) => entry.selector),
        [selector]
      )
      assert.equal(target?.moduleId, `:${module}`)
      assert.equal(target.variant, variant)
      const request = {
        executable,
        projectRoot: root,
        module: target.moduleId,
        variant: target.variant
      }
      const inventory = await discoverAndroidPreviews(request)
      assert.deepEqual(
        inventory
          .filter((entry) => entry.selector.endsWith('.SwatchKt.Swatch'))
          .map((entry) => entry.selector),
        [selector]
      )
      const cards = await renderAndroidPreviews(request, [selector], inventory)
      assert.equal(cards.length, 1)
      const card = cards[0]
      assert.equal(card.selector, selector)
      assert.ok(card.dataUrl, card.error)
      const bytes = Buffer.from(card.dataUrl.slice('data:image/png;base64,'.length), 'base64')
      const png = PNG.sync.read(bytes)
      const center = (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4
      assert.equal(png.data.subarray(center, center + 4).toString('hex'), `${color}ff`)
      const hash = createHash('sha256').update(bytes).digest('hex')
      hashes.add(hash)
      console.log(`:${module}@${variant} ${selector} ${png.width}×${png.height} #${color} ${hash}`)
    }
    assert.equal(hashes.size, 3)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
void verifyFlavors().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
