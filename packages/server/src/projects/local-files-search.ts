import { readdir } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { createContext, Script } from 'node:vm'
import type { FoundFiles, FoundText, SearchTextRequest, TextMatch } from '@pitter/protocol'
import { allowedName, readBytes, target, textLimit } from './local-files-path.js'

const resultLimit = 500
const skip = new Set(['node_modules', '.pnpm', '.yarn', '.cache', '.venv', 'target', 'dist'])

async function* paths(root: string, signal?: AbortSignal) {
  const pending = ['']
  let nextYield = performance.now() + 10
  while (pending.length) {
    const parent = pending.pop()!
    const dir = parent ? target(root, parent).file : root
    const entries = await readdir(dir, { withFileTypes: true })
    for (const item of entries) {
      if (performance.now() >= nextYield) {
        await setImmediate()
        nextYield = performance.now() + 10
      }
      signal?.throwIfAborted()
      if (!allowedName(item.name) || item.isSymbolicLink()) continue
      const path = parent ? parent + '/' + item.name : item.name
      if (item.isDirectory() && !skip.has(item.name)) pending.push(path)
      if (item.isFile()) yield path
    }
  }
}

function sample(root: string, path: string, length: number) {
  try {
    return readBytes(root, { path, offset: 0, length })
  } catch {
    // Files can disappear, be unreadable or be replaced by a link during a scan.
    return undefined
  }
}

export async function findFiles(root: string, query: string, signal?: AbortSignal): Promise<FoundFiles> {
  const files: FoundFiles['files'] = []
  const needle = query.trim().toLowerCase()
  if (!needle) return { files, truncated: false }
  const names: { path: string; rank: number }[] = []
  for await (const path of paths(root, signal)) {
    const lower = path.toLowerCase()
    if (!lower.includes(needle)) continue
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    const rank = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3
    names.push({ path, rank })
  }
  names.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path))
  for (const { path } of names) {
    signal?.throwIfAborted()
    const got = sample(root, path, 8192)
    if (!got) continue
    if (files.length === resultLimit) return { files, truncated: true }
    files.push({ path, binary: got.bytes.includes(0) })
  }
  return { files, truncated: false }
}

type Search = Omit<SearchTextRequest, 'worktree'>

// The pattern is data. Run the fixed matching loop with a time limit for user regexes.
const matchLines = new Script(`
  for (let i = 0; i < lines.length && matches.length < limit; i++) {
    const hit = pattern.exec(lines[i])
    if (hit) matches.push([i, hit.index, hit[0].length])
  }
`)

function matchesFor(pattern: RegExp, text: string, limit: number): TextMatch[] {
  const lines = text.split(/\r?\n/)
  const matches: [number, number, number][] = []
  matchLines.runInContext(createContext({ lines, pattern, limit, matches }), { timeout: 100 })
  return matches.map(([i, at, width]) => ({
    line: i + 1,
    before: lines[i]!.slice(Math.max(0, at - 80), at),
    match: lines[i]!.slice(at, at + Math.min(width, 256)),
    after: lines[i]!.slice(at + width, at + width + 80),
  }))
}

export async function searchFiles(root: string, a: Search, signal?: AbortSignal): Promise<FoundText> {
  const result: FoundText = { files: [], total: 0, truncated: false }
  const query = a.regex ? a.query : a.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = '[\\p{L}\\p{N}_]'
  const source = a.wholeWord ? `(?<!${word})(?:${query})(?!${word})` : query
  let pattern
  try {
    pattern = new RegExp(source, a.caseSensitive ? 'u' : 'iu')
  } catch {
    return { ...result, badPattern: true }
  }
  for await (const path of paths(root, signal)) {
    const got = sample(root, path, textLimit)
    if (!got || got.size > textLimit || got.bytes.includes(0)) continue
    const text = got.bytes.toString()
    if (!a.regex && !pattern.test(text)) continue
    const remaining = resultLimit - result.total
    let matches
    try {
      matches = matchesFor(pattern, text, remaining + 1)
    } catch {
      return { files: [], total: 0, truncated: false, badPattern: true }
    }
    if (matches.length > remaining) {
      result.truncated = true
      matches.pop()
    }
    if (matches.length) result.files.push({ path, matches })
    result.total += matches.length
    if (result.truncated) break
  }
  return result
}
