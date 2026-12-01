import { join, resolve } from 'node:path'
import { parse } from 'smol-toml'
import { containsProjectPath, readProjectFile } from './project-files'

const projectId = /^:(?:[\w.-]+(?::[\w.-]+)*)?$/
export const buildName = /^[a-zA-Z][a-zA-Z0-9_]{0,79}$/

// Keep quoted literals as single tokens so comments, example strings and interpolated build logic never grant a target.
export function tokens(source: string): string[] {
  return Array.from(
    source.matchAll(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w-]+|[^\s]/g
    ),
    ([value]) => value
  ).filter((t) => !t.startsWith('//') && !t.startsWith('/*'))
}

export function literal(value?: string): string | undefined {
  return value && /^["'][\w.:/-]+["']$/.test(value) ? value.slice(1, -1) : undefined
}

export async function script(root: string, dir: string, name: string) {
  return (
    (await readProjectFile(root, join(dir, `${name}.gradle.kts`))) ??
    readProjectFile(root, join(dir, `${name}.gradle`))
  )
}

export function includedModules(settings: string[], root: string): Map<string, string> {
  const modules = new Map<string, string>([[':', root]])
  for (let i = 0; i < settings.length; i++) {
    if (settings[i] !== 'include') {
      continue
    }
    let j = i + (settings[i + 1] === '(' ? 2 : 1)
    for (;;) {
      const text = literal(settings[j])
      if (!text) {
        break
      }
      const id = text.startsWith(':') ? text : `:${text}`
      if (projectId.test(id) && id !== ':' && id.split(':').every((p) => p !== '..' && p !== '.')) {
        modules.set(id, join(root, ...id.split(':')))
      }
      if (settings[j + 1] !== ',') {
        break
      }
      j += 2
    }
  }
  for (let i = 0; i < settings.length; i++) {
    if (settings[i] !== 'projectDir') {
      continue
    }
    const id = literal(settings[i - 3])
    const path = literal(settings[i + 4])
    if (
      !id ||
      settings[i - 5] !== 'project' ||
      settings[i - 2] !== ')' ||
      settings[i - 1] !== '.' ||
      settings.slice(i + 1, i + 4).join('') !== '=file(' ||
      !path ||
      !modules.has(id)
    ) {
      throw new Error(
        'This Gradle project computes module paths dynamically. Compose preview needs a statically identifiable local module.'
      )
    }
    const dir = resolve(root, path)
    if (!containsProjectPath(root, dir)) {
      throw new Error('The Gradle module is outside this project.')
    }
    modules.set(id, dir)
  }
  return modules
}

export function block(tokens: string[], key: string): string[] {
  const index = tokens.findIndex((item, i) => item === key && tokens[i + 1] === '{')
  if (index === -1) {
    return []
  }
  let depth = 1
  let end = index + 2
  for (; end < tokens.length; end++) {
    if (tokens[end] === '{') {
      depth++
    }
    if (tokens[end] === '}' && --depth === 0) {
      break
    }
  }
  return tokens.slice(index + 2, end)
}

export function blockNames(script: string[], key: string) {
  const body = block(script, key)
  const names: string[] = []
  let depth = 0
  for (let i = 0; i < body.length; i++) {
    if (depth === 0) {
      const name =
        ['create', 'register', 'getByName', 'maybeCreate', 'named'].includes(body[i]) &&
        body[i + 1] === '('
          ? literal(body[i + 2])
          : body[i + 1] === '{'
            ? body[i]
            : undefined
      if (name && buildName.test(name) && !names.includes(name)) {
        names.push(name)
      }
    }
    if (body[i] === '{') {
      depth++
    }
    if (body[i] === '}') {
      depth--
    }
  }
  return names
}

export async function androidModule(root: string, script: string[]) {
  const plugins = block(script, 'plugins')
  const ids = new Set(['com.android.application', 'com.android.library'])
  if (
    script.some(
      (token, i) =>
        token === 'apply' &&
        script[i + 1] === 'plugin' &&
        script[i + 2] === ':' &&
        ids.has(literal(script[i + 3]) ?? '')
    )
  ) {
    return true
  }
  let catalog: unknown
  for (let i = 0; i < plugins.length; i++) {
    if (plugins[i] === 'id') {
      const j = i + (plugins[i + 1] === '(' ? 2 : 1)
      if (ids.has(literal(plugins[j]) ?? '') && !plugins.slice(j + 1, j + 6).includes('false')) {
        return true
      }
    }
    if (plugins[i] !== 'alias' || plugins.slice(i + 1, i + 6).join('') !== '(libs.plugins.') {
      continue
    }
    if (!catalog) {
      const source = await readProjectFile(root, join(root, 'gradle', 'libs.versions.toml'))
      if (!source) {
        continue
      }
      catalog = parse(source).plugins
    }
    const end = plugins.indexOf(')', i + 6)
    if (end === -1 || (plugins[end + 1] === 'apply' && plugins[end + 2] === 'false')) {
      continue
    }
    const name = plugins.slice(i + 6, end).join('')
    if (typeof catalog !== 'object' || !catalog) {
      continue
    }
    for (const [alias, plugin] of Object.entries(catalog)) {
      if (name !== alias.replace(/[-_]/g, '.')) {
        continue
      }
      if (plugin && typeof plugin === 'object' && 'id' in plugin && ids.has(String(plugin.id))) {
        return true
      }
    }
  }
  return false
}
