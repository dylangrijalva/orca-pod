import { Suspense, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'

const ComposePreviewSidebar = lazyWithRetry(() => import('./ComposePreviewSidebar'))

export function WorkspaceSidebarTabs({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}) {
  const t = useTranslate()
  if (!enabled) {
    return children
  }
  return (
    <Tabs defaultValue="workspaces" className="min-h-0 flex-1">
      <TabsList
        size="sm"
        className="mx-2 mt-1 shrink-0"
        aria-label={t('composePreview.sidebarViews', 'Workspace sidebar views')}
      >
        <TabsTrigger value="workspaces">
          {t('dashboard.sidebar.workspaces', 'Workspaces')}
        </TabsTrigger>
        <TabsTrigger value="previews">{t('composePreview.sidebarTab', 'Previews')}</TabsTrigger>
      </TabsList>
      <TabsContent value="workspaces" className="flex min-h-0 flex-col">
        {children}
      </TabsContent>
      <TabsContent value="previews" className="min-h-0">
        <div className="worktree-sidebar-scrollbar h-full overflow-y-auto">
          <Suspense fallback={null}>
            <ComposePreviewSidebar />
          </Suspense>
        </div>
      </TabsContent>
    </Tabs>
  )
}
