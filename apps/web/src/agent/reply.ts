import type { AgentItem } from '@pitter/protocol'
import { fencedLines } from './markdown-lines.js'

// Sends text in the same form as Orca's quotes. The source and license are in apps/web/NOTICE.md.
export type ReplyTarget = { id: string; author: 'user' | 'agent'; excerpt: string }
export const NATIVE_CHAT_REPLY_EXCERPT_MAX = 500
const mine = '> Replying to my earlier message:'
const theirs = '> Replying to the earlier message from '

export function replyExcerpt(text: string): string {
  const source = (readQuote(text)?.rest ?? text).replaceAll('\r\n', '\n')
  const lines: string[] = []
  for (const { line, block, closes } of fencedLines(source)) {
    if (closes || line === block?.open) continue
    const body = block ? line.text : line.text.replace(/^[ \t]{0,3}(?:>[ \t]?|(?:#{1,6}|[-*+])[ \t]+)/, '')
    if (!lines.length && !body.trim()) continue
    lines.push(!lines.length && !block ? body.trimStart() : body)
  }
  const chars = Array.from(lines.join('\n').trimEnd())
  if (chars.length > NATIVE_CHAT_REPLY_EXCERPT_MAX) chars.splice(NATIVE_CHAT_REPLY_EXCERPT_MAX - 1, chars.length, '…')
  return chars.join('')
}

export function replyText(text: string, target: ReplyTarget | undefined, agentLabel: string): string {
  if (!target) return text
  const heading = target.author === 'user' ? mine : theirs + agentLabel.replace(/[\r\n]/g, ' ') + ':'
  const quote = target.excerpt.split(/\r?\n/).map((line) => (line.trim() ? '> ' + line : '>'))
  return [heading, ...quote].join('\n') + (text.trim() ? '\n\n' + text : '')
}

export function readQuote(
  text: string,
): { author: 'agent' | 'user'; label: string | null; excerpt: string; rest: string } | null {
  const first = text.indexOf('\n')
  if (first < 0) return null
  const heading = text.slice(0, first).replace(/\r$/, '')
  const label = heading.startsWith(theirs) && heading.endsWith(':') ? heading.slice(theirs.length, -1) : null
  if (!label && heading !== mine) return null
  let at = first + 1
  const body: string[] = []
  while (text[at] === '>') {
    const newline = text.indexOf('\n', at)
    const end = newline < 0 ? text.length : newline
    body.push(
      text
        .slice(at + 1, end)
        .replace(/^[ \t]/, '')
        .replace(/\r$/, ''),
    )
    at = end + 1
  }
  if (!body.length) return null
  return {
    author: label ? 'agent' : 'user',
    label,
    excerpt: body
      .join('\n')
      .replace(/^(?:[ \t]*\n)+/, '')
      .trimEnd(),
    rest: text.slice(at).replace(/^\r?\n/, ''),
  }
}

export function replyTarget(item: AgentItem): ReplyTarget {
  return { id: item.id, author: item.kind === 'user' ? 'user' : 'agent', excerpt: replyExcerpt(item.text ?? '') }
}

export function revealMessage(root: HTMLElement | null, id: string) {
  if (!root) return
  for (const el of root.querySelectorAll<HTMLElement>('[data-message-id]')) {
    if (el.dataset.messageId === id) {
      el.scrollIntoView({ block: 'start' })
      return
    }
  }
}
