import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  closeSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse as toml } from 'smol-toml'
import { sign } from './mcp-state.js'
import { invalid } from './settings-error.js'

const providers = [
  ['claude', '.claude.json'],
  ['codex', '.codex/config.toml'],
  ['cursor', '.cursor/mcp.json'],
  ['droid', '.factory/mcp.json'],
  ['antigravity', '.gemini/antigravity/mcp_config.json'],
  ['grok', '.grok/mcp.json'],
  ['copilot', '.copilot/mcp-config.json'],
] as const

export type Project = { id: string; name: string; path: string }
type Dict = Record<string, unknown>
function object(value: unknown): value is Dict {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
type File = { path: string; home: string; version: string; text: string }
function snapshot(home: string, path: string): File {
  if (!isAbsolute(home)) invalid()
  let parent = home
  for (const part of relative(home, path).split(sep).slice(0, -1)) {
    parent = join(parent, part)
    if (!lstatSync(parent).isDirectory()) invalid()
  }
  const info = lstatSync(path)
  if (!info.isFile() || info.nlink !== 1 || info.size > 2_097_152) invalid()
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const stat = fstatSync(fd)
    if (stat.ino !== info.ino || stat.dev !== info.dev || stat.size !== info.size) invalid()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd))
    const version = sign([path, stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs, text])
    return { path, home, text, version }
  } finally {
    closeSync(fd)
  }
}
export function current(file: File) {
  if (snapshot(file.home, file.path).version !== file.version) invalid()
}
export function replace(file: File, text: string) {
  current(file)
  const temp = join(dirname(file.path), '.pitter-' + randomUUID() + '.tmp')
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    current(file)
    renameSync(temp, file.path)
  } catch (error) {
    unlinkSync(temp)
    throw error
  }
}
function withoutToml(file: File, name: string) {
  const section = /^\s*\[/
  const match = /^\s*\[mcp_servers\.["']?([A-Za-z0-9_-]+)["']?(?:\.|\])/
  let skip = false
  const source = file.text
    .split(/(?<=\n)/)
    .filter((line) => {
      if (section.test(line)) skip = match.exec(line)?.[1] === name
      return !skip
    })
    .join('')
  const original = toml(file.text)
  if (!object(original.mcp_servers)) invalid()
  delete original.mcp_servers[name]
  const next = toml(source)
  if (!Object.keys(original.mcp_servers).length && !next.mcp_servers) delete original.mcp_servers
  if (!isDeepStrictEqual(original, next)) invalid()
  return source
}
function withoutJson(file: File, name: string, project?: Project) {
  const data = JSON.parse(file.text)
  // Refuse ambiguous files with duplicate keys or values that would lose precision when serialized.
  const compact = file.text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (part) => (part.startsWith('"') ? part : ''))
  if (JSON.stringify(data) !== compact) invalid()
  const parent = project ? data.projects[project.path] : data
  delete parent.mcpServers[name]
  return JSON.stringify(data, null, 2) + '\n'
}
export type Candidate = { file: File; agent: string; project?: Project; name: string; value: Dict }
function entries(file: File, agent: string, raw: unknown, project?: Project): Candidate[] {
  if (!object(raw)) return []
  return Object.entries(raw).flatMap(([name, value]) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || !object(value)) return []
    return [{ file, agent, project, name, value }]
  })
}
export function replacement(row: Candidate) {
  return row.agent === 'codex' ? withoutToml(row.file, row.name) : withoutJson(row.file, row.name, row.project)
}
export function scan(root: string, projects: Project[]) {
  const home = realpathSync(root)
  return providers.flatMap(([agent, relative]) => {
    try {
      const file = snapshot(home, join(home, relative))
      if (agent === 'codex') return entries(file, agent, toml(file.text).mcp_servers)
      const data = JSON.parse(file.text)
      const result = entries(file, agent, data.mcpServers)
      if (agent === 'claude')
        for (const project of projects) {
          const local = data.projects?.[project.path]
          if (local) result.push(...entries(file, agent, local.mcpServers, project))
        }
      return result
    } catch {
      return []
    }
  })
}
