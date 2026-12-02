export type ComposePreviewSource = {
  worktreeId: string
  sourcePath: string
  variant?: string
}

export type ComposePreviewTarget = {
  projectRoot: string
  moduleId: string
  variant: string
  variants?: string[]
  requiresVariantSelection?: boolean
  trusted: boolean
  declarations: { selector: string; name: string; line: number; annotationKey?: string }[]
}

export type ComposePreviewCard = {
  selector: string
  name: string
  annotationKey?: string
  configuration?: Record<string, string | number>
  group?: string
  image?: string
  width?: number
  height?: number
  error?: string
}

export type ComposePreviewResult = { cards: ComposePreviewCard[]; revision: string }

export type ComposePreviewFile = {
  relativePath: string
  declarations: Pick<ComposePreviewTarget['declarations'][number], 'selector' | 'name' | 'line'>[]
}

export type ComposePreviewInventory = { files: ComposePreviewFile[]; skippedFiles: number }

export type ComposePreviewApi = {
  list(args: { worktreeId: string; requestId: string }): Promise<ComposePreviewInventory>
  inspect(source: ComposePreviewSource & { buffer?: string }): Promise<ComposePreviewTarget | null>
  trust(source: ComposePreviewSource): Promise<boolean>
  render(source: ComposePreviewSource & { requestId: string }): Promise<ComposePreviewResult>
  cancel(args: { requestId: string }): Promise<void>
  checkSetup(): Promise<string>
  chooseExecutable(): Promise<void>
  resetExecutable(): Promise<void>
}

export function isComposePreviewSourcePath(path: string): boolean {
  return (
    /(?:^|\/)src\/[^/]+\/(?:java|kotlin)\/.*\.kt$/.test(path) &&
    !/(?:^|\/)(?:build|generated|node_modules)\//.test(path)
  )
}
