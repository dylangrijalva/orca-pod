import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPreviewArtifact, readPreviewPng } from './preview-png'
import {
  diagnostic,
  previewCommand,
  record,
  type AndroidPreviewTarget
} from './android-cli-process'
export { probeAndroidCli } from './android-cli-process'

const maxSelectors = 64
const maxImages = 128
const maxResultBytes = 24 * 1024 * 1024
const maxResultPixels = 32 * 1024 * 1024

export type AndroidPreviewImage = {
  selector: string
  name: string
  width?: number
  height?: number
  dataUrl?: string
  error?: string
  group?: string
  configuration?: Record<string, string | number>
}

function validSelector(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 512 &&
    /^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)+$/u.test(value)
  )
}

export type AndroidPreviewDeclaration = {
  selector: string
  name?: string
  group?: string
  params: Record<string, string>
}

function label(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 256 ? value : undefined
}

export async function discoverAndroidPreviews(
  target: AndroidPreviewTarget
): Promise<AndroidPreviewDeclaration[]> {
  const results = await previewCommand(target, 'list', [])
  if (results.length > 8192) {
    throw new Error('The Android preview inventory exceeds the supported limit.')
  }
  const inventory: AndroidPreviewDeclaration[] = []
  for (const row of results) {
    if (!record(row) || typeof row.methodFqn !== 'string') {
      throw new Error('Android CLI returned an unsupported preview declaration.')
    }
    if (validSelector(row.methodFqn)) {
      const params: Record<string, string> = {}
      if (record(row.previewParams)) {
        for (const key of ['uiMode', 'widthDp', 'heightDp', 'fontScale', 'device', 'locale']) {
          const value = label(row.previewParams[key])
          if (value !== undefined) {
            params[key] = value
          }
        }
      }
      inventory.push({
        selector: row.methodFqn,
        name: label(row.name),
        group: label(row.group),
        params
      })
    }
  }
  return inventory
}

async function configurationForImage(
  directory: string,
  path: unknown,
  selector: string,
  width: number,
  height: number
) {
  if (typeof path !== 'string') {
    return undefined
  }
  const bytes = await readPreviewArtifact(directory, path, 1024 * 1024)
  const tree: unknown = JSON.parse(bytes.toString('utf8'))
  if (
    !record(tree) ||
    tree.methodFQN !== selector ||
    tree.width !== width ||
    tree.height !== height
  ) {
    return undefined
  }
  const configuration: Record<string, number | string> = {}
  for (const key of ['fontScale', 'densityDpi', 'uiMode']) {
    const value = tree[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      configuration[key] = value
    }
  }
  const device = label(tree.deviceId)
  if (device) {
    configuration.deviceId = device
  }
  return configuration
}

function matchDeclaration(
  declarations: AndroidPreviewDeclaration[],
  configuration: AndroidPreviewImage['configuration'],
  width: number,
  height: number
) {
  if (declarations.length === 1) {
    return declarations[0]
  }
  if (!configuration) {
    return undefined
  }
  // Render order differs from list order for AndroidX PreviewLightDark.
  const matches = declarations.filter(({ params }) => {
    const density = Number(configuration.densityDpi) / 160
    return (
      Number(params.uiMode ?? 0) === configuration.uiMode &&
      Number(params.fontScale ?? 1) === configuration.fontScale &&
      (!params.widthDp || Math.abs(Number(params.widthDp) * density - width) <= 1) &&
      (!params.heightDp || Math.abs(Number(params.heightDp) * density - height) <= 1)
    )
  })
  return matches.length === 1 ? matches[0] : undefined
}

export async function renderAndroidPreviews(
  target: AndroidPreviewTarget,
  selectors: string[],
  inventory: AndroidPreviewDeclaration[] = []
): Promise<AndroidPreviewImage[]> {
  const requested = new Set(selectors)
  if (!requested.size || requested.size > maxSelectors || ![...requested].every(validSelector)) {
    throw new Error('Select between 1 and 64 compiled Compose preview functions.')
  }
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'orca-compose-'))
  try {
    const rows = await previewCommand(target, 'render', [
      ...[...requested].map((selector) => `--fqn=${selector}`),
      '--component-tree',
      `--output=${directory}`
    ])
    if (rows.length > maxImages) {
      throw new Error('This file exceeds the limit of 128 rendered preview variants.')
    }
    const cards: AndroidPreviewImage[] = []
    const seen = new Map<string, number>()
    const seenImages = new Set<string>()
    let byteBudget = maxResultBytes
    let pixels = 0
    for (const row of rows) {
      target.signal?.throwIfAborted()
      if (!record(row) || !validSelector(row.methodFqn) || !requested.has(row.methodFqn)) {
        throw new Error('Android CLI returned a preview outside the selected declarations.')
      }
      const selector = row.methodFqn
      const index = (seen.get(selector) ?? 0) + 1
      seen.set(selector, index)
      const name = `${selector.split('.').at(-1)} · ${index}`
      try {
        if (row.error) {
          throw new Error(
            record(row.error) && typeof row.error.message === 'string'
              ? diagnostic(row.error.message)
              : 'Android CLI reported a render error.'
          )
        }
        if (typeof row.imagePath !== 'string' || seenImages.has(row.imagePath)) {
          throw new Error('Android CLI returned a missing or duplicate image.')
        }
        seenImages.add(row.imagePath)
        const { dataUrl, width, height, byteLength } = await readPreviewPng(
          directory,
          row.imagePath,
          byteBudget
        )
        pixels += width * height
        byteBudget -= byteLength
        if (pixels > maxResultPixels) {
          throw new Error('The file exceeds the total preview pixel limit.')
        }
        // Oversized or unavailable trees should not hide an independently validated image.
        const configuration = await configurationForImage(
          directory,
          row.componentTreePath,
          selector,
          width,
          height
        ).catch(() => undefined)
        const declaration = matchDeclaration(
          inventory.filter((entry) => entry.selector === selector),
          configuration,
          width,
          height
        )
        cards.push({
          selector,
          name: declaration?.name ?? name,
          group: declaration?.group,
          configuration,
          width,
          height,
          dataUrl
        })
      } catch (error) {
        cards.push({
          selector,
          name,
          error: diagnostic(
            error instanceof Error ? error.message : 'Could not read preview image.'
          )
        })
      }
    }
    for (const selector of requested) {
      if (!seen.has(selector)) {
        cards.push({
          selector,
          name: selector.split('.').at(-1)!,
          error: 'Android CLI returned no images for this declaration.'
        })
      }
    }
    return cards
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
