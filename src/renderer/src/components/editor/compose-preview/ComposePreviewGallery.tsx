import { useState } from 'react'
import { Code2, Copy, Download, Grid2X2, List, Maximize, Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type {
  ComposePreviewCard,
  ComposePreviewTarget
} from '../../../../../shared/compose-preview'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { showDownloadedFileToast } from '@/lib/files/download/downloaded-file-toast'
import { PanZoomImageDialog } from '../document-images/PanZoomImageDialog'

function Tool({
  label,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function CopyPng({ image }: { image: string }) {
  const t = useTranslate()
  async function copy(): Promise<void> {
    try {
      await window.api.ui.writeClipboardImage(image)
      toast.success(t('composePreview.copied', 'Copied as PNG'))
    } catch (err) {
      toast.error(t('composePreview.copyFailed', 'Could not copy preview'), {
        description: String(err)
      })
    }
  }
  return (
    <Tool label={t('composePreview.copyImage', 'Copy PNG')} onClick={() => void copy()}>
      <Copy />
    </Tool>
  )
}

function SavePng({ card }: { card: ComposePreviewCard }) {
  const t = useTranslate()
  const save = async (): Promise<void> => {
    if (!card.image) {
      return
    }
    try {
      const result = await window.api.fs.saveDownloadedFile({
        suggestedName: `${card.name.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 100)}.png`,
        encoding: 'base64',
        content: card.image.slice('data:image/png;base64,'.length)
      })
      if (!result.canceled) {
        showDownloadedFileToast(result.destinationPath)
      }
    } catch (err) {
      toast.error(t('composePreview.saveFailed', 'Could not save preview'), {
        description: String(err)
      })
    }
  }
  return (
    <Tool label={t('composePreview.saveImage', 'Save PNG')} onClick={() => void save()}>
      <Download />
    </Tool>
  )
}

export function ComposePreviewGallery({
  cards,
  declarations,
  onSource
}: {
  cards: ComposePreviewCard[]
  declarations: ComposePreviewTarget['declarations']
  onSource: (line: number) => void
}) {
  const t = useTranslate()
  const [grid, setGrid] = useState(true)
  const [scale, setScale] = useState<number | null>(null)
  const [focus, setFocus] = useState<ComposePreviewCard | null>(null)
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const groups = [...new Set(cards.flatMap((card) => (card.group ? [card.group] : [])))]
  const group = selectedGroup && groups.includes(selectedGroup) ? selectedGroup : null
  const displayed = group ? cards.filter((card) => card.group === group) : cards
  const focused = focus && cards.includes(focus) ? focus : null
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-1">
        <div className="flex items-center">
          {groups.length > 0 && (
            <Select
              value={group ? String(groups.indexOf(group) + 1) : '0'}
              onValueChange={(value) => setSelectedGroup(groups[Number(value) - 1] ?? null)}
            >
              <SelectTrigger size="xs" aria-label={t('composePreview.group', 'Preview group')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">{t('composePreview.allGroups', 'All groups')}</SelectItem>
                {groups.map((name, i) => (
                  <SelectItem value={String(i + 1)} key={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Tool
            label={t('composePreview.grid', 'Grid view')}
            aria-pressed={grid}
            onClick={() => setGrid(true)}
          >
            <Grid2X2 />
          </Tool>
          <Tool
            label={t('composePreview.list', 'List view')}
            aria-pressed={!grid}
            onClick={() => setGrid(false)}
          >
            <List />
          </Tool>
        </div>
        <div className="flex items-center gap-1">
          <Tool
            label={t('composePreview.zoomOut', 'Zoom out')}
            disabled={scale === 0.25}
            onClick={() => setScale(Math.max(0.25, (scale ?? 1) - 0.25))}
          >
            <Minus />
          </Tool>
          <span className="min-w-9 text-center text-xs tabular-nums text-muted-foreground">
            {scale === null ? t('composePreview.fitted', 'Fit') : `${Math.round(scale * 100)}%`}
          </span>
          <Tool
            label={t('composePreview.zoomIn', 'Zoom in')}
            disabled={scale === 3}
            onClick={() => setScale(Math.min(3, (scale ?? 1) + 0.25))}
          >
            <Plus />
          </Tool>
          <Tool label={t('composePreview.fit', 'Fit previews')} onClick={() => setScale(null)}>
            <Maximize />
          </Tool>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto scrollbar-editor p-3">
        <div
          className={cn(
            'grid items-start gap-3',
            grid && 'grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]'
          )}
        >
          {displayed.map((card, index) => {
            const declaration = declarations.find((item) => item.selector === card.selector)
            return (
              <article
                key={JSON.stringify([card.selector, card.name, index])}
                className="min-w-0 overflow-hidden rounded-lg border border-border bg-card text-card-foreground"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-xs font-medium">{card.name}</h3>
                    <div className="text-2xs text-muted-foreground">
                      {[
                        card.group,
                        card.width && card.height ? `${card.width} × ${card.height}` : null
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center">
                    {declaration && (
                      <Tool
                        label={t('composePreview.source', 'Go to declaration')}
                        onClick={() => onSource(declaration.line)}
                      >
                        <Code2 />
                      </Tool>
                    )}
                    {card.image && (
                      <>
                        <CopyPng image={card.image} />
                        <SavePng card={card} />
                      </>
                    )}
                  </div>
                </div>
                {card.image && (
                  <div className="overflow-auto scrollbar-editor border-t border-border bg-muted/40 p-2">
                    <button
                      type="button"
                      className="mx-auto block cursor-zoom-in rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                      style={{
                        width:
                          scale === null
                            ? undefined
                            : card.width
                              ? `calc(min(100%, ${card.width}px) * ${scale})`
                              : `${scale * 100}%`,
                        maxWidth: scale === null ? '100%' : undefined
                      }}
                      aria-label={t('composePreview.focus', 'Focus {{name}}', { name: card.name })}
                      onClick={() => setFocus(card)}
                    >
                      <img
                        src={card.image}
                        alt={card.name}
                        width={card.width}
                        height={card.height}
                        loading="lazy"
                        className={cn(
                          'block h-auto',
                          scale === null ? 'max-w-full' : 'w-full max-w-none'
                        )}
                      />
                    </button>
                  </div>
                )}
                {card.configuration && Object.keys(card.configuration).length > 0 && (
                  <details className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">
                      {t('composePreview.configuration', 'Configuration')}
                    </summary>
                    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2">
                      {Object.entries(card.configuration).map(([key, value]) => (
                        <div key={key} className="contents">
                          <dt>{key}</dt>
                          <dd className="break-all font-mono">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                )}
                {card.error && (
                  <p className="whitespace-pre-wrap break-words px-3 pb-2 text-xs text-destructive">
                    {card.error}
                  </p>
                )}
              </article>
            )
          })}
        </div>
      </div>
      {focused && (
        <PanZoomImageDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setFocus(null)
            }
          }}
          src={focused.image}
          title={focused.name}
          showTitle
          toolbarActions={<SavePng card={focused} />}
        />
      )}
    </>
  )
}
