// Ported from Orca's composer editing rules. The source and license are in apps/web/NOTICE.md.
import {
  columns,
  markdownRows,
  parseListItem,
  type MarkdownRow,
  type ListItem,
  type MarkdownTextChange,
} from './markdown-lines.js'

type Entry = MarkdownRow & { item: ListItem }
type Edits = MarkdownTextChange[]
const spaces = (width: number) => ' '.repeat(Math.max(0, width))
const code = (row: MarkdownRow) => row.block && row.line !== row.block.open

function previous(rows: MarkdownRow[], entry: Entry, parent: boolean) {
  for (let j = entry.index - 1; j >= 0; j--) {
    const row = rows[j]!
    if (code(row) || !row.line.text.trim() || row.width > entry.width) continue
    if (row.width === entry.width && parent) continue
    if (!row.item && row.width > 0) continue
    if (!row.item || (!parent && row.width !== entry.width)) return null
    return row as Entry
  }
  return null
}

function counter(item: ListItem, n: number) {
  return String(n).padStart(item.ordered!.digits, '0')
}

function continuation(item: ListItem) {
  const marker = item.ordered ? counter(item, item.ordered.number + 1) + item.ordered.delimiter : item.bullet
  return item.indent + marker + (item.task ? ' [ ] ' : ' ')
}

// Move only the prefix. The body can contain attachment ranges that must survive the edit.
function move(rows: MarkdownRow[], entry: Entry, changes: Edits, indent: string, digits?: string) {
  const { line, item, index } = entry
  const length = item.indent.length + (digits === undefined ? 0 : item.ordered!.digits)
  const prefix = indent + (digits ?? '')
  if (line.text.slice(0, length) !== prefix) changes.push({ from: line.start, to: line.start + length, text: prefix })
  const moved = parseListItem(prefix + line.text.slice(length))
  const delta = moved ? moved.contentColumn - item.contentColumn : columns(indent) - entry.width
  if (!delta) return moved
  for (let j = index + 1; j < rows.length; j++) {
    const child = rows[j]!
    if (!child.line.text.trim() && (!code(child) || !child.space)) continue
    if (child.width <= entry.width && !code(child)) break
    const from = child.line.start
    changes.push({ from, to: from + child.space.length, text: spaces(child.width + delta) })
  }
  return moved
}

function renumber(rows: MarkdownRow[], start: number, level: ListItem, n: number, changes: Edits, width = level.width) {
  if (!level.ordered) return
  for (let j = start; j < rows.length; j++) {
    const row = rows[j]!
    if (code(row) || !row.line.text.trim() || row.width > level.width) continue
    if (row.width !== level.width || row.item?.ordered?.delimiter !== level.ordered.delimiter) break
    move(rows, row as Entry, changes, spaces(width), counter(row.item, n++))
  }
}

export function listLineBreak(text: string, caret: number): Edits | null {
  return continueList([...markdownRows(text)], caret)
}

export function continueList(rows: MarkdownRow[], caret: number): Edits | null {
  const row = rows.find((r) => r.line.end >= caret)
  if (!row?.item || caret < row.line.start + row.item.contentStart) return null
  const empty = !row.line.text.slice(row.item.contentStart).trim()
  const level = empty ? previous(rows, row as Entry, true)?.item : row.item
  const changes = [
    {
      from: empty ? row.line.start : caret,
      to: empty ? row.line.end : caret,
      text: (empty ? '' : '\n') + (level ? continuation(level) : ''),
    },
  ]
  if (level?.ordered) renumber(rows, row.index + 1, level, level.ordered.number + 2, changes)
  return changes
}

export function indentListItem(text: string, caret: number, outdent: boolean): Edits | null {
  return changeLevel([...markdownRows(text)], caret, outdent)
}

export function changeLevel(rows: MarkdownRow[], caret: number, outdent: boolean): Edits | null {
  const entry = rows.find((r) => r.line.end >= caret) as Entry | undefined
  if (!entry?.item || code(entry)) return null
  const anchor = previous(rows, entry, outdent)
  const changes: Edits = []
  if (outdent && entry.width) promote(rows, entry, anchor?.item, changes)
  else if (!outdent && anchor) nest(rows, entry, anchor, changes)
  return changes.length ? changes : null
}

function nest(rows: MarkdownRow[], entry: Entry, anchor: Entry, changes: Edits) {
  const { item, index } = entry
  let child: MarkdownRow | undefined
  for (let j = anchor.index + 1; j < index; j++) {
    const row = rows[j]!
    if (!code(row) && row.item && (!child || child.width >= row.width)) child = row
  }
  const indent = child?.space ?? anchor.space + spaces(anchor.item.contentColumn - anchor.width)
  move(
    rows,
    entry,
    changes,
    indent,
    item.ordered
      ? String(child?.item?.ordered?.delimiter === item.ordered.delimiter ? child.item.ordered.number + 1 : 1)
      : undefined,
  )
  if (item.ordered) renumber(rows, index + 1, item, item.ordered.number, changes)
}

function promote(rows: MarkdownRow[], entry: Entry, parent: ListItem | undefined, changes: Edits) {
  const { item, index } = entry
  const indent = parent?.indent ?? item.indent.replace(/^(?:\t| {1,2})/, '')
  const ordered = parent?.ordered && parent.ordered.delimiter === item.ordered?.delimiter ? parent.ordered : null
  const digits = ordered ? String(ordered.number + 1) : undefined
  const promoted = move(rows, entry, changes, indent, digits)
  if (parent && ordered) renumber(rows, index + 1, parent, ordered.number + 2, changes)
  if (item.ordered) {
    renumber(rows, index + 1, item, 1, changes, promoted?.contentColumn)
  }
}
