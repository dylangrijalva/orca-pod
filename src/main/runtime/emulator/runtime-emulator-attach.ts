import type { EmulatorBridge } from '../../emulator/emulator-bridge'
import { EmulatorError } from '../../emulator/emulator-errors'
import { isAndroidInstanceId } from '../../emulator/android/android-instance-identity'
import { emulatorFailureText } from '../../../shared/emulator/emulator-failure-copy'
import { resolveDefaultAttachDevice } from '../../emulator/emulator-default-attach-device'
import {
  rememberEmulatorDevice,
  rememberWorkspaceAvd,
  resolveEmulatorOpeningPreference
} from '../../emulator/emulator-opening-preference'
import type { RuntimeEmulatorCommandHost } from './runtime-emulator-commands'
import type { EmulatorBackendKind, EmulatorSessionInfo } from '../../emulator/emulator-types'
import {
  getEmulatorOpeningMode,
  type EmulatorSelectionRequired
} from '../../../shared/emulator/emulator-opening-preferences'

export type RuntimeEmulatorAttachParams = {
  device?: string
  /** Only devices of this backend; a paired desktop shows a server's iOS simulators only. */
  backend?: EmulatorBackendKind
  worktree?: string
  focus?: boolean
  sidebar?: boolean
  restart?: boolean
  restoreOnly?: boolean
  userInitiated?: boolean
}
type Result = {
  attached: boolean
  info?: EmulatorSessionInfo
  selectionRequired?: EmulatorSelectionRequired
}

type ListedDevice = Awaited<ReturnType<EmulatorBridge['listAllDevices']>>[number]

/** A device's id, or an Android AVD's name, which Android attaches also accept. */
function namesDevice(item: ListedDevice, device: string): boolean {
  return (
    item.id === device ||
    item.instanceId === device ||
    (item.backend === 'android' &&
      ['avd', 'emulator'].includes(item.detail ?? '') &&
      item.name === device)
  )
}

function activeSelector(session: EmulatorSessionInfo | null): string | undefined {
  return session?.instanceId ?? session?.deviceUdid
}

function otherBackendError(backend: EmulatorBackendKind | undefined): EmulatorError {
  return new EmulatorError(
    'emulator_backend_unsupported',
    `This emulator is ${backend === 'android' ? 'an Android' : 'an iOS'} device, which this window can't show.`
  )
}

export class RuntimeEmulatorAttach {
  private choiceGeneration = 0
  private requestNumber = 0
  private unresolvedRequests = 0
  private readonly latestByWorkspace = new Map<string, { ticket: number; restoreOnly: boolean }>()
  constructor(
    private readonly host: RuntimeEmulatorCommandHost,
    private readonly requireBridge: () => EmulatorBridge,
    private readonly notify: (
      worktreeId: string,
      info: EmulatorSessionInfo,
      focus?: boolean,
      sidebar?: boolean
    ) => void
  ) {}

