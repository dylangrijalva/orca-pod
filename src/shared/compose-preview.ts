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

export type ComposePreviewApi = {
  inspect(source: ComposePreviewSource & { buffer?: string }): Promise<ComposePreviewTarget | null>
  trust(source: ComposePreviewSource): Promise<boolean>
  render(source: ComposePreviewSource & { requestId: string }): Promise<ComposePreviewResult>
  cancel(args: { requestId: string }): Promise<void>
  checkSetup(): Promise<string>
  chooseExecutable(): Promise<void>
  resetExecutable(): Promise<void>
}
