import { expect, it } from 'vitest'
import { AndroidDeviceLifecycle } from './android-device-lifecycle'
import type { AndroidCommandRunner } from './android-command-runner'
import { runnerForAndroidTarget } from './android-instance-identity'
import { listAndroidDevices, findRunningAvdSerial } from './android-device-inventory'
import { parseAdbDevices } from './adb-devices'

it('matches console-inaccessible AVDs only by a valid name on their captured transport', async () => {
  const sdk = { sdkRoot: null, adb: 'adb', emulator: 'emulator' }
  const rows = 'emulator-5554 device transport_id:1\nemulator-5556 device transport_id:2'
  const guestNames = new Map([
    ['1', 'External_API_37'],
    ['2', 'bad/name\nExternal_API_37']
  ])
  const runner: AndroidCommandRunner = async (program, args) => {
    let stdout = ''
    if (program === 'emulator') {
      stdout = 'External_API_37'
    } else if (args[0] === 'devices') {
      stdout = rows
    } else if (args.includes('emu')) {
      stdout = 'KO: authentication required'
    } else if (args[0] === '-t' && args.at(-1) === 'ro.boot.qemu.avd_name') {
      stdout = guestNames.get(args[1]) ?? ''
    }
    return { code: 0, stderr: '', stdout }
  }
  const devices = await listAndroidDevices(runner, sdk, { includeSystemMetadata: false })
  expect(devices.map(({ id, avdName }) => [id, avdName])).toEqual([
    ['emulator-5554', 'External_API_37'],
    ['emulator-5556', undefined]
  ])
  guestNames.set('2', 'External_API_37')
  await expect(
    findRunningAvdSerial(runner, sdk, 'External_API_37', parseAdbDevices(rows))
  ).rejects.toThrow('Multiple Android instances')
})

it('rejects the previous VM after a serial and transport ID are both recycled', async () => {
  const first = '998fcc84-857c-4336-a50a-dc477ef89c73'
  let bootId = first
  const runner: AndroidCommandRunner = async (_program, args) => {
    const stdout = args[0] === 'devices' ? 'emulator-5554 device transport_id:12' : bootId
    return { code: 0, stderr: '', stdout }
  }
  const lifecycle = new AndroidDeviceLifecycle({
    runner,
    sdk: () => ({ sdkRoot: null, adb: 'adb', emulator: null }),
    bootTimeoutMs: 1000,
    pollIntervalMs: 10,
    sleep: async () => {},
    disconnect() {}
  })
  const target = await lifecycle.resolve('emulator-5554')
  expect(target.instanceId).toBe(`android-instance:emulator-5554:12:${first}`)
  bootId = '9011a2bc-a009-4450-a413-721a463d342f'
  await expect(lifecycle.resolve(target.instanceId!)).rejects.toThrow('restarted')
  await expect(lifecycle.shutdown(target.instanceId!)).rejects.toThrow('restarted')
})

it('a queued ADB action cannot enter a new VM on the old serial', async () => {
  const target = { serial: 'emulator-5554', transportId: '17' }
  let connectedTransport = '17'
  let taps = 0
  const send: AndroidCommandRunner = async (_binary, args) => {
    const connected = args[0] === '-t' ? args[1] === connectedTransport : args[1] === target.serial
    if (connected) {
      taps++
    }
    return { stdout: '', stderr: '', code: connected ? 0 : 1 }
  }
  const captured = runnerForAndroidTarget(send, target)
  const tap = ['-s', target.serial, 'shell', 'input', 'tap', '1', '2']
  expect((await captured('adb', tap)).code).toBe(0)
  connectedTransport = '18'
  expect((await captured('adb', tap)).code).toBe(1)
  expect(taps).toBe(1)
})
