import { createHash } from 'node:crypto'
import { readProjectFile } from './project-files'
import { realpath, stat } from 'node:fs/promises'
import type { ComposePreviewSource } from '../../shared/compose-preview'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { resolveLocalProjectRuntimeForWorktreeId } from '../workspaces/execution-host/local-project-runtime-resolution'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import { resolveComposeSource } from './source-model'

export async function resolvePreviewWorkspace(
  store: Store,
  runtime: OrcaRuntimeService,
  worktreeId: string,
  signal?: AbortSignal
) {
  const workspace = await runtime.showManagedWorktree(`id:${worktreeId}`, LOCAL_EXECUTION_HOST_ID)
  signal?.throwIfAborted()
  const host = resolveLocalProjectRuntimeForWorktreeId(store, worktreeId)
  if (
    workspace.hostId !== LOCAL_EXECUTION_HOST_ID ||
    workspace.runtimeOwnerEnvironmentId ||
    host?.status === 'repair-required' ||
    host?.runtime.kind === 'wsl' ||
    /^(?:\\\\|\/\/)/.test(workspace.path)
  ) {
    throw new Error('Compose previews require a native local Android workspace.')
  }
  return { workspace, root: await realpath(workspace.path) }
}

export async function resolvePreviewTarget(
  store: Store,
  runtime: OrcaRuntimeService,
  args: ComposePreviewSource,
  buffer?: string,
  signal?: AbortSignal
) {
  const { workspace, root } = await resolvePreviewWorkspace(store, runtime, args.worktreeId, signal)
  if (
    /^(?:\\\\|\/\/)/.test(args.sourcePath) ||
    (!isDescendantOrEqualExact(args.sourcePath, workspace.path) &&
      !isDescendantOrEqualExact(args.sourcePath, root))
  ) {
    throw new Error('Source is outside this workspace.')
  }
  const path = await realpath(args.sourcePath)
  if (!isDescendantOrEqualExact(path, root)) {
    throw new Error('Source is outside this workspace.')
  }
  const source = buffer ?? (await readProjectFile(root, path))
  if (source === null) {
    return null
  }
  const target = await resolveComposeSource(root, path, source, args.variant, signal)
  signal?.throwIfAborted()
  if (!target) {
    return null
  }
  const info = await stat(target.projectRoot, { bigint: true })
  const key = JSON.stringify([
    workspace.id,
    root,
    target.projectRoot,
    String(info.dev),
    String(info.ino)
  ])
  return { target, key, path, revision: createHash('sha256').update(source).digest('hex') }
}
