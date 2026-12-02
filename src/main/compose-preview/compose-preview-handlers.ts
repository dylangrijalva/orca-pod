import { BrowserWindow, dialog, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { createHash } from 'node:crypto'
import { readProjectFile } from './project-files'
import { listQuickOpenFiles } from '../ipc/filesystem/search/filesystem-list-files'
import { listComposePreviewFiles } from './list-compose-preview-files'
import { resolvePreviewWorkspace, resolvePreviewTarget } from './compose-preview-workspace'
import { isAbsolute } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isComposePreviewSourcePath } from '../../shared/compose-preview'
import type { ComposePreviewInventory, ComposePreviewResult } from '../../shared/compose-preview'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../ipc/ui'
import { discoverAndroidPreviews, probeAndroidCli, renderAndroidPreviews } from './android-cli'
import { PreviewRenderQueue } from './preview-render-queue'
import { isComposePreviewProjectTrusted, trustComposePreviewProject } from './compose-preview-trust'

const sourceRequest = lazyZodSchema(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    sourcePath: z.string().max(8192).endsWith('.kt').refine(isAbsolute),
    variant: z
      .string()
      .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/)
      .optional()
  })
)
const requestId = lazyZodSchema(() => z.string().min(1).max(128))
const inspectRequest = lazyZodSchema(() =>
  sourceRequest.extend({
    buffer: z
      .string()
      .max(1024 * 1024)
      .optional()
  })
)
const renderRequest = lazyZodSchema(() => sourceRequest.extend({ requestId }))

