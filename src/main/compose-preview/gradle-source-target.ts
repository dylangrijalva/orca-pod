import { dirname, join, relative, resolve, sep } from 'node:path'
import { containsProjectPath } from './project-files'
import {
  androidModule,
  block,
  blockNames,
  buildName,
  includedModules,
  literal,
  script,
  tokens
} from './gradle-module-model'

export function sourceSetsFor(variant: string, flavors: string[], buildTypes: string[]): string[] {
  const type = buildTypes.find(
    (name) => variant === name || variant.endsWith(name[0].toUpperCase() + name.slice(1))
  )
  if (!type) {
    return ['main', variant]
  }
  const prefix = variant.slice(0, -type.length)
  return ['main', variant, type, ...flavors.filter((name) => name === prefix)]
}

export async function resolveGradleSource(workspace: string, path: string, selected?: string) {
  const parts = relative(workspace, path).split(sep)
  const src = parts.findIndex(
    (part, i) => part === 'src' && ['kotlin', 'java'].includes(parts[i + 2])
  )
  if (src === -1) {
    return null
  }
  const sourceSet = parts[src + 1]
  const moduleRoot = join(workspace, ...parts.slice(0, src))
  let projectRoot = moduleRoot
  let settings: string | null
  for (;;) {
    settings = await script(workspace, projectRoot, 'settings')
    if (settings) {
      break
    }
    if (projectRoot === workspace) {
      return null
    }
    projectRoot = dirname(projectRoot)
  }
  const modules = includedModules(tokens(settings), projectRoot)
  const matches = [...modules].filter(([, dir]) => dir === moduleRoot)
  if (!matches.length) {
    return null
  }
  if (matches.length > 1) {
    throw new Error('Multiple Gradle modules claim this source directory.')
  }
  const moduleId = matches[0][0]
  const build = tokens((await script(projectRoot, moduleRoot, 'build')) ?? '')
  if (!(await androidModule(projectRoot, build))) {
    return null
  }
  if (
    build.some((token) =>
      ['setSrcDirs', 'srcDirs', 'setRoot', 'exclude', 'srcDir'].includes(token)
    ) &&
    build.includes('sourceSets')
  ) {
    throw new Error('Compose preview cannot map custom Gradle source directories to this file.')
  }
  const flavors = blockNames(build, 'productFlavors')
  const buildTypes = [...new Set(['debug', 'release', ...blockNames(build, 'buildTypes')])]
  const flavorBlock = block(build, 'productFlavors')
  const dimensions = new Set(
    flavorBlock.flatMap((token, i) => {
      if (token !== 'dimension') {
        return []
      }
      const value = literal(flavorBlock[i + (flavorBlock[i + 1] === '=' ? 2 : 1)])
      return value ? [value] : ['<computed>']
    })
  )
  const dynamic =
    build.includes('productFlavors') &&
    (flavors.length === 0 ||
      dimensions.size > 1 ||
      dimensions.has('<computed>') ||
      flavorBlock.some(
        (token, i) =>
          ['forEach', 'for', 'configureEach', 'all'].includes(token) ||
          (token === 'create' && !literal(flavorBlock[i + 2]))
      ))
  const candidates = dynamic
    ? []
    : flavors.length
      ? flavors.flatMap((flavor) =>
          buildTypes.map((type) => flavor + type[0].toUpperCase() + type.slice(1))
        )
      : buildTypes
  const variants = candidates.filter((v) =>
    sourceSetsFor(v, flavors, buildTypes).includes(sourceSet)
  )
  if (selected && !buildName.test(selected)) {
    throw new Error('Enter a valid Android Gradle build variant.')
  }
  if (selected && !sourceSetsFor(selected, flavors, buildTypes).includes(sourceSet)) {
    return null
  }
  if (
    dynamic &&
    sourceSet !== 'main' &&
    !buildTypes.includes(sourceSet) &&
    !flavors.includes(sourceSet) &&
    selected !== sourceSet
  ) {
    return null
  }
  if (!dynamic && !variants.length && !selected) {
    return null
  }
  const debug = variants.filter((name) => name.toLowerCase().endsWith('debug'))
  const unknownSelection = !dynamic && selected && !variants.includes(selected)
  const variant = unknownSelection
    ? ''
    : selected || (debug.length === 1 ? debug[0] : variants.length === 1 ? variants[0] : '')
  return {
    projectRoot,
    moduleRoot,
    moduleId,
    sourceSet,
    variant,
    variants,
    requiresVariantSelection: !variant,
    modules,
    flavors,
    buildTypes,
    build
  }
}

export async function visibleProjectSources(
  target: NonNullable<Awaited<ReturnType<typeof resolveGradleSource>>>
) {
  const ids = new Set([target.moduleId])
  const libraries = new Set<string>()
  for (const id of ids) {
    const dir = target.modules.get(id)
    if (!dir) {
      continue
    }
    if (ids.size > 32) {
      throw new Error('The Compose source index supports up to 32 local dependency modules.')
    }
    const build =
      id === target.moduleId
        ? target.build
        : tokens((await script(target.projectRoot, dir, 'build')) ?? '')
    const configurations =
      id === target.moduleId ? ['implementation', 'api', 'compileOnly'] : ['api']
    for (let i = 0; i < build.length; i++) {
      if (!configurations.includes(build[i])) {
        continue
      }
      const j = i + (build[i + 1] === '(' ? 2 : 1)
      if (build[j] === 'files' && build[j + 1] === '(') {
        for (let k = j + 2; k < build.length; k += 2) {
          const filename = literal(build[k])
          if (!filename) {
            break
          }
          const path = resolve(dir, filename)
          if (containsProjectPath(target.projectRoot, path) && /\.(?:aar|jar)$/.test(path)) {
            libraries.add(path)
          }
          if (build[k + 1] !== ',') {
            break
          }
        }
      }
      if (build[j] !== 'project' || build[j + 1] !== '(') {
        continue
      }
      const dep = literal(build[j + 2])
      if (dep && target.modules.has(dep)) {
        ids.add(dep)
      }
    }
  }
  const roots = [...ids].flatMap((id) => {
    const dir = target.modules.get(id)!
    const sets = target.variant
      ? sourceSetsFor(target.variant, target.flavors, target.buildTypes)
      : ['main', target.sourceSet]
    return [...new Set(sets)].flatMap((set) =>
      ['java', 'kotlin'].map((language) => join(dir, 'src', set, language))
    )
  })
  return { roots, libraries: [...libraries] }
}
