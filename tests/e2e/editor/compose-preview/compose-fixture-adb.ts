import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, mkdir, realpath, readFile, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { join, dirname } from 'node:path'
import { promisify } from 'node:util'
import { spawnProcess } from '@orca/process-host'
import { expect } from '@stablyai/playwright-test'
import { createElectronHomeIsolation } from '../../desktop/electron-fixtures/electron-home-isolation'

const exec = promisify(execFile)
const host = '127.0.0.1'

async function checkFreePort(port: number) {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(port, host, () => probe.close(() => resolve()))
  })
}

async function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    socket.once('error', () => resolve(false))
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
  })
}

export async function startComposeFixtureAdb(isolatedHome: string): Promise<() => Promise<void>> {
  if (!process.env.ORCA_E2E_ANDROID_AVD_A && !process.env.ORCA_E2E_ANDROID_AVD_B) {
    return async () => {}
  }
  const port = Number(process.env.ANDROID_ADB_SERVER_PORT)
  const sdk = process.env.ANDROID_HOME
  if (
    !sdk ||
    !process.env.ANDROID_AVD_HOME ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port >= 65536 ||
    port === 5037 ||
    process.env.ADB_LOCAL_TRANSPORT_MAX_PORT !== '0' ||
    process.env.ADB_MDNS_AUTO_CONNECT !== '0' ||
    process.env.ADB_SERVER_SOCKET
  ) {
    throw new Error(
      'Use an isolated ADB port, ANDROID_HOME, ADB_LOCAL_TRANSPORT_MAX_PORT=0 and ADB_MDNS_AUTO_CONNECT=0 for disposable emulators.'
    )
  }
  const isolated = createElectronHomeIsolation({
    inheritedEnv: process.env,
    launchEnv: {},
    extraEnv: {},
    userDataDir: dirname(isolatedHome)
  })
  if (isolated.isolatedHome !== isolatedHome) {
    throw new Error('ADB verification requires the isolated Electron home.')
  }
  await checkFreePort(port)
  const env = {
    ...isolated.env,
    ANDROID_USER_HOME: join(isolatedHome, '.android'),
    ADB_VENDOR_KEYS: ''
  }
  const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  await mkdir(env.ANDROID_USER_HOME, { recursive: true })
  const avdHome = await realpath(process.env.ANDROID_AVD_HOME ?? '')
  const developerAvds = await realpath(join(isolated.realHome, '.android', 'avd')).catch(
    () => undefined
  )
  if (avdHome === developerAvds) {
    throw new Error('Set ANDROID_AVD_HOME to a directory dedicated to the disposable devices.')
  }
  const identity = join(avdHome, '.orca-compose-test-keys')
  const marker = join(identity, 'generated-for-compose-tests')
  const generated = 'Orca disposable AVD identity v1\n'
  try {
    await mkdir(identity, { mode: 0o700 })
    await exec(adb, ['keygen', join(identity, 'adbkey')], { env, timeout: 10_000 })
    await writeFile(marker, generated, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
  }
  if ((await realpath(identity)) !== identity || (await readFile(marker, 'utf8')) !== generated) {
    throw new Error('Unexpected identity directory in the disposable AVD home.')
  }
  // Keep guest authorization across retries while each Electron profile still owns its own keys.
  for (const name of ['adbkey', 'adbkey.pub']) {
    const source = join(identity, name)
    if ((await realpath(source)) !== source) {
      throw new Error('Refusing a linked test ADB key.')
    }
    await copyFile(source, join(env.ANDROID_USER_HOME, name), constants.COPYFILE_EXCL)
  }
  const server = spawnProcess({
    program: adb,
    args: ['-L', `tcp:${port}`, '--one-device', 'ORCA_TEST_NO_USB', 'server', 'nodaemon'],
    env,
    stdio: ['ignore', 'ignore', 'pipe']
  })
  let diagnostic = ''
  server.stderr?.on('data', (chunk: Buffer) => {
    diagnostic = (diagnostic + chunk.toString()).slice(-1000)
  })
  const closed = new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.once('close', () => resolve())
  })
  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) {
      server.kill()
    }
    await closed
  }
  try {
    await expect
      .poll(
        async () => {
          if (server.exitCode !== null || server.signalCode !== null) {
            throw new Error(`The isolated ADB server failed to start. ${diagnostic}`)
          }
          return listening(port)
        },
        { timeout: 10_000 }
      )
      .toBe(true)
    const { stdout } = await exec(adb, ['-H', host, '-P', String(port), 'devices'], {
      env,
      timeout: 5000
    })
    if (stdout.trim() !== 'List of devices attached') {
      throw new Error('The disposable ADB server must begin with an empty device inventory.')
    }
    return stop
  } catch (error) {
    await stop()
    throw error
  }
}
