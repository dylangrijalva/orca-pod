import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, cp, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect } from '@stablyai/playwright-test'
import { test as desktop } from '../desktop/electron-fixtures/orca-app'
import { getElectronProcessForE2E } from '../desktop/electron-fixtures/electron-process-handle'
import { waitForExit } from '../desktop/electron-fixtures/electron-process-shutdown'
import { approveFixtureDialog } from '../editor/compose-preview/verify-compose-worktrees'

const exec = promisify(execFile)
const cache = process.env.ORCA_E2E_COMPOSE_ANDROID_CACHE
const test = desktop.extend<{ renderTemp: string }>({
  renderTemp: async ({ testRepoPath }, provideFixture) => {
    const dir = await mkdtemp(join(await realpath(dirname(testRepoPath)), 'ocq-'))
    try {
      await provideFixture(dir)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  orcaAppExtraEnv: async ({ renderTemp }, provideFixture) => {
    await provideFixture({ TMPDIR: renderTemp })
  }
})

async function currentRender(dir: string, electronPid: number) {
  const dirs = (await readdir(dir)).filter((entry) => entry.startsWith('orca-compose-'))
  if (dirs.length !== 1) {
    return null
  }
  const output = join(dir, dirs[0])
  const { stdout } = await exec('ps', ['-ww', '-eo', 'pid=,ppid=,pgid=,args='], {
    maxBuffer: 8 * 1024 * 1024
  })
  for (const line of stdout.split('\n')) {
    if (!line.includes(`--output=${output}`) || !line.includes('ForecastKt.Harbor')) {
      continue
    }
    const ids = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+/.exec(line)
    if (ids && Number(ids[2]) === electronPid && ids[1] === ids[3]) {
      return { output, group: Number(ids[3]) }
    }
  }
  return null
}

test.skip(
  !cache || process.platform === 'win32',
  'Requires Android CLI and POSIX process-group inspection.'
)
test('quitting cleans up the active Compose render and its process group', async ({
  orcaPage,
  electronApp,
  renderTemp,
  testRepoPath
}) => {
  // An initially cold Android compilation can take minutes before the renderer is spawned.
  test.setTimeout(240_000)
  const profileHome = await electronApp.evaluate(({ app }) => app.getPath('home'))
  for (const part of ['cli/bundles', 'cli/packs', 'gradle', 'preview']) {
    const destination = join(profileHome, '.android', part)
    await mkdir(destination, { recursive: true })
    await cp(join(cache!, part), destination, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter: (path) => basename(path) !== 'lock'
    })
  }
  const project = join(testRepoPath, 'Compose Quit Fixture')
  await cp(resolve('tests/fixtures/compose-preview'), project, {
    recursive: true,
    filter: (path) => !['build', '.gradle', '.kotlin', 'local.properties'].includes(basename(path))
  })
  const proc = getElectronProcessForE2E(electronApp)
  if (!proc.pid) {
    throw new Error('Isolated Electron process has no PID')
  }
  const pid = proc.pid
  const path = join(project, 'app/src/main/java/dev/orcapod/fixture/app/Forecast.kt')
  await approveFixtureDialog(electronApp, project)
  await orcaPage.evaluate(async (sourcePath) => {
    const state = window.__store!.getState()
    await state.updateSettings({ composePreviewEnabled: true })
    const api = window.api.composePreview!
    const source = { worktreeId: state.activeWorktreeId!, sourcePath }
    if (!(await api.trust(source))) {
      throw new Error('Fixture trust was declined')
    }
    void api.render({ ...source, requestId: 'fixture-quit' }).catch(() => undefined)
  }, path)
  await expect
    .poll(async () => Boolean(await currentRender(renderTemp, pid)), {
      timeout: 180_000,
      intervals: [100, 200]
    })
    .toBe(true)
  const job = await currentRender(renderTemp, pid)
  if (!job) {
    throw new Error('The render finished before the shutdown request.')
  }
  await electronApp.evaluate(({ app }) => {
    setImmediate(() => app.quit())
  })
  expect(await waitForExit(proc, 20_000)).toBe(true)
  await expect(access(job.output)).rejects.toMatchObject({ code: 'ENOENT' })
  const { stdout } = await exec('ps', ['-eo', 'pgid='])
  expect(stdout.split(/\s+/)).not.toContain(String(job.group))
})
