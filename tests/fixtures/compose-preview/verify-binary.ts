import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import {
  discoverAndroidPreviews,
  probeAndroidCli,
  renderAndroidPreviews
} from '../../../src/main/compose-preview/android-cli'
import { resolveComposeSource } from '../../../src/main/compose-preview/source-model'

async function verifyBinaryLibraries() {
  const fixture = import.meta.dirname
  const jar = await readFile(
    join(
      fixture,
      'templates/build/intermediates/runtime_library_classes_jar/debug/bundleLibRuntimeToJarDebug/classes.jar'
    )
  )
  const { executable } = await probeAndroidCli(process.env.ORCA_ANDROID_CLI)
  const root = await mkdtemp(join(tmpdir(), 'orca-compose-binary-test-'))
  try {
    await mkdir(join(root, 'app/libs'), { recursive: true })
    for (const name of [
      'gradle',
      'gradlew',
      'gradlew.bat',
      'gradle.properties',
      'build.gradle.kts',
      'app/src'
    ]) {
      await cp(join(fixture, name), join(root, name), { recursive: true })
    }
    const settings = await readFile(join(fixture, 'settings.gradle.kts'), 'utf8')
    await writeFile(join(root, 'settings.gradle.kts'), settings.replace(', ":templates"', ''))
    const build = await readFile(join(fixture, 'app/build.gradle.kts'), 'utf8')
    const path = join(root, 'app/src/main/java/dev/orcapod/fixture/app/Forecast.kt')
    const aar = zipSync({
      'AndroidManifest.xml': strToU8('<manifest package="dev.orcapod.fixture.templates"/>'),
      'classes.jar': jar
    })
    for (const [format, bytes] of [
      ['jar', jar],
      ['aar', aar]
    ] as const) {
      await writeFile(join(root, 'app/libs', `annotations.${format}`), bytes)
      await writeFile(
        join(root, 'app/build.gradle.kts'),
        build.replace('project(":templates")', `files("libs/annotations.${format}")`)
      )
      const match = await resolveComposeSource(root, path)
      assert.ok(match)
      const target = {
        executable,
        projectRoot: root,
        module: match.moduleId,
        variant: match.variant
      }
      const selectors = match.declarations
        .filter(({ name }) => name === 'Tide' || name === 'Nested')
        .map(({ selector }) => selector)
      assert.equal(selectors.length, 2)
      const inventory = await discoverAndroidPreviews(target)
      const cards = await renderAndroidPreviews(target, selectors, inventory)
      for (const selector of selectors) {
        const pair = cards.filter((card) => card.selector === selector)
        assert.deepEqual(pair.map((card) => card.name).sort(), ['Day', 'Night'])
        assert.ok(pair.every((card) => card.dataUrl && card.group === 'Sky'))
        assert.notEqual(pair[0].dataUrl, pair[1].dataUrl)
      }
      console.log(
        `${format.toUpperCase()} annotation library rendered four previews from two functions.`
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void verifyBinaryLibraries().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
