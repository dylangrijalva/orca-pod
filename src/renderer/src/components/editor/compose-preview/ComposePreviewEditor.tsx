import { useEffect, useMemo, useRef, useState } from 'react'
import { ComposePreviewToolbar } from './ComposePreviewToolbar'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SecuritySurface } from '@/components/ui/security-surface'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ResizeHandle } from '@/components/pane-resize/PaneSplitResizeHandle'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getOpenFileExecutionHostId } from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { useAppStore } from '@/store/index'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  buildFileViewPreferenceKey,
  readFileViewPreference,
  writeFileViewPreference
} from '../view-mode/file-view-preference-storage'
import { isEditorWritableView } from '../save/queue/editor-save-writer-view'
import { ComposePreviewGallery } from './ComposePreviewGallery'
import { useComposeRender } from './use-compose-render'
import { useComposeSource } from './use-compose-source'
import {
  buildComposePreviewViewKey,
  restoreComposePreviewView,
  useParkComposePreviewView
} from './compose-preview-view-cache'

const MODE_STORAGE = 'orca.composePreview.mode'
const VARIANT_STORAGE = 'orca.composePreview.variant'
type Mode = 'code' | 'split' | 'design'
function isMode(value: unknown): value is Mode {
  return value === 'code' || value === 'split' || value === 'design'
}

export function isComposePreviewSource(file: OpenFile): boolean {
  return (
    file.filePath.endsWith('.kt') &&
    isEditorWritableView(file) &&
    !file.isUntitled &&
    file.externalMutation !== 'deleted' &&
    file.externalMutation !== 'renamed' &&
    getOpenFileExecutionHostId(file) === 'local'
  )
}

