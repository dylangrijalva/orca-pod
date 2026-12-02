import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ComposePreviewInventory } from '../../../../../shared/compose-preview'
import { resolveRuntimePath } from '../../../../../shared/file-access/cross-platform-path'
import { loadComposePreviewInventory } from './load-compose-preview-inventory'
import {
  buildComposeInventoryKey,
  readComposeInventory,
  storeComposeInventory
} from './compose-preview-inventory-cache'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { Button } from '@/components/ui/button'
import { basename } from '@/lib/path'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { affectsComposePreview } from '../../editor/compose-preview/compose-preview-inputs'

function PreviewFiles({ worktreeId, root }: { worktreeId: string; root: string }) {
  const t = useTranslate()
  const cacheKey = buildComposeInventoryKey(worktreeId, root)
  const [cached] = useState(() => readComposeInventory(cacheKey))
  const [inventory, setInventory] = useState<ComposePreviewInventory | undefined>(cached?.inventory)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(!cached || cached.stale)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const stop = window.api.fs.onFsChanged((event) => {
      if (affectsComposePreview(event, root, root)) {
        clearTimeout(timer)
        timer = setTimeout(() => setRevision((n) => n + 1), 350)
      }
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [root])
  useEffect(() => {
    if (revision === 0 && cached && !cached.stale) {
      return
    }
    const api = window.api.composePreview!
    const controller = new AbortController()
    setPending(true)
    setError('')
    void loadComposePreviewInventory(api, worktreeId, root, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) {
          storeComposeInventory(cacheKey, root, result)
          setInventory(result)
          setPending(false)
        }
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : String(reason))
          setPending(false)
        }
      }
    )
    return () => controller.abort()
  }, [cacheKey, cached, worktreeId, root, revision])

  function open(relativePath: string, line: number): void {
    const filePath = resolveRuntimePath(root, relativePath)
    const state = useAppStore.getState()
    const fileId = state.openFile(
      {
        worktreeId,
        filePath,
        relativePath,
        mode: 'edit',
        language: 'kotlin',
        runtimeEnvironmentId: null
      },
      { suppressActiveRuntimeFallback: true }
    )
    state.setPendingEditorReveal({ filePath, fileId, line, column: 1, matchLength: 0 })
  }

  return (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto scrollbar-sleek px-2 py-1 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span role="status" className="flex items-center gap-1 text-muted-foreground">
          {pending && (
            <>
              <LoadingSpinner className="size-3.5" />
              {t('composePreview.finding', 'Finding previews…')}
            </>
          )}
        </span>
        <Button
          variant="ghost"
          size="xs"
          disabled={pending}
          onClick={() => setRevision((n) => n + 1)}
        >
          {t('composePreview.refresh', 'Refresh')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {!!inventory?.skippedFiles && (
        <p className="text-muted-foreground">
          {t('composePreview.skippedFiles', 'Could not inspect {{total}} source files.', {
            total: inventory.skippedFiles
          })}
        </p>
      )}
      {!error && !pending && !inventory?.files.length && (
        <p className="text-muted-foreground">
          {t('composePreview.emptyInventory', 'No Compose previews found in this workspace.')}
        </p>
      )}
      {inventory?.files.map(({ relativePath, declarations }) => (
        <details open key={relativePath} className="group/file">
          <summary className="flex cursor-pointer items-start gap-1 rounded-sm py-1 font-mono focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown className="mt-0.5 size-3.5 shrink-0 -rotate-90 group-open/file:rotate-0" />
            <span className="min-w-0 truncate" title={relativePath}>
              {basename(relativePath)}
            </span>
          </summary>
          <ul className="pl-4">
            {declarations.map(({ selector, name, line }) => (
              <li key={selector}>
                <Button
                  variant="ghost-inset"
                  size="xs"
                  className="w-full justify-start"
                  onClick={() => open(relativePath, line)}
                >
                  <span className="truncate">{name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  )
}

export default function ComposePreviewPanel() {
  const t = useTranslate()
  const workspace = useActiveWorktree()
  const host = useAppStore((state) => state.activeWorkspaceExecutionHostId)
  if (
    !workspace ||
    (host && host !== 'local') ||
    (workspace.hostId && workspace.hostId !== 'local')
  ) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        {t(
          'composePreview.localWorkspace',
          'Select a local Android workspace to see its previews.'
        )}
      </p>
    )
  }
  return (
    <PreviewFiles
      key={JSON.stringify([workspace.id, workspace.path])}
      worktreeId={workspace.id}
      root={workspace.path}
    />
  )
}
