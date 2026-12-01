import { ensureAdbOk } from './android-adb-result'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'

// Command options are coupled to SCRCPY_SERVER_VERSION; update protocol handling with the pinned server.

export const SCRCPY_SERVER_VERSION = '2.4'
export const SCRCPY_DEVICE_JAR_PATH = '/data/local/tmp/scrcpy-server.jar'

export function pushScrcpyServerArgs(
  serial: string,
  localJarPath: string,
  deviceJarPath: string = SCRCPY_DEVICE_JAR_PATH
): string[] {
  return ['-s', serial, 'push', localJarPath, deviceJarPath]
}

// tunnel_forward makes adb forward local TCP to the server's abstract socket.
export function scrcpyForwardArgs(serial: string, localPort: number, scid: string): string[] {
  return ['-s', serial, 'forward', `tcp:${localPort}`, `localabstract:scrcpy_${scid}`]
}

export function scrcpyRemoveForwardArgs(serial: string, localPort: number): string[] {
  return ['-s', serial, 'forward', '--remove', `tcp:${localPort}`]
}

export type ScrcpyServerOptions = {
  scid: string
  maxSize?: number
  maxFps?: number
  videoBitRate?: number
  deviceJarPath?: string
  version?: string
}

export function startScrcpyServerArgs(serial: string, options: ScrcpyServerOptions): string[] {
  const version = options.version ?? SCRCPY_SERVER_VERSION
  const jar = options.deviceJarPath ?? SCRCPY_DEVICE_JAR_PATH
  const params = [
    `scid=${options.scid}`,
    'log_level=info',
    'tunnel_forward=true',
    'audio=false',
    'control=true',
    'cleanup=true',
    'clipboard_autosync=false',
    'video_codec=h264',
    'video_codec_options=i-frame-interval=1'
  ]
  if (options.maxSize !== undefined) {
    params.push(`max_size=${options.maxSize}`)
  }
  if (options.maxFps !== undefined) {
    params.push(`max_fps=${options.maxFps}`)
  }
  if (options.videoBitRate !== undefined) {
    params.push(`video_bit_rate=${options.videoBitRate}`)
  }
  return [
    '-s',
    serial,
    'shell',
    `CLASSPATH=${jar}`,
    'app_process',
    '/',
    'com.genymobile.scrcpy.Server',
    version,
    ...params
  ]
}

// `am get-config` names the keyboard type (`-qwerty-`, or `-nokeys-` without a hardware keyboard).
const UHID_KEYBOARD_PROBE = 'test -r /dev/uhid -a -w /dev/uhid && am get-config'

export async function deployScrcpyServer(
  {
    runner,
    sdk,
    serial,
    localJarPath,
    signal
  }: {
    runner: AndroidCommandRunner
    sdk: AndroidSdkPaths
    serial: string
    localJarPath: string
    signal: AbortSignal
  },
  scid: string,
  localPort: number
): Promise<{ port: number; uhidKeyboard: boolean }> {
  // Adding a device's first hardware keyboard can restart activities.
  const [push, uhidKeyboard] = await Promise.all([
    runner(sdk.adb, pushScrcpyServerArgs(serial, localJarPath)),
    runner(sdk.adb, ['-s', serial, 'shell', UHID_KEYBOARD_PROBE])
      .then((result) => /-qwerty-/.test(result.stdout))
      .catch(() => false)
  ])
  ensureAdbOk(push, 'scrcpy server push')
  signal.throwIfAborted()
  const forward = ensureAdbOk(
    await runner(sdk.adb, scrcpyForwardArgs(serial, localPort, scid)),
    'scrcpy port forward'
  )
  const port = localPort || Number(forward.stdout.trim())
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('adb did not return a local scrcpy port')
  }
  return { port, uhidKeyboard }
}