export function registerComposePreviewHandlers(
  ipc: IpcHandleRegistrar,
  store: Store,
  runtime: OrcaRuntimeService
): () => Promise<void> {
  // Renders left running by tabs the user switched away from finish in turn.
  const queue = new PreviewRenderQueue<ComposePreviewResult>({ supersede: false })
  const observed = new WeakSet<WebContents>()
  let inspection: AbortController | undefined
  const inventory = new PreviewRenderQueue<ComposePreviewInventory>()
  let setup: AbortController | undefined
  let epoch = 0
  let asking = false
  let closing = false
  let setupDone: Promise<unknown> | undefined

  function reset(): void {
    epoch++
    queue.cancel()
    setup?.abort()
    inspection?.abort()
    inventory.cancel()
  }

  const unsubscribe = store.onSettingsChanged((updates) => {
    if (
      'composePreviewEnabled' in updates ||
      'androidCliPath' in updates ||
      'androidSdkPath' in updates
    ) {
      reset()
    }
  })
  function check(event: IpcMainInvokeEvent): void {
    if (closing) {
      throw new Error('Orca is closing.')
    }
    const sender = event.sender
    if (
      sender.isDestroyed() ||
      !isTrustedUIRenderer(sender) ||
      event.senderFrame !== sender.mainFrame
    ) {
      throw new Error('Compose previews require the main Orca window.')
    }
    if (store.getSettings().composePreviewEnabled !== true) {
      throw new Error('Enable Compose previews in Android Development settings.')
    }
    if (!observed.has(sender)) {
      observed.add(sender)
      sender.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) {
          reset()
        }
      })
      sender.on('render-process-gone', reset)
      sender.once('destroyed', reset)
    }
  }

  function assertCurrent(event: IpcMainInvokeEvent, started: number): void {
    check(event)
    if (epoch !== started) {
      throw new Error('Compose preview session changed.')
    }
  }

  ipc.handle('composePreview:list', async (event, input: unknown) => {
    check(event)
    const args = sourceRequest.pick({ worktreeId: true }).extend({ requestId }).parse(input)
    return inventory.submit(args.requestId, async (signal) => {
      const { root } = await resolvePreviewWorkspace(store, runtime, args.worktreeId, signal)
      const paths = await listQuickOpenFiles(
        root,
        store,
        undefined,
        signal,
        undefined,
        undefined,
        isComposePreviewSourcePath,
        { includeIgnored: false, followSymlinks: false }
      )
      return listComposePreviewFiles(root, paths, signal)
    })
  })

  ipc.handle('composePreview:inspect', async (event, input: unknown) => {
    check(event)
    const started = epoch
    const args = inspectRequest.parse(input)
    inspection?.abort()
    const controller = new AbortController()
    inspection = controller
    try {
      const found = await resolvePreviewTarget(store, runtime, args, args.buffer, controller.signal)
      assertCurrent(event, started)
      return found
        ? { ...found.target, trusted: isComposePreviewProjectTrusted(store, found.key) }
        : null
    } finally {
      if (inspection === controller) {
        inspection = undefined
      }
    }
  })

  ipc.handle('composePreview:trust', async (event, input: unknown) => {
    check(event)
    const started = epoch
    const args = sourceRequest.parse(input)
    const found = await resolvePreviewTarget(store, runtime, args)
    assertCurrent(event, started)
    if (!found) {
      throw new Error('Save an eligible preview before trusting this project.')
    }
    if (isComposePreviewProjectTrusted(store, found.key)) {
      return true
    }
    if (asking) {
      throw new Error('A project approval is already open.')
    }
    asking = true
    try {
      const parent = BrowserWindow.fromWebContents(event.sender)
      if (!parent) {
        throw new Error('Open the project in the main Orca window.')
      }
      const answer = await dialog.showMessageBox(parent, {
        type: 'question',
        buttons: ['Cancel', 'Trust project'],
        defaultId: 0,
        cancelId: 0,
        title: 'Trust Android project',
        message: 'Allow this project to build Compose previews?',
        detail: `${
          found.target.projectRoot
        }\n\nGradle scripts, plugins, and preview functions run as your user. Trust lasts until previews are disabled.`
      })
      assertCurrent(event, started)
      if (answer.response !== 1) {
        return false
      }
      await trustComposePreviewProject(store, found.key)
      return true
    } finally {
      asking = false
    }
  })

  ipc.handle('composePreview:render', (event, input: unknown) => {
    check(event)
    const args = renderRequest.parse(input)
    return queue.submit(args.requestId, async (signal) => {
      const found = await resolvePreviewTarget(store, runtime, args, undefined, signal)
      signal.throwIfAborted()
      if (!found) {
        throw new Error('The saved file has no eligible preview.')
      }
      if (!isComposePreviewProjectTrusted(store, found.key)) {
        throw new Error('Trust this Android project before rendering.')
      }
      const { target, path } = found
      if (!target.variant) {
        throw new Error('Choose an Android build variant before rendering.')
      }
      const revision = found.revision
      const settings = store.getSettings()
      const cli = await probeAndroidCli(settings.androidCliPath ?? undefined, signal)
      const options = {
        executable: cli.executable,
        projectRoot: target.projectRoot,
        module: target.moduleId,
        variant: target.variant,
        sdkPath: settings.androidSdkPath ?? undefined,
        signal
      }
      const inventory = await discoverAndroidPreviews(options)
      const listed = new Set(inventory.map((row) => row.selector))
      signal.throwIfAborted()
      const selected = target.declarations.filter(({ selector }) => listed.has(selector))
      const missing = target.declarations
        .filter(({ selector }) => !listed.has(selector))
        .map(({ selector, name }) => ({
          selector,
          name,
          error: 'Android CLI did not discover this declaration for the selected variant.'
        }))
      const images = selected.length
        ? await renderAndroidPreviews(
            options,
            selected.map(({ selector }) => selector),
            inventory
          )
        : []
      signal.throwIfAborted()
      const saved = await readProjectFile(target.projectRoot, path)
      if (saved === null || revision !== createHash('sha256').update(saved).digest('hex')) {
        throw new Error('The saved Kotlin file changed during rendering. Refresh to rebuild.')
      }
      const cards = [
        ...images.map(({ dataUrl, ...card }) => ({ ...card, image: dataUrl })),
        ...missing
      ]
      const order = new Map(target.declarations.map(({ selector }, index) => [selector, index]))
      cards.sort((a, b) => (order.get(a.selector) ?? 0) - (order.get(b.selector) ?? 0))
      const annotations = new Map(target.declarations.map((d) => [d.selector, d.annotationKey]))
      return {
        revision,
        cards: cards.map((card) => ({ ...card, annotationKey: annotations.get(card.selector) }))
      }
    })
  })

  ipc.handle('composePreview:cancel', (event, input: unknown) => {
    if (isTrustedUIRenderer(event.sender) && event.senderFrame === event.sender.mainFrame) {
      const id = z.object({ requestId }).parse(input).requestId
      inventory.cancel(id)
      queue.cancel(id)
    }
  })
  ipc.handle('composePreview:checkSetup', async (event) => {
    check(event)
    if (setup) {
      throw new Error('Android CLI setup check is already running.')
    }
    const controller = new AbortController()
    setup = controller
    try {
      const probe = probeAndroidCli(
        store.getSettings().androidCliPath ?? undefined,
        controller.signal
      )
      setupDone = probe
      const cli = await probe
      controller.signal.throwIfAborted()
      return `Android CLI ${cli.version} supports headless previews.`
    } finally {
      setup = undefined
      setupDone = undefined
    }
  })
  ipc.handle('composePreview:chooseExecutable', async (event) => {
    check(event)
    const started = epoch
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent) {
      throw new Error('Open Android Development settings in the main window.')
    }
    const picked = await dialog.showOpenDialog(parent, {
      title: 'Choose the Android CLI executable',
      properties: ['openFile']
    })
    assertCurrent(event, started)
    if (!picked.canceled && picked.filePaths[0]) {
      store.updateSettings({ androidCliPath: picked.filePaths[0] }, { notifyListeners: true })
    }
  })
  ipc.handle('composePreview:resetExecutable', (event) => {
    check(event)
    store.updateSettings({ androidCliPath: null }, { notifyListeners: true })
  })
  return async () => {
    closing = true
    reset()
    unsubscribe()
    await Promise.allSettled([queue.drain(), inventory.drain(), setupDone])
  }
}
