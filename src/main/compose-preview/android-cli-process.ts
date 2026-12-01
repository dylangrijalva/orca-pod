import { stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { stripTerminalControl } from '../../shared/terminal/protocol/escape/terminal-control-stripping'
import { resolveExecutableCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { candidateSdkRoots } from '../emulator/android/android-sdk-discovery'

const verifiedVersion = '1.1.16919734'

export type AndroidPreviewTarget = {
  executable: string
  projectRoot: string
  module: string
  variant: string
  sdkPath?: string | null
  signal?: AbortSignal
}

export function diagnostic(text: string): string {
  return stripTerminalControl(text).trim().slice(-3000)
}

async function runCli(
  executable: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
  sdkPath?: string | null
) {
  signal?.throwIfAborted()
  const result = await runProcess({
    program: executable,
    args,
    cwd,
    env: sdkPath
      ? { ...process.env, ANDROID_HOME: sdkPath, ANDROID_SDK_ROOT: sdkPath }
      : process.env,
    signal,
    timeoutMs: args.includes('preview') && !args.includes('--help') ? 300_000 : 15_000,
    maxOutputBytes: 768 * 1024,
    killOnOutputLimit: true,
    detached: process.platform !== 'win32',
    terminationBarrier: true
  })
  signal?.throwIfAborted()
  if (result.timedOut || result.outputTruncated) {
    throw new Error(
      result.timedOut ? 'Android CLI timed out.' : 'Android CLI exceeded the output limit.'
    )
  }
  return result
}

export async function probeAndroidCli(cliPath?: string, signal?: AbortSignal) {
  const custom = cliPath?.trim()
  if (custom && !isAbsolute(custom)) {
    throw new Error('Choose the absolute path to your Android CLI executable.')
  }
  const pathEnv = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute).join(delimiter)
  const executable = await resolveExecutableCommandAsync(custom || 'android', { pathEnv })
  if (!executable) {
    throw new Error(
      'Android CLI was not found. Install Android CLI and set its executable in Android Development settings.'
    )
  }
  const cwd = tmpdir()
  const result = await runCli(executable, ['-V'], cwd, signal)
  const version = result.stdout.trim()
  if (result.code !== 0 || version !== verifiedVersion) {
    throw new Error(
      `Compose previews require Android CLI ${verifiedVersion}. ${diagnostic(result.stderr || version)}`
    )
  }
  for (const command of ['list', 'render']) {
    const help = await runCli(executable, ['preview', command, '--help'], cwd, signal)
    const expected =
      command === 'list' ? ['--format'] : ['--format', '--fqn', '--output', '--component-tree']
    if (help.code !== 0 || !expected.every((flag) => help.stdout.includes(flag))) {
      throw new Error(`Android CLI does not provide the required preview ${command} options.`)
    }
  }
  return { executable, version }
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function findPreviewSdkRoot(): Promise<string | undefined> {
  for (const root of candidateSdkRoots(process.env, process.platform, homedir())) {
    if (
      isAbsolute(root) &&
      (await stat(join(root, 'platforms')).catch(() => undefined))?.isDirectory()
    ) {
      return root
    }
  }
  return undefined
}

export async function previewCommand(
  target: AndroidPreviewTarget,
  command: 'list' | 'render',
  flags: string[]
): Promise<unknown[]> {
  const { module, variant } = target
  if (
    !isAbsolute(target.executable) ||
    !isAbsolute(target.projectRoot) ||
    !/^:(?:[\w.-]+(?::[\w.-]+)*)?$/.test(module) ||
    !/^[A-Za-z][A-Za-z0-9_]*$/.test(variant)
  ) {
    throw new Error('Invalid local Android preview target.')
  }
  const sdkPath = target.sdkPath || (await findPreviewSdkRoot())
  const result = await runCli(
    target.executable,
    ['preview', command, `${module}@${variant}`, '--format=json', ...flags],
    target.projectRoot,
    target.signal,
    sdkPath
  )
  let json: unknown
  try {
    json = JSON.parse(result.stdout)
  } catch {
    throw new Error(diagnostic(result.stderr) || 'Android CLI returned an invalid JSON response.')
  }
  if (!record(json) || typeof json.success !== 'boolean') {
    throw new Error('Android CLI returned an unsupported preview response.')
  }
  const error = diagnostic(
    [typeof json.globalError === 'string' ? json.globalError : '', result.stderr]
      .filter(Boolean)
      .join('\n')
  )
  const rows = json[command === 'list' ? 'previews' : 'results']
  if (result.code !== 0 || !json.success) {
    if (command !== 'render' || !Array.isArray(rows) || !rows.length) {
      throw new Error(error || `Android CLI preview ${command} failed.`)
    }
  }
  if (!Array.isArray(rows)) {
    throw new Error('Android CLI omitted the preview inventory.')
  }
  return rows
}
