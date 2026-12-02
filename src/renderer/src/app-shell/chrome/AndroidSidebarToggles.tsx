import { Smartphone, PanelsTopLeft, type LucideIcon } from 'lucide-react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { useBotForWorkspace, useBotGroupForWorkspace } from '@/components/bots/bot-workspace'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import {
  selectLocalEmulatorWorkspace,
  selectComposePreviewWorkspace
} from '@/lib/workspace/ownership/local-android-panel-workspace'

export function AndroidSidebarToggles({ worktreeId }: { worktreeId: string }) {
  const emulatorWorkspace = useAppStore(selectLocalEmulatorWorkspace)
  const previewWorkspace = useAppStore(selectComposePreviewWorkspace)
  const workspace = emulatorWorkspace ?? previewWorkspace
  const bot = useBotForWorkspace(workspace)
  const group = useBotGroupForWorkspace(workspace)
  const t = useTranslate()
  if (workspace !== worktreeId || bot || group) {
    return null
  }
  return (
    <>
      {emulatorWorkspace && (
        <PanelToggle
          tab="emulators"
          icon={Smartphone}
          label={t('emulator.sidebar.toggle', 'Toggle emulator panel')}
        />
      )}
      {previewWorkspace && (
        <PanelToggle
          tab="compose-previews"
          icon={PanelsTopLeft}
          label={t('composePreview.sidebarToggle', 'Toggle Compose previews panel')}
        />
      )}
    </>
  )
}

function PanelToggle({
  tab,
  icon: Icon,
  label
}: {
  tab: 'emulators' | 'compose-previews'
  icon: LucideIcon
  label: string
}) {
  const open = useAppStore((s) => s.rightSidebarOpen && s.rightSidebarEffectiveTab === tab)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="titlebar-icon-button shrink-0 self-center"
          aria-label={label}
          aria-pressed={open}
          {...keepPaneFocusPressProps}
          onClick={() => {
            const state = useAppStore.getState()
            if (!open) {
              state.setRightSidebarTab(tab)
            }
            state.setRightSidebarOpen(!open)
          }}
        >
          <Icon className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
