import { createHash } from 'node:crypto'
import { parser } from '@codincod/codemirror-lang-kotlin'

type SyntaxNode = ReturnType<typeof parser.parse>['topNode']
type Annotation = { name: string; literal?: string }
type FunctionDeclaration = {
  name: string
  line: number
  annotations: Annotation[]
  signature: string
}

export type KotlinFile = {
  packageName: string
  imports: Map<string, string>
  wildcards: string[]
  fileAnnotations: Annotation[]
  types: Map<string, string[]>
  typeKeys: Map<string, string>
  generatesFacade: boolean
  functions: FunctionDeclaration[]
}

function nodeText(source: string, node: SyntaxNode | null): string {
  return node ? source.slice(node.from, node.to) : ''
}

function annotationList(source: string, nodes: SyntaxNode[]): Annotation[] {
  return nodes.flatMap((node) => {
    if (node.name !== 'FileAnnotation' && node.getChild(':')) {
      return []
    }
    return node.getChildren('AnnotationName').map((nameNode) => {
      const name = nodeText(source, nameNode).replace(/\s/g, '')
      const args = nameNode.nextSibling
      const literal =
        args?.name === 'ArgumentList'
          ? /^\(\s*"([A-Za-z_][\w]*)"\s*\)$/.exec(nodeText(source, args))?.[1]
          : undefined
      return { name, literal }
    })
  })
}

export function parseKotlinFile(source: string): KotlinFile {
  const result: KotlinFile = {
    packageName: '',
    imports: new Map(),
    wildcards: [],
    fileAnnotations: [],
    types: new Map(),
    typeKeys: new Map(),
    generatesFacade: false,
    functions: []
  }
  const root = parser.parse(source).topNode
  let line = 1
  let scanned = 0
  for (let node = root.firstChild; node; node = node.nextSibling) {
    const nameParts: string[] = []
    for (let part = node.firstChild; part; part = part.nextSibling) {
      if (part.name === 'PackageName' || part.name === 'TypeName') {
        nameParts.push(nodeText(source, part))
      }
    }
    if (['FunctionDeclaration', 'PropertyDeclaration', 'TypeAlias'].includes(node.name)) {
      result.generatesFacade = true
    }
    switch (node.name) {
      case 'PackageHeader':
        result.packageName = nameParts.join('.')
        break
      case 'ImportHeader': {
        const qualified = nameParts.join('.')
        const alias = node.getChild('ImportAlias')?.getChild('Definition')
        if (node.getChild('Star')) {
          result.wildcards.push(qualified)
        } else {
          const key = alias ? nodeText(source, alias) : nameParts.at(-1)
          if (key) {
            result.imports.set(key, result.imports.has(key) ? '' : qualified)
          }
        }
        break
      }
      case 'FileAnnotation':
        result.fileAnnotations.push(...annotationList(source, [node]))
        break
      case 'ClassDeclaration':
      case 'TypeAlias':
      case 'ObjectDeclaration':
      case 'FunctionDeclaration': {
        const definition = node.getChild('Definition')
        if (!definition) {
          break
        }
        const name = nodeText(source, definition)
        const modifiers = node.getChild('Modifiers')
        const annotations = annotationList(source, modifiers?.getChildren('Annotation') ?? [])
        if (node.name === 'FunctionDeclaration') {
          for (; scanned < definition.from; scanned++) {
            if (source.charCodeAt(scanned) === 10) {
              line++
            }
          }
          const body = node.getChild('FunctionBody') ?? node.getChild('Block')
          const signature = createHash('sha256')
            .update(source.slice(node.from, body?.from ?? node.to))
            .digest('hex')
          result.functions.push({ name, line, annotations, signature })
        } else {
          const isAnnotation = modifiers
            ?.getChildren('Modifier')
            .some((item) => item.getChild('annotation'))
          if (isAnnotation) {
            result.typeKeys.set(
              name,
              createHash('sha256')
                .update(source.slice(node.from, node.getChild('ClassBody')?.from ?? node.to))
                .digest('hex')
            )
          }
          result.types.set(name, isAnnotation ? annotations.map((a) => a.name) : [])
        }
      }
    }
  }
  return result
}

const previewPackage = 'androidx.compose.ui.tooling.preview'
const composable = 'androidx.compose.runtime.Composable'
const previewAnnotations = new Set(
  [
    'Preview',
    'PreviewLightDark',
    'PreviewScreenSizes',
    'PreviewFontScale',
    'PreviewDynamicColors'
  ].map((name) => `${previewPackage}.${name}`)
)

export type KotlinTypeIndex = Map<
  string,
  { file?: KotlinFile; parents: string[]; key: string } | null
>
function importKey(file: KotlinFile): string {
  return JSON.stringify([file.packageName, [...file.imports], file.wildcards])
}

