import { randomUUID } from 'node:crypto'
import type { AgentPart, AgentItem, AgentVisual } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { visualHtml, type VisualFolder } from './local-visual-files.js'
import { visualDocument } from './local-visual-html.js'

const directive = /^::pitter-visual\{file="([\w-][\w.-]{0,119}\.html)"(?: title="([^"\r\n]{1,160})")?\}$/
const visualKey = (session: string, file: string) => 'local-chat.visual.' + JSON.stringify([session, file])
const missing = { ok: false, reason: 'missing' } as const

export function storedVisual(store: Store, session: string, file: string): AgentVisual {
  if (!/^[a-f0-9-]{36}\.html$/.test(file)) return missing
  return store.getSetting<AgentVisual>(visualKey(session, file), missing)
}

type Publish = (file: string, inline?: string) => string

type VisualPart = Extract<AgentPart, { kind: 'visual' }>
function add(match: RegExpExecArray | null, count: number, html?: string, publish?: Publish): VisualPart {
  const file = match?.[1] ?? 'inline.html'
  const title = match?.[2]
  const over = count > 8
  return {
    kind: 'visual',
    file: publish && !over ? publish(file, html) : file,
    ...(title ? { title } : {}),
    ...(over ? { over: true } : {}),
  }
}

function lineFor({ file, title }: VisualPart) {
  return '::pitter-visual{file="' + file + '"' + (title ? ' title="' + title + '"' : '') + '}'
}

function parse(text: string, publish?: Publish) {
  if (!text.includes('pitter-visual')) return
  const lines = text.split(/\r?\n/)
  const parts: AgentPart[] = []
  let fence = ''
  let count = 0
  let start = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = ''
      continue
    }
    const inline = publish && line === '```pitter-visual'
    const close = inline ? lines.indexOf('```', i + 1) : -1
    if (marker && close < 0) {
      fence = marker
      continue
    }
    const match = directive.exec(line)
    if (!match && close < 0) continue
    const before = lines.slice(start, i)
    if (before.length) parts.push({ kind: 'text', text: before.join('\n') + '\n' })
    const inlineHtml = close < 0 ? undefined : lines.slice(i + 1, close).join('\n')
    const part = add(match, ++count, inlineHtml, publish)
    parts.push(part)
    if (publish) lines[i] = lineFor(part)
    if (close >= 0) lines.splice(i + 1, close - i)
    start = i + 1
  }
  if (!count) return
  if (start < lines.length) parts.push({ kind: 'text', text: lines.slice(start).join('\n') })
  return { text: lines.join('\n'), parts }
}

export const visualParts = (text: string) => parse(text)?.parts

// Store immutable snapshots. Reusing a file name next turn cannot change an
// older answer. Requests from a screen never open a path on the machine.
export function publishVisuals(store: Store, session: string, root: VisualFolder, items: Iterable<AgentItem>) {
  let remaining = 6 * 1024 * 1024
  let count = 0
  const changes: AgentItem[] = []
  const pages = new Map<string, AgentVisual>()
  function publish(file: string, inline?: string) {
    const id = randomUUID() + '.html'
    if (++count > 8 || remaining <= 0) return id
    try {
      const page = visualDocument(root, inline ?? visualHtml(root, file), remaining)
      remaining -= Buffer.byteLength(page.html)
      if (remaining >= 0) pages.set(id, page)
    } catch {
      pages.set(id, { ok: false, reason: 'unreadable' })
    }
    return id
  }
  for (const item of items) {
    if (item.kind !== 'assistant' || !item.text) continue
    const reply = parse(item.text, publish)
    if (reply) changes.push({ ...item, ...reply, revision: item.revision + 1 })
  }
  if (pages.size)
    store.transaction(() => {
      for (const [id, page] of pages) store.setSetting(visualKey(session, id), page)
    })
  return changes
}
