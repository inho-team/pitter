// The part of Orca that tells code blocks and lists apart, needed for quoting and editing. The source is in NOTICE.md.

export type Line = { start: number; end: number; text: string }
export type MarkdownTextChange = { from: number; to: number; text: string }
export type ListItem = {
  indent: string
  width: number
  bullet: string
  ordered: { number: number; digits: number; delimiter: string } | null
  task: boolean
  contentStart: number
  contentColumn: number
}
export type FencedBlock = { fence: { marker: string; column: number }; open: Line; container: number }
type FencedLine = { line: Line; index: number; block: FencedBlock | null; closes: boolean }
export type MarkdownRow = FencedLine & { item: ListItem | null; space: string; width: number }

export function lineAt(text: string, offset: number): Line {
  const start = offset > 0 ? text.lastIndexOf('\n', offset - 1) + 1 : 0
  const lf = text.indexOf('\n', Math.max(offset, 0))
  const end = lf < 0 ? text.length : lf
  return { start, end, text: text.slice(start, end) }
}

export function leadingSpace(text: string): string {
  return /^[ \t]*/.exec(text)![0]
}

export function columns(space: string, from = 0): number {
  let col = from
  for (const ch of space) col += ch === '\t' ? 4 - (col % 4) : 1
  return col - from
}

const thematicBreak = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/

export function parseListItem(line: string): ListItem | null {
  const token = /^([ \t]*)(?:([-+*])|(\d{1,9})([.)]))([ \t]+)/.exec(line)
  if (!token || thematicBreak.test(line)) return null
  const [, indent = '', bullet = '', digits = '', delimiter = '', gap = ''] = token
  const width = columns(indent)
  const markerEnd = width + (bullet ? 1 : digits.length + 1)
  const padding = columns(gap, markerEnd)
  const box = /^\[[ xX]\](?:[ \t]+|$)/.exec(line.slice(token[0].length))
  return {
    indent,
    width,
    bullet,
    ordered: digits ? { number: Number(digits), digits: digits.length, delimiter } : null,
    task: !!box,
    contentStart: token[0].length + (box?.[0].length ?? 0),
    contentColumn: markerEnd + (padding > 4 ? 1 : padding),
  }
}

function opening(line: Line, item: ListItem | null, container: number): FencedBlock | null {
  const offset = item && !item.task ? item.contentStart : leadingSpace(line.text).length
  const match = /^(`{3,}|~{3,})(.*)$/.exec(line.text.slice(offset))
  if (!match || (match[1]![0] === '`' && match[2]!.includes('`'))) return null
  return { fence: { marker: match[1]!, column: columns(line.text.slice(0, offset)) }, container, open: line }
}

function closing(block: FencedBlock, width: number, body: string) {
  const { marker, column } = block.fence
  return width <= Math.max(column, block.container + 3) && body.startsWith(marker) && /^(?:`+|~+)[ \t]*$/.test(body)
}

function startsList(line: Line, item: ListItem, paragraph: boolean) {
  if (!paragraph) return true
  if (item.ordered && item.ordered.number !== 1) return false
  return !!line.text.slice(item.contentStart).trim()
}

// Keep the list ancestry in visual columns. All source positions stay in textarea offsets.
export function* markdownRows(text: string, from = 0): Generator<MarkdownRow> {
  let block: FencedBlock | null = null
  let paragraph: boolean = false
  const parents: number[] = []
  let index = 0
  for (let start = lineAt(text, from).start; start <= text.length;) {
    const lf = text.indexOf('\n', start)
    const end = lf < 0 ? text.length : lf
    const line = { start, end, text: text.slice(start, end) }
    const space = leadingSpace(line.text)
    const width = columns(space)
    const body = line.text.slice(space.length)
    const item = parseListItem(line.text)
    const blank = !body.trim()
    if (!blank) {
      while (parents.length && parents.at(-1)! > width) parents.pop()
      if (block && width < block.container) block = null
    }
    const closes = !!block && closing(block, width, body)
    if (!block) {
      if (item && startsList(line, item, paragraph)) parents.push(item.contentColumn)
      block = opening(line, item, parents.at(-1) ?? 0)
      paragraph = !blank && !block && !parents.length && !heading.test(line.text) && !thematicBreak.test(line.text)
    }
    yield { line, index, block, closes, item, space, width }
    if (closes) block = null
    index++
    start = end + 1
  }
}

export function* fencedLines(text: string, from = 0): Generator<FencedLine> {
  for (const { line, index, block, closes } of markdownRows(text, from)) yield { line, index, block, closes }
}

export function fencedLineStarts(text: string): Set<number> {
  const result = new Set<number>()
  for (const { line, block } of markdownRows(text)) if (block && line !== block.open) result.add(line.start)
  return result
}

export function mapOffset(changes: readonly MarkdownTextChange[], offset: number): number {
  let delta = 0
  for (const { from, to, text } of changes) {
    if (offset < from) break
    if (offset <= to) return from + delta + text.length
    delta += text.length - (to - from)
  }
  return offset + delta
}
