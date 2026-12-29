import type { IBuffer, IBufferCell, IBufferLine } from '@xterm/xterm'

type Line = Pick<IBufferLine, 'isWrapped' | 'translateToString'> & {
  getCell(col: number): Pick<IBufferCell, 'getWidth' | 'getChars'> | undefined
}
type Screen = Pick<IBuffer, 'baseY' | 'length'> & { getLine(row: number): Line | undefined }
type Grid = { cols: number; buffer: { active: Pick<IBuffer, 'type'>; normal: Screen; alternate: Screen } }

export function isWideGlyphWrapPadding(line: Line, next: Line, cols: number) {
  const tail = line.getCell(cols - 1)
  return tail?.getWidth() === 1 && tail.getChars() === '' && next.getCell(0)?.getWidth() === 2
}

function readScreen(screen: Screen, cols: number) {
  const lines: string[] = []
  let current = ''
  for (let row = Math.max(0, screen.baseY - 800); row < screen.length; row++) {
    const line = screen.getLine(row)
    if (!line) continue
    const next = row + 1 < screen.length ? screen.getLine(row + 1) : undefined
    if (next?.isWrapped) {
      const end = cols - Number(isWideGlyphWrapPadding(line, next, cols))
      current += line.translateToString(false, 0, end)
    } else {
      lines.push((current + line.translateToString(true)).trimEnd())
      current = ''
    }
  }
  return lines.join('\n').trimEnd()
}

export function readTerminalContextText({ buffer, cols }: Grid) {
  const screens = [buffer.normal]
  if (buffer.active.type === 'alternate') screens.push(buffer.alternate)
  return screens.map((screen) => readScreen(screen, cols)).join('\n')
}

export function getMarkdownFenceForTranscript(value: string) {
  let width = 3
  for (const run of value.matchAll(/`{3,}/g)) width = Math.max(width, run[0].length + 1)
  return '`'.repeat(width)
}

const limit = 36000
function latestText(text: string) {
  let start = text.length - limit
  if (start <= 0) return text || null
  for (;;) {
    if (/[\udc00-\udfff]/.test(text[start]!)) start++
    const marker = '\n\n[Earlier terminal output omitted: ' + start + ' characters]\n\n'
    const required = text.length + marker.length - limit
    if (start >= required) return marker + text.slice(start)
    start = required
  }
}

// oxlint-disable no-control-regex -- remove ANSI escapes and non-printing C0 controls
// An OSC payload may contain other escapes. Only BEL or ST ends it.
function withoutControlStrings(text: string) {
  const end = /\x07|\x1b\\/g
  let kept = ''
  let from = 0
  for (;;) {
    const start = text.indexOf('\x1b]', from)
    if (start < 0) break
    end.lastIndex = start + 2
    if (!end.test(text)) break
    kept += text.slice(from, start)
    from = end.lastIndex
  }
  return kept + text.slice(from)
}

const escape = /\x1b(?:\[[0-?]*[ -/]*[@-~]|[()*+\-./][0-~]|[@-Z\\-_c])/g
const control = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

// oxlint-enable no-control-regex

export function plainTerminalText(capturedText: string) {
  return withoutControlStrings(capturedText).replace(escape, '').replace(control, '')
}

export function buildBoundedSessionTranscript(capturedText: string) {
  const plain = plainTerminalText(capturedText)
  return latestText(
    plain
      .replace(/\r\n?/g, '\n')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim(),
  )
}

type Fork = { capturedText: string; sourceLabel?: string | null; agentLabel?: string | null }
export function buildAgentSessionForkPrompt({ capturedText, sourceLabel, agentLabel }: Fork) {
  const text = buildBoundedSessionTranscript(capturedText)
  if (!text) return null
  const fence = getMarkdownFenceForTranscript(text)
  const labels = [sourceLabel && 'Source: ' + sourceLabel, agentLabel && 'Original agent: ' + agentLabel].filter(
    Boolean,
  )
  return [
    'This is a fork of an existing Pitter agent session.',
    '',
    'Use the captured transcript as background context for this new, independent session. Keep file edits and decisions independent from the original terminal unless I explicitly ask you to coordinate with it.',
    '',
    ...labels,
    '',
    'Captured terminal transcript:',
    fence + 'text',
    text,
    fence,
    '',
    'Acknowledge that you have the forked context, then wait for my next instruction.',
  ].join('\n')
}