function knownIdentity(file: KotlinFile, name: string, index: KotlinTypeIndex): string | undefined {
  if (name.includes('.')) {
    return name
  }
  if (file.types.has(name)) {
    return [file.packageName, name].filter(Boolean).join('.')
  }
  if (file.imports.has(name)) {
    return file.imports.get(name)
  }
  const local = [file.packageName, name].filter(Boolean).join('.')
  if (index.has(local)) {
    return local
  }
  // A second star import can introduce names from binary dependencies outside our source index.
  if (file.wildcards.length === 1) {
    return `${file.wildcards[0]}.${name}`
  }
  return undefined
}

const emptyIndex: KotlinTypeIndex = new Map()

export function containsPreviewCandidate(file: KotlinFile): boolean {
  return file.functions.some(
    ({ annotations }) =>
      annotations.length > 1 &&
      annotations.some(({ name }) => knownIdentity(file, name, emptyIndex) === composable)
  )
}

export function needsAnnotationIndex(file: KotlinFile): boolean {
  return file.functions.some(
    ({ annotations }) =>
      annotations.length > 1 &&
      annotations.some(({ name }) => {
        const id = knownIdentity(file, name, emptyIndex)
        return (
          !id ||
          (id !== composable && !previewAnnotations.has(id)) ||
          (!name.includes('.') && !file.imports.has(name))
        )
      })
  )
}

export function addKotlinTypes(index: KotlinTypeIndex, file: KotlinFile): void {
  const imports = createHash('sha256').update(importKey(file)).digest('hex')
  for (const [name, parents] of file.types) {
    const id = [file.packageName, name].filter(Boolean).join('.')
    index.set(
      id,
      index.has(id)
        ? null
        : {
            file,
            parents,
            key: file.typeKeys.has(name) ? file.typeKeys.get(name) + imports : ''
          }
    )
  }
}

function isPreview(
  file: KotlinFile | undefined,
  name: string,
  index: KotlinTypeIndex,
  seen: Set<string>
): boolean {
  const id = file ? knownIdentity(file, name, index) : name
  if (!id || seen.has(id) || seen.size >= 128) {
    return false
  }
  if (previewAnnotations.has(id) || (!file && id === `${previewPackage}.Preview$Container`)) {
    return true
  }
  const type = index.get(id)
  if (!type) {
    return false
  }
  seen.add(id)
  return type.parents.some((parent) => isPreview(type.file, parent, index, seen))
}

function jvmAnnotation(file: KotlinFile, annotations: Annotation[], name: string) {
  return annotations.find((annotation) => {
    const identity = file.imports.get(annotation.name) ?? annotation.name
    return identity === `kotlin.jvm.${name}` || (identity === name && !file.types.has(name))
  })
}

export function kotlinFacade(file: KotlinFile, basename: string): string | undefined {
  const jvmName = jvmAnnotation(file, file.fileAnnotations, 'JvmName')
  return jvmName ? jvmName.literal : `${basename[0]?.toUpperCase() + basename.slice(1)}Kt`
}

export function previewDeclarations(file: KotlinFile, basename: string, index: KotlinTypeIndex) {
  const previews = file.functions.filter(
    ({ annotations }) =>
      annotations.some(({ name }) => knownIdentity(file, name, index) === composable) &&
      annotations.some(({ name }) => isPreview(file, name, index, new Set()))
  )
  if (!previews.length) {
    return []
  }
  if (jvmAnnotation(file, file.fileAnnotations, 'JvmMultifileClass')) {
    throw new Error('The Android CLI cannot distinguish source files in a Kotlin multifile facade.')
  }
  const facade = kotlinFacade(file, basename)
  if (!facade || !/^[A-Za-z_]\w*$/.test(facade)) {
    throw new Error(
      'Compose preview requires an unambiguous Kotlin file facade or literal @file:JvmName.'
    )
  }
  const jvmNames = new Map<FunctionDeclaration, string | undefined>()
  const counts = new Map<string | undefined, number>()
  for (const fn of file.functions) {
    const override = jvmAnnotation(file, fn.annotations, 'JvmName')
    const method = override ? override.literal : fn.name
    jvmNames.set(fn, method)
    counts.set(method, (counts.get(method) ?? 0) + 1)
  }
  const metadata = createHash('sha256').update(importKey(file))
  for (const [id, type] of Array.from(index.entries()).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  )) {
    if (type?.key) {
      metadata.update(JSON.stringify([id, type.key]))
    }
  }
  return previews.map((fn) => {
    const method = jvmNames.get(fn)
    if (!method || !/^[A-Za-z_]\w*$/.test(method) || counts.get(method) !== 1) {
      throw new Error(
        'Compose preview cannot identify this overloaded or nonstandard Kotlin method. Use a distinct literal @JvmName.'
      )
    }
    return {
      name: fn.name,
      selector: [file.packageName, facade, method].filter(Boolean).join('.'),
      annotationKey: metadata.copy().update(fn.signature).digest('hex'),
      line: fn.line
    }
  })
}
