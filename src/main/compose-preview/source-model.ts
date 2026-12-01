import { opendir, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { resolveGradleSource, visibleProjectSources } from './gradle-source-target'
import {
  addKotlinTypes,
  containsPreviewCandidate,
  kotlinFacade,
  needsAnnotationIndex,
  parseKotlinFile,
  previewDeclarations
} from './kotlin-declarations'
import type { KotlinFile, KotlinTypeIndex } from './kotlin-declarations'
import { containsProjectPath, isMissing, readProjectFile, sourceByteLimit } from './project-files'

export type ComposeSourceTarget = {
  projectRoot: string
  moduleId: string
  variant: string
  variants: string[]
  requiresVariantSelection: boolean
  declarations: { name: string; selector: string; line: number; annotationKey: string }[]
}

type CachedTypes = { stamp: string; file: KotlinFile }

const cachedTypes = new Map<string, CachedTypes>()

async function sourceFileTypes(root: string, path: string, stamp: string) {
  const cached = cachedTypes.get(path)
  if (cached?.stamp === stamp) {
    return cached.file
  }
  const source = await readProjectFile(root, path)
  if (source === null) {
    return null
  }
  const file = parseKotlinFile(source)
  // Keeping only declaration names/annotations avoids retaining bodies or source text between requests.
  file.functions = []
  if (cachedTypes.size >= 256) {
    const first = cachedTypes.keys().next().value
    if (first) {
      cachedTypes.delete(first)
    }
  }
  cachedTypes.set(path, { stamp, file })
  return file
}

async function indexSourceDirectories(
  root: string,
  roots: string[],
  activePath: string,
  owner: { moduleRoot: string; packageName: string; facade: string | undefined },
  index: KotlinTypeIndex,
  signal?: AbortSignal
) {
  const directories = [...roots]
  let entries = 0
  let sourceBytes = 0
  for (let next = 0; next < directories.length; next++) {
    signal?.throwIfAborted()
    const path = directories[next]
    let directory
    try {
      const canonical = await realpath(path)
      if (canonical !== path || !containsProjectPath(root, canonical)) {
        continue
      }
      directory = await opendir(path)
    } catch (error) {
      if (isMissing(error)) {
        continue
      }
      throw error
    }
    for await (const entry of directory) {
      signal?.throwIfAborted()
      if (++entries > 5000) {
        throw new Error('The Compose source index reached its 5,000-entry limit.')
      }
      const child = join(path, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !['build', 'generated', 'vendor'].includes(entry.name)) {
          directories.push(child)
        }
      } else if (entry.isFile() && child.endsWith('.kt') && child !== activePath) {
        const info = await stat(child, { bigint: true })
        sourceBytes += Number(info.size)
        if (sourceBytes > 24 * 1024 * 1024) {
          throw new Error('The Compose source index reached its 24 MiB limit.')
        }
        const file = await sourceFileTypes(
          root,
          child,
          [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
        )
        if (file) {
          if (
            file.generatesFacade &&
            file.packageName === owner.packageName &&
            containsProjectPath(join(owner.moduleRoot, 'src'), child) &&
            kotlinFacade(file, basename(child, '.kt')) === owner.facade
          ) {
            throw new Error('Two active Kotlin source files declare the same JVM file facade.')
          }
          addKotlinTypes(index, file)
        }
      }
    }
  }
}

export async function resolveComposeSource(
  workspaceRoot: string,
  sourcePath: string,
  buffer?: string,
  selectedVariant?: string,
  signal?: AbortSignal
): Promise<ComposeSourceTarget | null> {
  if (!isAbsolute(workspaceRoot) || !isAbsolute(sourcePath) || !sourcePath.endsWith('.kt')) {
    return null
  }
  signal?.throwIfAborted()
  const workspace = await realpath(workspaceRoot)
  const path = await realpath(sourcePath)
  if (!containsProjectPath(workspace, path)) {
    throw new Error('Compose source must be inside the active workspace.')
  }
  if (basename(path) !== basename(sourcePath) || !path.endsWith('.kt')) {
    return null
  }
  if (buffer !== undefined && Buffer.byteLength(buffer) > sourceByteLimit) {
    throw new Error('Compose previews support Kotlin source files up to 512 KiB.')
  }
  const source = buffer ?? (await readProjectFile(workspace, path))
  if (!source?.includes('@')) {
    return null
  }
  signal?.throwIfAborted()
  const file = parseKotlinFile(source)
  if (!containsPreviewCandidate(file)) {
    return null
  }
  const target = await resolveGradleSource(workspace, path, selectedVariant)
  if (!target) {
    return null
  }
  const types: KotlinTypeIndex = new Map()
  addKotlinTypes(types, file)
  if (needsAnnotationIndex(file) || file.fileAnnotations.length > 0) {
    const { roots, libraries } = await visibleProjectSources(target)
    await indexSourceDirectories(
      target.projectRoot,
      roots,
      path,
      {
        moduleRoot: target.moduleRoot,
        packageName: file.packageName,
        facade: kotlinFacade(file, basename(path, '.kt'))
      },
      types,
      signal
    )
    if (libraries.length > 8) {
      throw new Error('The Compose source index supports eight local binary annotation libraries.')
    }
    if (libraries.length) {
      const { readBinaryAnnotations } = await import('./binary-annotations')
      for (const library of libraries) {
        for (const type of await readBinaryAnnotations(target.projectRoot, library, signal)) {
          types.set(
            type.name,
            types.has(type.name) ? null : { parents: type.parents, key: type.key }
          )
        }
      }
    }
  }
  const declarations = previewDeclarations(file, basename(path, '.kt'), types)
  if (!declarations.length) {
    return null
  }
  return {
    projectRoot: target.projectRoot,
    moduleId: target.moduleId,
    variant: target.variant,
    variants: target.variants,
    requiresVariantSelection: target.requiresVariantSelection,
    declarations
  }
}
