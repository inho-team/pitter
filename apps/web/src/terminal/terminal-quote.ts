import { stripHiddenPromptCharacters } from '../agent/prompt-hidden-characters.js'
import { getMarkdownFenceForTranscript } from './session-context.js'

export function stripTerminalSelectionGutter(selection: string) {
  let margin = Infinity
  const lines = selection.split('\n')
  for (const line of lines) {
    const start = line.replace(/\r$/, '').search(/[^ ]/)
    if (start === 0) return selection
    if (start > 0) margin = Math.min(margin, start)
  }
  if (!Number.isFinite(margin)) return selection
  return lines.map((line) => line.replace(/^ +/, (spaces) => spaces.slice(margin))).join('\n')
}

export function terminalQuote(title: string, selection: string) {
  const heading = stripHiddenPromptCharacters(title)
  const body = stripHiddenPromptCharacters(selection)
  const removed = (heading.removed?.count ?? 0) + (body.removed?.count ?? 0)
  const text = body.text.trimEnd()
  if (!text) return { quote: '', removed }
  const fence = getMarkdownFenceForTranscript(text)
  const lines = [heading.text.trim() || 'Terminal', fence, text, fence].join('\n').split(/\r\n?|[\n\u2028\u2029]/)
  const quoted = lines.map((line) => (line.trim() ? '> ' + line : '>')).join('\n')
  return { quote: quoted + '\n\n', removed }
}
