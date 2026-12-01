import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { PNG } from 'pngjs'
import {
  discoverAndroidPreviews,
  probeAndroidCli,
  renderAndroidPreviews
} from '../../../src/main/compose-preview/android-cli'
import { resolveComposeSource } from '../../../src/main/compose-preview/source-model'

const variants = [
  { locale: 'en', caption: 'Harbor', marker: '155e75' },
  { locale: 'es', caption: 'Puerto', marker: 'b45309' }
]
const scales = [1, 1.5]

async function createCaption(root: string) {
  await cp(import.meta.dirname, root, {
    recursive: true,
    filter: (path) => !['build', '.gradle', '.kotlin', 'local.properties'].includes(basename(path))
  })
  for (const { locale, caption } of variants) {
    const directory = join(root, 'app/src/main/res', locale === 'en' ? 'values' : 'values-es')
    await mkdir(directory, { recursive: true })
    await writeFile(
      join(directory, 'captions.xml'),
      `<resources><string name="preview_caption">${caption}</string></resources>`
    )
  }
  const annotations = variants.flatMap(({ locale }) =>
    scales.map(
      (scale) =>
        `@Preview(name = "${locale} ${scale}", locale = "${locale}", fontScale = ${scale.toFixed(1)}f, widthDp = 200, heightDp = 90)`
    )
  )
  const path = join(root, 'app/src/main/java/dev/orcapod/fixture/app/Caption.kt')
  await writeFile(
    path,
    `package dev.orcapod.fixture.app
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

${annotations.join('\n')}
@Composable
fun Caption() {
    val label = stringResource(R.string.preview_caption)
    val marker = when (label) {
        "Harbor" -> Color(0xff155e75)
        "Puerto" -> Color(0xffb45309)
        else -> error("Unknown localized resource")
    }
    Row(Modifier.fillMaxSize().background(Color.White)) {
        Box(Modifier.width(8.dp).fillMaxHeight().background(marker))
        BasicText(label, style = TextStyle(color = Color.Black, fontSize = 18.sp))
    }
}
`
  )
  return path
}

function measureGlyphs(png: PNG) {
  let top = png.height
  let bottom = -1
  let ink = 0
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = 4 * (y * png.width + x)
      // Only glyphs are black; the marker and white background are saturated or light.
      if (
        png.data[i] < 40 &&
        png.data[i + 1] < 40 &&
        png.data[i + 2] < 40 &&
        png.data[i + 3] > 240
      ) {
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
        ink++
      }
    }
  }
  assert.ok(ink > 0)
  return { height: bottom - top + 1, ink }
}

async function verifyLocaleAndFont() {
  const { executable } = await probeAndroidCli(process.env.ORCA_ANDROID_CLI)
  const root = await mkdtemp(join(tmpdir(), 'orca-compose-caption-'))
  try {
    const source = await createCaption(root)
    const scoped = await resolveComposeSource(root, source)
    const selector = 'dev.orcapod.fixture.app.CaptionKt.Caption'
    assert.deepEqual(
      scoped?.declarations.map((item) => item.selector),
      [selector]
    )
    assert.ok(scoped)
    const target = {
      executable,
      projectRoot: root,
      module: scoped.moduleId,
      variant: scoped.variant
    }
    const inventory = await discoverAndroidPreviews(target)
    const listed = inventory.filter((entry) => entry.selector === selector)
    assert.equal(listed.length, 4)
    assert.deepEqual(
      new Set(
        listed.map((entry) => `${entry.params.locale} ${Number(entry.params.fontScale ?? 1)}`)
      ),
      new Set(variants.flatMap(({ locale }) => scales.map((scale) => `${locale} ${scale}`)))
    )
    const cards = await renderAndroidPreviews(target, [selector], inventory)
    assert.equal(cards.length, 4)
    const renders = new Map<string, ReturnType<typeof measureGlyphs>>()
    const hashes = new Set<string>()
    for (const card of cards) {
      assert.ok(card.dataUrl, card.error)
      const bytes = Buffer.from(card.dataUrl.slice('data:image/png;base64,'.length), 'base64')
      const png = PNG.sync.read(bytes)
      const offset = 4 * (Math.floor(png.height / 2) * png.width + 2)
      const pixel = png.data.subarray(offset, offset + 4).toString('hex')
      const locale = variants.find(({ marker }) => pixel === `${marker}ff`)?.locale
      assert.ok(locale, `Unexpected localized resource color #${pixel}`)
      const scale = Number(card.configuration?.fontScale)
      assert.ok(scales.includes(scale))
      const key = `${locale} ${scale}`
      assert.ok(!renders.has(key), `Duplicate resource and scale: ${key}`)
      const glyphs = measureGlyphs(png)
      renders.set(key, glyphs)
      const hash = createHash('sha256').update(bytes).digest('hex')
      hashes.add(hash)
      console.log(
        `${key} ${png.width}×${png.height} #${pixel} glyph height ${glyphs.height}px, ${glyphs.ink} dark pixels, ${hash}`
      )
    }
    assert.equal(hashes.size, 4)
    for (const { locale } of variants) {
      const standard = renders.get(`${locale} 1`)!
      const larger = renders.get(`${locale} 1.5`)!
      assert.ok(
        larger.height > standard.height && larger.ink > standard.ink,
        `Larger text expected for ${locale}`
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void verifyLocaleAndFont().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
