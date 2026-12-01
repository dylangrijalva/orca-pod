import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { bootAndroidDevice, terminateAndroidChild } from './android-avd-boot'
import type { AndroidCommandRunner } from './android-command-runner'
import type { ChildProcess } from 'node:child_process'

it('boots the requested guest after its previous emulator disconnects while still holding the AVD', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-avd-lock-'))
  const fixture = join(dir, 'emulator.cjs')
  const serialPath = `${fixture}.serial`
  const emulator = process.platform === 'win32' ? join(dir, 'emulator.cmd') : fixture
  const sdk = { adb: 'adb', sdkRoot: null, emulator }
  const children: ChildProcess[] = []
  try {
    await writeFile(
      fixture,
      `#!/usr/bin/env node
const fs = require('node:fs')
if (!fs.existsSync(__filename + '.attempted')) {
  fs.writeFileSync(__filename + '.attempted', '')
  console.error('FATAL | Running multiple emulators with the same AVD is an experimental feature.')
  process.exit(1)
}
const port = process.argv[process.argv.indexOf('-port') + 1]
fs.writeFileSync(__filename + '.serial', 'emulator-' + port)
setTimeout(() => {}, 500)
`,
      { mode: 0o755 }
    )
    if (emulator !== fixture) {
      await writeFile(emulator, `@"${process.execPath}" "%~dp0emulator.cjs" %*\r\n`)
    }
    const runner: AndroidCommandRunner = async (program, args) => {
      let stdout = ''
      if (program === emulator || args.includes('emu')) {
        stdout = 'Test_Phone'
      } else if (args[0] === 'devices') {
        const serial = await readFile(serialPath, 'utf8').catch(() => '')
        stdout = serial ? `${serial} device transport_id:2` : ''
      } else if (args.at(-1) === 'sys.boot_completed') {
        stdout = '1'
      }
      return { code: 0, stdout, stderr: '' }
    }
    const serial = await bootAndroidDevice(runner, sdk, 'Test_Phone', {
      bootTimeoutMs: 5000,
      pollIntervalMs: 20,
      sleep: delay,
      signal: new AbortController().signal,
      onLaunch: (_serial, child) => children.push(child)
    })
    expect(serial).toBe(await readFile(serialPath, 'utf8'))
    expect(children).toHaveLength(2)
  } finally {
    await Promise.all(children.map(terminateAndroidChild))
    await rm(dir, { recursive: true, force: true })
  }
})
