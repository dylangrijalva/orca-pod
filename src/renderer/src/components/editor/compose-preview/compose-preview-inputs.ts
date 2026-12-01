import {
  isPathInsideOrEqual,
  relativePathInsideRoot
} from '../../../../../shared/file-access/cross-platform-path'
import type { FsChangedPayload } from '../../../../../shared/file-watch/filesystem-change-event'

export function affectsComposePreview(
  payload: FsChangedPayload,
  sourcePath: string,
  root?: string
): boolean {
  if (payload.connectionId || !isPathInsideOrEqual(payload.worktreePath, sourcePath)) {
    return false
  }
  const projectRoot = root ?? payload.worktreePath
  function isInput(path: string, isDirectory: boolean | undefined): boolean {
    const relative = relativePathInsideRoot(projectRoot, path)
    return (
      relative !== null &&
      !/(^|\/)(build|\.gradle|\.kotlin|\.git|node_modules)(\/|$)/.test(relative) &&
      ((isDirectory && /(^|\/)src(\/|$)/.test(relative)) ||
        /(^|\/)src\/[^/]+\/(res|assets)\//.test(relative) ||
        /\.(kt|java|kts|gradle|properties|toml|jar|aar)$|(^|\/)AndroidManifest\.xml$/.test(
          relative
        ))
    )
  }
  return payload.events.some(
    (event) =>
      event.kind === 'overflow' ||
      isInput(event.absolutePath, event.isDirectory) ||
      (event.oldAbsolutePath !== undefined && isInput(event.oldAbsolutePath, event.isDirectory))
  )
}
