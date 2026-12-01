import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { RefreshCw } from 'lucide-react'
import type { ComposePreviewTarget } from '../../../../../shared/compose-preview'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectValue,
  SelectItem
} from '@/components/ui/select'

function VariantInput({
  variant,
  onVariant
}: {
  variant: string
  onVariant: (value: string) => void
}) {
  const t = useTranslate()
  const [draft, setDraft] = useState(variant)
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (draft !== variant) {
          onVariant(draft)
        }
      }}
    >
      <Input
        variant="code"
        density="compact"
        className="w-28"
        required
        maxLength={80}
        pattern="[A-Za-z][A-Za-z0-9_]{0,79}"
        aria-label={t('composePreview.variant', 'Build variant')}
        placeholder={t('composePreview.variant', 'Build variant')}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button variant="outline" type="submit" size="xs" disabled={!draft || draft === variant}>
        {t('composePreview.applyVariant', 'Apply')}
      </Button>
    </form>
  )
}

export function ComposePreviewToolbar({
  target,
  pending,
  onRefresh,
  onVariant
}: {
  target: ComposePreviewTarget
  pending: boolean
  onRefresh: () => void
  onVariant: (value: string) => void
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <h2 className="mr-auto text-sm font-medium">
        {t('composePreview.title', 'Compose preview')}
      </h2>
      <span className="font-mono text-xs text-muted-foreground">{target.moduleId}</span>
      {target.variants?.length && (target.variants.length > 1 || !target.variant) ? (
        <Select value={target.variant || undefined} onValueChange={onVariant}>
          <SelectTrigger size="xs" aria-label={t('composePreview.variant', 'Build variant')}>
            <SelectValue placeholder={t('composePreview.chooseVariant', 'Choose variant')} />
          </SelectTrigger>
          <SelectContent>
            {target.variants.map((v) => (
              <SelectItem key={v} value={v}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : !target.variants?.length && (target.requiresVariantSelection || target.variant) ? (
        <VariantInput key={target.variant} variant={target.variant} onVariant={onVariant} />
      ) : (
        <span className="text-xs text-muted-foreground">{target.variant}</span>
      )}
      {target.trusted && target.variant && (
        <Button variant="outline" size="xs" disabled={pending} onClick={onRefresh}>
          <RefreshCw />
          {t('composePreview.refresh', 'Refresh')}
        </Button>
      )}
    </div>
  )
}
