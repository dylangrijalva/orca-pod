import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { resolveComposeSource } from './source-model'

const fixture = resolve('tests/fixtures/compose-preview')
const forecast = join(fixture, 'app/src/main/java/dev/orcapod/fixture/app/Forecast.kt')
const scratch: string[] = []
afterEach(async () => {
  await Promise.all(scratch.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

it('maps only the active file, including nested annotations exported by a declared project dependency', async () => {
  const result = await resolveComposeSource(fixture, forecast)
  expect(result?.moduleId).toBe(':app')
  expect(result?.variant).toBe('debug')
  expect(result?.declarations.map(({ selector }) => selector)).toEqual(
    ['Harbor', 'Tide', 'Nested', 'Daylight', 'Station'].map(
      (name) => `dev.orcapod.fixture.app.ForecastKt.${name}`
    )
  )
  const definitions = join(
    fixture,
    'templates/src/main/java/dev/orcapod/fixture/templates/Skies.kt'
  )
  expect(await resolveComposeSource(fixture, definitions)).toBeNull()
})

it('resolves imports and JVM names in the active buffer and excludes syntactic lookalikes', async () => {
  const source = `@file:JvmName("TideFacade")
package harbor
import androidx.compose.runtime.Composable as Ui
import androidx.compose.ui.tooling.preview.Preview as Design
annotation class Preview
val label = """@Design @Ui fun fake() = Unit"""
/* @Design /* @Ui */ fun hidden() {} */
@Preview @Ui fun ordinary() = Unit
@Design @Ui @JvmName("sharedTide") fun one() = Unit
@androidx.compose.ui.tooling.preview.Preview @Ui fun two() = Unit`
  const discovered = await resolveComposeSource(fixture, forecast, source)
  expect(discovered?.declarations).toMatchObject([
    { name: 'one', line: 9, selector: 'harbor.TideFacade.sharedTide' },
    { name: 'two', line: 10, selector: 'harbor.TideFacade.two' }
  ])
  expect(
    await resolveComposeSource(fixture, forecast, source.split('@Design @Ui @JvmName')[0])
  ).toBeNull()
  await expect(
    resolveComposeSource(
      fixture,
      forecast,
      source.replace('fun two()', 'fun one()').replace('@JvmName("sharedTide")', '')
    )
  ).rejects.toThrow(/overloaded/)
  await expect(
    resolveComposeSource(fixture, forecast, `@file:JvmMultifileClass\n${source}`)
  ).rejects.toThrow(/multifile/)
})

it('uses the mapped Android module and selected source set and refuses source symlinks outside the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-compose-model-'))
  scratch.push(root)
  const module = join(root, 'features', 'home')
  const directory = join(module, 'src', 'main', 'kotlin')
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(root, 'settings.gradle.kts'),
    'include(":ui")\nproject(":ui").projectDir = file("features/home")'
  )
  await mkdir(join(root, 'gradle'))
  await writeFile(
    join(root, 'gradle/libs.versions.toml'),
    '[plugins]\ndroid = { id = "com.android.library", version = "8.13.2" }'
  )
  await writeFile(
    join(module, 'build.gradle.kts'),
    'plugins { alias(libs.plugins.droid) }\nandroid { productFlavors { create("community") {}\ncreate("enterprise") {} } }'
  )
  const path = join(directory, 'Home.kt')
  await writeFile(
    path,
    'import androidx.compose.ui.tooling.preview.*\nimport androidx.compose.runtime.Composable\n@Preview @Composable fun home() {}'
  )
  expect(await resolveComposeSource(root, path)).toMatchObject({
    moduleId: ':ui',
    variant: '',
    requiresVariantSelection: true,
    variants: ['communityDebug', 'communityRelease', 'enterpriseDebug', 'enterpriseRelease']
  })
  expect(await resolveComposeSource(root, path, undefined, 'enterpriseDebug')).toMatchObject({
    variant: 'enterpriseDebug',
    requiresVariantSelection: false
  })
  expect(await resolveComposeSource(root, path, undefined, 'removedDebug')).toMatchObject({
    variant: '',
    requiresVariantSelection: true
  })
  const link = join(directory, 'foreign-sources')
  await symlink(dirname(forecast), link, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(resolveComposeSource(root, join(link, basename(forecast)))).rejects.toThrow(
    /inside the active workspace/
  )
})

it('keeps matching cards across body edits and changes their identity when a multipreview changes', async () => {
  const source = `import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
@Preview(name="Day") @Preview(name="Night") annotation class Skies
@Skies @Composable fun weather() = Unit`
  const inspect = async (buffer: string) =>
    (await resolveComposeSource(fixture, forecast, buffer))?.declarations[0].annotationKey
  const original = await inspect(source)
  expect(original).toHaveLength(64)
  expect(await inspect(source.replace('= Unit', '{ println(42) }'))).toBe(original)
  expect(await inspect(source.replace(' @Preview(name="Night")', ''))).not.toBe(original)
})

it('rejects duplicate file facades and resolves a same-package annotation before a star import', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-compose-facade-'))
  scratch.push(root)
  const dir = join(root, 'src/main/kotlin')
  await mkdir(dir, { recursive: true })
  await writeFile(join(root, 'settings.gradle.kts'), 'rootProject.name = "Test"')
  await writeFile(join(root, 'build.gradle.kts'), 'plugins { id("com.android.library") }')
  const active = join(dir, 'One.kt')
  const source = `package app
import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.*
@Preview @Composable fun home() = Unit`
  await writeFile(active, source)
  const second = join(dir, 'Two.kt')
  await writeFile(second, 'package app\nannotation class Preview')
  expect(await resolveComposeSource(root, active)).toBeNull()
  const facade = '@file:JvmName("Shared")\n'
  await writeFile(second, `${facade}package app\nfun other() {}`)
  await expect(resolveComposeSource(root, active, facade + source)).rejects.toThrow(
    /same JVM file facade/
  )
})
