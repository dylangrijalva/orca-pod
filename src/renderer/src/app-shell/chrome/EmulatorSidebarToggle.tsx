import { Smartphone } from 'lucide-react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { useBotForWorkspace, useBotGroupForWorkspace } from '@/components/bots/bot-workspace'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { selectLocalEmulatorWorkspace } from '@/lib/simulator/launch/local-emulator-workspace'

export function EmulatorSidebarToggle({
  worktreeId
}: {
  worktreeId: string
}): React.JSX.Element | null {
  const workspace = useAppStore(selectLocalEmulatorWorkspace)
  const bot = useBotForWorkspace(workspace)
  const group = useBotGroupForWorkspace(workspace)
  const open = useAppStore((s) => s.rightSidebarOpen && s.rightSidebarEffectiveTab === 'emulators')
  const t = useTranslate()
  if (workspace !== worktreeId || bot || group) {
    return null
  }
  const label = t('emulator.sidebar.toggle', 'Toggle emulator panel')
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
              state.setRightSidebarTab('emulators')
            }
            state.setRightSidebarOpen(!open)
          }}
        >
          <Smartphone className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