export function ComposePreviewEditor({
  file,
  viewId,
  buffer,
  saved,
  onSave,
  children
}: {
  file: OpenFile
  viewId: string
  buffer: string
  saved: string
  onSave: (content: string) => Promise<boolean>
  children: React.ReactNode
}) {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const enabled = useAppStore((s) => s.settings?.composePreviewEnabled === true)
  const autoRefresh = useAppStore((s) => s.settings?.composePreviewAutoRefresh !== false)
  const active = useAppStore((s) => {
    if (
      !enabled ||
      s.activeView !== 'terminal' ||
      s.activeWorktreeId !== file.worktreeId ||
      s.activeTabType !== 'editor' ||
      s.activeFileId !== file.id ||
      (s.activeWorkspaceExecutionHostId && s.activeWorkspaceExecutionHostId !== 'local')
    ) {
      return false
    }
    const tab = selectActiveTabForWorktree(s, file.worktreeId)
    return (
      tab?.entityId === file.id &&
      (viewId === file.id || tab.id === viewId) &&
      (!tab.executionHostId || tab.executionHostId === 'local')
    )
  })
  const api =
    active && getOpenFileExecutionHostId(file) === 'local' ? window.api.composePreview : undefined
  const fileKey = buildFileViewPreferenceKey(file)
  const [mode, setMode] = useState<Mode>(() => {
    const stored = readFileViewPreference(MODE_STORAGE, fileKey)
    return isMode(stored) ? stored : 'split'
  })
  const viewKey = buildComposePreviewViewKey(viewId, fileKey)
  const [restored] = useState(() => restoreComposePreviewView(viewKey))
  const [ratio, setRatio] = useState(restored?.ratio ?? 0.5)
  const [variant, setVariant] = useState(restored?.variant)
  const [trustRevision, setTrustRevision] = useState(0)
  const session = useMemo(() => ({ api }), [api])
  const [intent, setIntent] = useState<{ session: typeof session; request: number }>()
  const [failure, setFailure] = useState<{ session: typeof session; message: string }>()
  const request = intent?.session === session ? intent.request : 0
  const actionError = failure?.session === session ? failure.message : ''
  function refresh(): void {
    setFailure(undefined)
    setIntent((previous) => ({
      session,
      request: previous?.session === session ? previous.request + 1 : 1
    }))
  }
  const source = useMemo(
    () => ({ worktreeId: file.worktreeId, sourcePath: file.filePath, variant }),
    [file.worktreeId, file.filePath, variant]
  )
  const dirty = file.isDirty || buffer !== saved || file.externalMutation === 'changed'
  const { knownTarget, target, inputRevision, diagnostic } = useComposeSource(
    api,
    source,
    buffer,
    dirty,
    trustRevision,
    restored?.knownTarget
  )
  const projectKey =
    knownTarget && JSON.stringify([file.worktreeId, knownTarget.projectRoot, knownTarget.moduleId])
  useEffect(() => {
    if (!knownTarget || !projectKey || variant) {
      return
    }
    const previous = readFileViewPreference(VARIANT_STORAGE, projectKey)
    if (
      typeof previous === 'string' &&
      previous !== knownTarget.variant &&
      (knownTarget.variants?.includes(previous) ||
        (!knownTarget.variants?.length && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(previous)))
    ) {
      setVariant(previous)
    }
  }, [knownTarget, projectKey, variant])
  const actions = useRef(0)
  useEffect(
    () => () => {
      actions.current++
    },
    [api, source]
  )

  const open = mode !== 'code'
  const hasDeclarations = enabled && !!knownTarget?.declarations.length
  const showCanvas = open && knownTarget && hasDeclarations
  const renderScope =
    api && knownTarget?.trusted && knownTarget.variant && knownTarget.declarations.length > 0
      ? JSON.stringify([
          source.worktreeId,
          source.sourcePath,
          knownTarget.projectRoot,
          knownTarget.moduleId,
          knownTarget.variant
        ])
      : null
  const render = useComposeRender({
    viewKey,
    api,
    source,
    visible: open,
    scope: renderScope,
    request,
    inputRevision,
    saved,
    dirty,
    autoRefresh,
    restored
  })
  useParkComposePreviewView(viewKey, file.filePath, () => ({
    ratio,
    variant,
    knownTarget,
    ...render.retained()
  }))

  function chooseMode(next: string): void {
    if (!isMode(next) || next === mode) {
      return
    }
    if (next !== 'code' && !open && !render.pending && (!render.snapshot || render.stale)) {
      refresh()
    }
    setFailure(undefined)
    setMode(next)
    writeFileViewPreference(MODE_STORAGE, fileKey, next)
  }
  async function trust(): Promise<void> {
    if (!api || !target?.variant) {
      return
    }
    const generation = ++actions.current
    setFailure(undefined)
    try {
      if (
        (await api.trust({ ...source, variant: target.variant })) &&
        generation === actions.current
      ) {
        setTrustRevision((n) => n + 1)
        refresh()
      }
    } catch (err) {
      if (generation === actions.current) {
        setFailure({ session, message: String(err) })
      }
    }
  }
  async function saveAndRefresh(): Promise<void> {
    const generation = ++actions.current
    try {
      if ((await onSave(buffer)) && generation === actions.current) {
        refresh()
      }
    } catch (err) {
      if (generation === actions.current) {
        setFailure({ session, message: String(err) })
      }
    }
  }
  function reveal(line: number): void {
    if (mode === 'design') {
      chooseMode('split')
    }
    useAppStore.getState().setPendingEditorReveal({
      filePath: file.filePath,
      fileId: file.id,
      viewStateId: viewId,
      line,
      column: 1,
      matchLength: 0
    })
  }

  const cards = render.snapshot?.result.cards ?? []
  const error = actionError || render.error || diagnostic
  const needsVariant = knownTarget?.requiresVariantSelection || !knownTarget?.variant
  return (
    <div className="flex h-full min-h-0 flex-col">
      {hasDeclarations && (
        <div className="flex shrink-0 items-center justify-end border-b border-border px-2 py-1">
          <ToggleGroup
            type="single"
            variant="segmented-pill"
            aria-label={t('composePreview.mode', 'Compose preview mode')}
            value={mode}
            onValueChange={chooseMode}
          >
            <ToggleGroupItem value="code">{t('composePreview.code', 'Code')}</ToggleGroupItem>
            <ToggleGroupItem value="split">{t('composePreview.split', 'Split')}</ToggleGroupItem>
            <ToggleGroupItem value="design">{t('composePreview.design', 'Design')}</ToggleGroupItem>
          </ToggleGroup>
        </div>
      )}
      {diagnostic && !hasDeclarations && (
        <p
          role="status"
          className="shrink-0 border-b border-border px-3 py-1 text-xs text-muted-foreground"
        >
          {diagnostic}
        </p>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn('relative min-h-0 min-w-0', showCanvas && mode === 'design' && 'hidden')}
          style={{ flex: showCanvas && mode === 'split' ? `${ratio} 1 0%` : '1 1 0%' }}
        >
          {children}
        </div>
        {showCanvas && mode === 'split' && (
          <ResizeHandle
            thin
            direction="horizontal"
            onResizeStart={() => {}}
            onRatioChange={setRatio}
          />
        )}
        {showCanvas && (
          <section
            aria-label={t('composePreview.title', 'Compose preview')}
            className="flex min-h-0 min-w-0 flex-col bg-background"
            style={{ flex: mode === 'split' ? `${1 - ratio} 1 0%` : '1 1 0%' }}
          >
            <ComposePreviewToolbar
              target={knownTarget}
              pending={render.pending}
              onRefresh={refresh}
              onVariant={(v) => {
                if (projectKey) {
                  writeFileViewPreference(VARIANT_STORAGE, projectKey, v)
                }
                setVariant(v)
                refresh()
              }}
            />
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground"
            >
              {render.pending && <LoadingSpinner className="size-4" />}
              {needsVariant
                ? t(
                    'composePreview.selectBeforeBuild',
                    'Choose a build variant to render this file.'
                  )
                : !knownTarget.trusted
                  ? t(
                      'composePreview.requiresTrust',
                      'Rendering runs this project’s Gradle build and preview code.'
                    )
                  : render.pending
                    ? t('composePreview.rendering', 'Rendering saved previews…')
                    : render.cancelled
                      ? t('composePreview.cancelled', 'Render cancelled.')
                      : render.snapshot
                        ? t('composePreview.rendered', 'Saved revision {{revision}} · {{time}}', {
                            revision: render.snapshot.result.revision.slice(0, 8),
                            time: new Date(render.snapshot.finishedAt).toLocaleTimeString(
                              intlLocale
                            )
                          })
                        : !error
                          ? t('composePreview.waiting', 'Refresh to render the saved file.')
                          : null}
              {render.stale && t('composePreview.stale', 'Out of date.')}
              {dirty && t('composePreview.unsaved', 'Unsaved edits are excluded.')}
              {dirty && knownTarget.trusted && !needsVariant && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={render.pending}
                  onClick={() => void saveAndRefresh()}
                >
                  {t('composePreview.saveRefresh', 'Save & refresh')}
                </Button>
              )}
              {render.pending && (
                <Button variant="ghost" size="xs" onClick={render.cancel}>
                  {t('composePreview.cancel', 'Cancel')}
                </Button>
              )}
            </div>
            {!knownTarget.trusted && !needsVariant && (
              <SecuritySurface>
                <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
                  <code className="break-all text-xs">{knownTarget.projectRoot}</code>
                  <Button size="xs" disabled={!target} onClick={() => void trust()}>
                    {t('composePreview.trust', 'Review project trust')}
                  </Button>
                </div>
              </SecuritySurface>
            )}
            {error && (
              <div
                role="alert"
                className="mx-3 mb-2 max-h-36 overflow-auto scrollbar-editor rounded-md border border-border p-2"
              >
                <p className="whitespace-pre-wrap break-words text-xs text-destructive">{error}</p>
                <Button
                  size="xs"
                  variant="link"
                  onClick={() => {
                    const state = useAppStore.getState()
                    state.openSettingsTarget({ pane: 'android-development', repoId: null })
                    state.openSettingsPage()
                  }}
                >
                  {t('composePreview.settings', 'Android Development settings')}
                </Button>
              </div>
            )}
            {cards.length > 0 && (
              <ComposePreviewGallery
                cards={cards}
                declarations={target?.declarations ?? []}
                onSource={reveal}
              />
            )}
            {knownTarget.trusted &&
              render.snapshot &&
              !cards.length &&
              !render.pending &&
              !error && (
                <p className="px-3 text-xs text-muted-foreground">
                  {render.stale
                    ? t(
                        'composePreview.changedDeclarations',
                        'The saved preview declarations changed. Refresh after saving.'
                      )
                    : t(
                        'composePreview.noResults',
                        'The saved file produced no matching previews.'
                      )}
                </p>
              )}
          </section>
        )}
      </div>
    </div>
  )
}
