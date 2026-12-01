import { expect, it } from 'vitest'
import { affectsComposePreview } from './compose-preview-inputs'
import type {
  FsChangeEvent,
  FsChangedPayload
} from '../../../../../shared/file-watch/filesystem-change-event'

it('refreshes saved project inputs without following Gradle output or another host', () => {
  const root = '/worktrees/a/android'
  const file = `${root}/app/src/main/java/Forecast.kt`
  const eventIn = (absolutePath: string, options?: Partial<FsChangeEvent>): FsChangedPayload => ({
    worktreePath: '/worktrees/a',
    events: [{ kind: 'update', absolutePath, ...options }]
  })
  expect(
    affectsComposePreview(eventIn(`${root}/app/src/main/res/values/colors.xml`), file, root)
  ).toBe(true)
  expect(
    affectsComposePreview(
      eventIn(`${root}/res-archive`, {
        kind: 'rename',
        isDirectory: true,
        oldAbsolutePath: `${root}/app/src/main/res`
      }),
      file,
      root
    )
  ).toBe(true)
  expect(
    affectsComposePreview(
      eventIn(`${root}/app/build/generated/src/main/res/values/colors.xml`),
      file,
      root
    )
  ).toBe(false)
  expect(
    affectsComposePreview(
      eventIn('/worktrees/a/android-other/app/src/main/java/Forecast.kt'),
      file,
      root
    )
  ).toBe(false)
  expect(affectsComposePreview({ ...eventIn(file), connectionId: 'remote' }, file, root)).toBe(
    false
  )
})
