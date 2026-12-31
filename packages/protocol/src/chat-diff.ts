import type { AgentItem } from './agent.js'

type PatchLine = {
  text: string
  tone: 'hunk' | 'add' | 'remove' | 'context' | 'meta'
  old?: number
  next?: number
}

export function cleanPatch(raw: string) {
  // Match terminal escapes before stripping other controls. Keep tabs and line feeds.
  // oxlint-disable-next-line no-control-regex
  const ansi = /\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g
  return raw.replace(ansi, '').replace(/(?![\t\n])\p{Cc}/gu, '')
}

function* patchLines(text: string): Generator<PatchLine> {
  let old = 0
  let next = 0
  let inHunk = false
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      old = Number(hunk[1])
      next = Number(hunk[2])
      inHunk = true
      yield { text: line, tone: 'hunk' }
    } else if (!line.startsWith('\\') && !/^[+ -]/.test(line)) {
      inHunk = false
      yield { text: line, tone: 'meta' }
    } else if (!inHunk && /^(---|\+\+\+)\s/.test(line)) {
      yield { text: line, tone: 'meta' }
    } else if (line.startsWith('+')) {
      yield { text: line, tone: 'add', ...(inHunk && { next: next++ }) }
    } else if (line.startsWith('-')) {
      yield { text: line, tone: 'remove', ...(inHunk && { old: old++ }) }
    } else {
      yield { text: line, tone: 'context', ...(inHunk && line.startsWith(' ') && { old: old++, next: next++ }) }
    }
  }
}

export function chatDiff(item: AgentItem) {
  const path = item.label ?? item.activity?.edits?.[0]?.path ?? ''
  const edit = item.activity?.edits?.find((e) => e.path === path)
  const text = cleanPatch(item.text ?? '')
  let added = 0
  let removed = 0
  if (!edit) {
    for (const line of patchLines(text)) {
      if (line.tone === 'add') added++
      if (line.tone === 'remove') removed++
    }
  }
  const deleted = edit?.deleted || /^(deleted file mode |\+\+\+ \/dev\/null\s*$|@@ -\d+(,\d+)? \+0,0 @@)/m.test(text)
  const created = /^(new file mode |--- \/dev\/null\s*$|@@ -0,0 \+\d+(,\d+)? @@)/m.test(text)
  return { path, text, added: edit?.added ?? added, removed: edit?.removed ?? removed, deleted, created }
}

export function patchPreview(text: string, full: boolean) {
  const lines: PatchLine[] = []
  const preview = full ? text : text.slice(0, 32000)
  for (const line of patchLines(preview)) {
    if (!full && lines.length === 200) return { lines, more: true }
    lines.push(line)
  }
  return { lines, more: preview.length < text.length }
}
