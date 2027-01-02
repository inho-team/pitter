import { Fragment, type ReactNode } from 'react'
import ReactMarkdown, { type Options } from 'react-markdown'

type Node = {
  type: string
  tagName?: string
  position?: { start: { line: number; offset?: number } }
  children?: Node[]
}

function walk(node: Node, visit: (node: Node) => void) {
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

/** Parses the text that follows `lines` lines of an answer into its top-level blocks. */
function parse(text: string, lines: number, options: Options) {
  let starts: ({ line: number; offset: number } | undefined)[] = []
  let linked = false
  const findLinks = () => (tree: unknown) =>
    walk(tree as Node, (n) => {
      if (n.type === 'definition' || n.type === 'footnoteDefinition') linked = true
    })
  const locate = () => (tree: unknown) => {
    const { children = [] } = tree as Node
    starts = children.map((n) => n.position && { line: n.position.start.line, offset: n.position.start.offset ?? 0 })
    // A code block is remembered by its line in the whole answer.
    walk(tree as Node, (n) => {
      if (n.tagName === 'pre' && n.position) n.position.start.line += lines
    })
  }
  const { children } = ReactMarkdown({
    ...options,
    children: text,
    remarkPlugins: [findLinks, ...(options.remarkPlugins ?? [])],
    rehypePlugins: [...(options.rehypePlugins ?? []), locate],
  }).props as { children?: ReactNode }
  const blocks: { line: number; offset: number; nodes: ReactNode[] }[] = []
  for (const [i, node] of (children === undefined ? [] : [children].flat()).entries()) {
    const start = starts[i]
    // Line breaks between blocks have no position. They stay with the block before them.
    if (start || !blocks.length) blocks.push({ line: 1, offset: 0, ...start, nodes: [node] })
    else blocks.at(-1)!.nodes.push(node)
  }
  return { blocks, linked }
}

/**
 * Renders an answer that may still be growing. Markdown never reopens a block once another one has started after
 * a blank line and finished its first line, so only the text after such blocks is parsed again. Link and footnote
 * definitions can change any earlier block, and added plugins may look at the whole answer. Those are always parsed
 * whole.
 *
 * What settles a block is the text after it, so settled blocks are reused only while the new text starts with
 * everything parsed last time. An edit, a shorter text or a render that React abandoned starts over.
 */
export function growingMarkdown(options: Options) {
  let previous = ''
  let settled = ''
  let lines = 0
  let done: ReactNode[] = []

  return (text: string): ReactNode[] => {
    const restart = () => {
      settled = ''
      lines = 0
      done = []
      return parse(text, 0, options)
    }
    let { blocks, linked } = text.startsWith(previous) ? parse(text.slice(settled.length), lines, options) : restart()
    previous = text
    if (linked && settled) ({ blocks, linked } = restart())

    // The key is the line in the whole answer, so a block keeps its state when it settles.
    const rows = blocks.map((b) => <Fragment key={lines + b.line}>{b.nodes}</Fragment>)
    const all = [...done, ...rows]
    const rest = text.slice(settled.length)
    // Without a blank line before it, or next to indented code, how the parser reads a line depends on earlier text.
    const indented = (b?: { offset: number }) => !b || /[ \t]/.test(rest.charAt(b.offset))
    const last = blocks.findLastIndex(
      (b, i) =>
        rest.includes('\n', b.offset) &&
        !indented(b) &&
        !indented(blocks[i - 1]) &&
        /\n[ \t]*\r?\n[ \t]*$/.test(rest.slice(0, b.offset)),
    )
    // A byte order mark is dropped only at the start of what is parsed.
    if (last < 0 || linked || options.rehypePlugins || text.includes('\uFEFF')) return all
    const { line, offset } = blocks[last]!
    const indent = /[ \t]*$/.exec(rest.slice(0, offset))![0].length
    settled += rest.slice(0, offset - indent)
    lines += line - 1
    done = [...done, ...rows.slice(0, last)]
    return all
  }
}
