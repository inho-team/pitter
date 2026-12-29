import {
  columns,
  leadingSpace,
  mapOffset,
  markdownRows,
  type MarkdownRow,
  type MarkdownTextChange,
} from './markdown-lines.js'
import { changeLevel, continueList } from './markdown-list-items.js'
export type { MarkdownTextChange } from './markdown-lines.js'
export type MarkdownTextEdit = { changes: MarkdownTextChange[]; selection: { start: number; end: number } }
export type MarkdownKey = 'Enter' | 'Tab' | 'ArrowDown' | 'ArrowRight'

function edit(changes: MarkdownTextChange[] | null, start: number, end = start): MarkdownTextEdit | null {
  if (!changes?.length) return null
  changes.sort((a, b) => a.from - b.from)
  return { changes, selection: { start: mapOffset(changes, start), end: mapOffset(changes, end) } }
}

// A tab crossing the list boundary belongs to the protected prefix in full.
function containerLength(space: string, container: number) {
  let column = 0
  let length = 0
  while (length < space.length && column < container) {
    column += columns(space[length]!, column)
    length++
  }
  return length
}

function tabCode(rows: MarkdownRow[], first: MarkdownRow, start: number, end: number, shift: boolean) {
  if (!shift && start === end) return edit([{ from: start, to: start, text: '  ' }], start)
  const changes: MarkdownTextChange[] = []
  for (let j = first.index; j < rows.length; j++) {
    const row = rows[j]!
    if (j > first.index && row.line.start >= end) break
    if (row.closes || row.block !== first.block) return null
    if (!row.line.text) continue
    if (!shift) {
      changes.push({ from: row.line.start, to: row.line.start, text: '  ' })
      continue
    }
    const protect = containerLength(row.space, row.block!.container)
    const amount = /^(?:\t| {1,2})/.exec(row.space.slice(protect))?.[0].length
    if (amount) {
      const from = row.line.start + protect
      changes.push({ from, to: from + amount, text: '' })
    }
  }
  return edit(changes, start, end)
}

function breakCode(text: string, row: MarkdownRow, start: number, end: number, previous?: MarkdownRow) {
  const { block, line } = row
  if (!block) return null
  const { column, marker } = block.fence
  const indent = ' '.repeat(column)
  if (start === end && previous && !previous.line.text.trim() && !line.text.trim() && !text.slice(end).trim()) {
    return edit([{ from: previous.line.start - 1, to: text.length, text: '\n' + indent + marker + '\n' }], start)
  }
  const padding = line === block.open ? indent : leadingSpace(text.slice(line.start, start))
  return edit([{ from: start, to: end, text: '\n' + padding }], start)
}

export function markdownKeyEdit(
  text: string,
  start: number,
  end: number,
  key: MarkdownKey,
  shift: boolean,
): MarkdownTextEdit | null {
  const selected = end !== start
  const arrow = key === 'ArrowDown' || key === 'ArrowRight'
  if (arrow && (shift || selected || (key === 'ArrowRight' && start !== text.length))) return null
  const rows = [...markdownRows(text)]
  const row = rows.find((r) => r.line.end >= start)
  if (!row) return null
  if (arrow) {
    if (!row.closes || row.line.end !== text.length) return null
    return edit([{ from: text.length, to: text.length, text: '\n' }], text.length)
  }
  if (row.closes) return null
  if (row.block) {
    if (key === 'Enter') return breakCode(text, row, start, end, rows[row.index - 1])
    return row.line === row.block.open ? null : tabCode(rows, row, start, end, shift)
  }
  if (selected) return null
  if (key === 'Tab') return edit(changeLevel(rows, start, shift), start)
  return shift ? edit(continueList(rows, start), start) : null
}

export function applyMarkdownTextEdit(text: string, { changes }: MarkdownTextEdit): string {
  const parts: string[] = []
  let pos = 0
  for (const change of changes) {
    parts.push(text.slice(pos, change.from), change.text)
    pos = change.to
  }
  return parts.join('') + text.slice(pos)
}

export function markdownReturnEdit(before: string, after: string, caret: number): MarkdownTextEdit | null {
  if (after.length !== before.length + 1) return null
  for (const at of [caret, caret - 1]) {
    if (after[at] === '\n' && after.slice(0, at) + after.slice(at + 1) === before) {
      const plan = markdownKeyEdit(before, at, at, 'Enter', true)
      return plan && applyMarkdownTextEdit(before, plan) !== after ? plan : null
    }
  }
  return null
}
