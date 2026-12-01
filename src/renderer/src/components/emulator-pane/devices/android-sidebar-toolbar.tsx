import { ArrowLeft, Ellipsis, House, PanelsTopLeft, RotateCw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EmulatorDevicePicker } from './emulator-device-picker'
import type { SimulatorDeviceRow } from '../session/emulator-pane-types'

type Props = {
  devices: SimulatorDeviceRow[]
  selectedUdid: string | null
  loading: boolean
  isLive: boolean
  status: string
  canStop: boolean
  canRestart: boolean
  onSelect: (udid: string) => void
  onRefresh: () => void
  onConnect: () => void
  onShutdown: () => void
  onRestart: () => void
  onCapture: () => void
  onButton: (button: string) => void
  onRotate: () => void
}

export function AndroidSidebarToolbar({
  devices,
  selectedUdid,
  loading,
  isLive,
  status,
  canStop,
  canRestart,
  onSelect,
  onRefresh,
  onConnect,
  onShutdown,
  onRestart,
  onCapture,
  onButton,
  onRotate
}: Props) {
  const t = useTranslate()
  const running = devices.filter(
    (device) => device.state === 'Booted' && device.isAvailable !== false
  ).length
  const selected = devices.find((device) => device.udid === selectedUdid)
  const controls = [
    { icon: ArrowLeft, label: t('emulator.controls.back', 'Back'), run: () => onButton('back') },
    { icon: House, label: t('emulator.controls.home', 'Home'), run: () => onButton('home') },
    {
      icon: PanelsTopLeft,
      label: t('emulator.controls.recents', 'Recents'),
      run: () => onButton('recents')
    },
    { icon: RotateCw, label: t('emulator.controls.rotate', 'Rotate'), run: onRotate }
  ]
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <h2 className="min-w-0 truncate text-xs font-semibold text-foreground">
          {t('emulator.sidebar.title', 'Emulators')}
        </h2>
        <span>{t('emulator.sidebar.runningCount', '{{count}} running', { count: running })}</span>
        <span role="status">{status}</span>
        {isLive && (
          <div className="ml-auto flex gap-0.5">
            {controls.map(({ icon: Icon, label, run }) => (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={label}
                    disabled={loading}
                    onClick={run}
                  >
                    <Icon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={4}>
                  {label}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}
        {!isLive && selected && selected.isAvailable !== false && !loading && (
          <Button size="xs" variant="secondary" className="ml-auto" onClick={onConnect}>
            {selected.state === 'Shutdown'
              ? t('emulator.sidebar.launch', 'Launch')
              : t('emulator.sidebar.reconnect', 'Reconnect')}
          </Button>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <EmulatorDevicePicker
          androidSidebar
          devices={devices}
          selectedUdid={selectedUdid}
          disabled={loading}
          onSelectDevice={onSelect}
          onOpen={onRefresh}
        />
        <div className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('emulator.sidebar.actions', 'Device actions')}
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={loading} onSelect={onRefresh}>
              {t('emulator.sidebar.refresh', 'Refresh devices')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!isLive || loading} onSelect={onCapture}>
              {t('emulator.sidebar.capture', 'Save screenshot')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!isLive || loading} onSelect={() => onButton('power')}>
              {t('emulator.sidebar.power', 'Power button')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!isLive || loading} onSelect={() => onButton('volume_up')}>
              {t('emulator.sidebar.volumeUp', 'Volume up')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!isLive || loading}
              onSelect={() => onButton('volume_down')}
            >
              {t('emulator.sidebar.volumeDown', 'Volume down')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={loading || !canRestart} onSelect={onRestart}>
              {t('emulator.sidebar.restart', 'Restart emulator')}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={loading || !canStop} onSelect={onShutdown}>
              {t('emulator.sidebar.stop', 'Shut down emulator')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