  async attach(params: RuntimeEmulatorAttachParams): Promise<Result> {
    const settings = this.host.getSettings()
    if (settings.mobileEmulatorEnabled === false) {
      throw new EmulatorError('emulator_disabled', emulatorFailureText('disabled'))
    }
    const ofBackend = (item: { backend?: EmulatorBackendKind }) =>
      !params.backend || item.backend === params.backend
    const choiceGeneration =
      params.userInitiated && params.device && !params.restoreOnly
        ? ++this.choiceGeneration
        : undefined
    const bridge = this.requireBridge()
    const ticket = ++this.requestNumber
    let worktreeId: string | undefined
    this.unresolvedRequests++
    const assertCurrent = () => {
      if (worktreeId && this.latestByWorkspace.get(worktreeId)?.ticket !== ticket) {
        throw new EmulatorError(
          'emulator_attach_superseded',
          'A newer device selection replaced this connection.'
        )
      }
    }
    let selectedDevice: ListedDevice | undefined
    const remember = (info: EmulatorSessionInfo) => {
      if (params.restoreOnly || !this.host.updateEmulatorSettings) {
        return
      }
      try {
        const current = this.host.getSettings()
        const updates: Pick<
          typeof current,
          'mobileEmulatorRecentDevices' | 'mobileEmulatorWorkspaceAvds'
        > = {}
        if (selectedDevice && choiceGeneration === this.choiceGeneration) {
          updates.mobileEmulatorRecentDevices = rememberEmulatorDevice(
            selectedDevice,
            current.mobileEmulatorRecentDevices ?? []
          )
        }
        const saved = rememberWorkspaceAvd(
          current.mobileEmulatorWorkspaceAvds ?? [],
          worktreeId,
          info
        )
        if (saved) {
          updates.mobileEmulatorWorkspaceAvds = saved
        }
        if (Object.keys(updates).length) {
          this.host.updateEmulatorSettings(updates)
        }
      } catch (error) {
        console.warn('[emulator] Could not save the last-used device', error)
      }
    }
    try {
      worktreeId = params.worktree
        ? await this.host.resolveEmulatorWorkspaceId(params.worktree)
        : undefined
      if (params.restoreOnly) {
        if (
          !worktreeId ||
          params.backend !== 'android' ||
          !params.device ||
          !isAndroidInstanceId(params.device)
        ) {
          return { attached: false }
        }
        const current = bridge.getActiveForWorktree(worktreeId)
        if (
          this.latestByWorkspace.has(worktreeId) ||
          (current && current.instanceId !== params.device)
        ) {
          return { attached: false }
        }
      }
      if (worktreeId) {
        const previous = this.latestByWorkspace.get(worktreeId)
        if (!previous || previous.restoreOnly || previous.ticket < ticket) {
          this.latestByWorkspace.set(worktreeId, { ticket, restoreOnly: !!params.restoreOnly })
        }
      }
      assertCurrent()
      let device = params.device
      if (params.restart) {
        if (
          !device ||
          !isAndroidInstanceId(device) ||
          params.backend !== 'android' ||
          params.restoreOnly
        ) {
          throw new EmulatorError(
            'emulator_unsupported',
            'Restart requires a running Android virtual device instance ID.'
          )
        }
        const active = bridge.getActiveForWorktree(worktreeId)
        const maySelect = !active || active.instanceId === device
        device = await bridge.restartAndroidInstance(device)
        if (
          !maySelect ||
          (worktreeId && this.latestByWorkspace.get(worktreeId)?.ticket !== ticket)
        ) {
          return { attached: false }
        }
      }
      if (!device && worktreeId) {
        // Another backend's session is someone else's (an agent's attach, say), streaming or not;
        // never switch it away.
        const current = bridge.getActiveForWorktree(worktreeId)
        if (current && !ofBackend(current)) {
          throw otherBackendError(current.backend)
        }
        const active = await bridge.getReusableActiveForWorktree(worktreeId)
        assertCurrent()
        if (active) {
          remember(active)
          this.notify(worktreeId, active, params.focus, params.sidebar)
          return { attached: true, info: active }
        }
      }
      // Listing runs simctl and adb, so one attach lists at most once.
      let listed: Promise<ListedDevice[]> | undefined
      const listAll = (): Promise<ListedDevice[]> => (listed ??= bridge.listAllDevices())
      const explicit = device
      if (explicit && params.backend) {
        const named = (await listAll()).find((item) => namesDevice(item, explicit))
        assertCurrent()
        if (named && !ofBackend(named)) {
          throw otherBackendError(named.backend)
        }
      }
      if (params.userInitiated) {
        const all = await listAll()
        const devices = all.filter(ofBackend)
        assertCurrent()
        if (!device) {
          const current = worktreeId
            ? activeSelector(bridge.getActiveForWorktree(worktreeId))
            : undefined
          const selection = resolveEmulatorOpeningPreference(settings, devices, current)
          if ('selectionRequired' in selection) {
            // A saved device of a backend this caller can't show is still there, not missing.
            // The saved device is still there when the full list finds it; it is just another backend.
            const unfiltered = resolveEmulatorOpeningPreference(settings, all, current)
            const hidden =
              selection.selectionRequired === 'missing' &&
              !('selectionRequired' in unfiltered && unfiltered.selectionRequired === 'missing')
            return {
              attached: false,
              selectionRequired: hidden ? 'ask' : selection.selectionRequired
            }
          }
          device = selection.device
        }
        const chosen = device
        const matches = devices.filter((item) => namesDevice(item, chosen))
        if (matches.length > 1) {
          throw new EmulatorError(
            'emulator_device_not_found',
            'Multiple devices match. Select an instance ID or serial from orca emulator devices --json.'
          )
        }
        selectedDevice = matches[0]
        if (!selectedDevice || selectedDevice.isAvailable === false) {
          return { attached: false, selectionRequired: selectedDevice ? 'unavailable' : 'missing' }
        }
        device = selectedDevice.instanceId ?? device
      } else {
        const listAllDevices = async () => (await listAll()).filter(ofBackend)
        device ??= await resolveDefaultAttachDevice(
          { listAllDevices },
          {
            current: worktreeId
              ? activeSelector(bridge.getActiveForWorktree(worktreeId))
              : undefined,
            // The configured device skips the device list, so a backend-limited attach ignores it.
            configured:
              !params.backend && getEmulatorOpeningMode(settings) === 'specific'
                ? (settings.mobileEmulatorDefaultDeviceUdid ?? undefined)
                : undefined
          }
        )
      }
      if (!device) {
        throw new EmulatorError(
          'emulator_device_not_found',
          emulatorFailureText('noDeviceSpecified')
        )
      }
      if (worktreeId) {
        const reusable = await bridge.getReusableActiveForWorktree(worktreeId, device)
        assertCurrent()
        if (reusable) {
          remember(reusable)
          this.notify(worktreeId, reusable, params.focus, params.sidebar)
          return { attached: true, info: reusable }
        }
        // An agent may have attached another backend since the check above; never switch it away.
        const switching = bridge.getActiveForWorktree(worktreeId)
        if (!params.device && switching && !ofBackend(switching)) {
          throw otherBackendError(switching.backend)
        }
        await bridge.stopActiveForSwitch(worktreeId)
        assertCurrent()
      }
      const lease = await bridge.acquireHelperForDevice(device)
      const { info } = lease
      try {
        assertCurrent()
        if (
          params.worktree &&
          worktreeId &&
          (await this.host.resolveEmulatorWorkspaceId(params.worktree)) !== worktreeId
        ) {
          throw new EmulatorError('emulator_no_active', emulatorFailureText('workspaceChanged'))
        }
        assertCurrent()
      } catch (error) {
        await lease.release({ cleanupIfUnused: true }).catch(() => {})
        if (error instanceof Error && error.message === 'selector_not_found') {
          throw new EmulatorError('emulator_no_active', emulatorFailureText('workspaceChanged'))
        }
        throw error
      }
      if (worktreeId) {
        await bridge.registerActiveEmulator(worktreeId, info, { managed: true })
      }
      await lease.release()
      assertCurrent()
      remember(info)
      if (worktreeId) {
        this.notify(worktreeId, info, params.focus, params.sidebar)
      }
      return { attached: true, info }
    } finally {
      if (--this.unresolvedRequests === 0) {
        this.latestByWorkspace.clear()
      }
    }
  }
}
