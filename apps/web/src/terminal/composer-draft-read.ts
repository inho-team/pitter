import type { IBufferLine } from '@xterm/xterm'
import { useRef, useMemo } from 'react'
import type { useComposerDraft } from '../agent/composer-draft.js'

type Row = Pick<IBufferLine, 'isWrapped' | 'translateToString' | 'getCell'>
type Screen = {
  type: string
  baseY: number
  cursorY: number
  cursorX: number
  getLine(index: number): Row | undefined
}

// Cursor offsets are terminal columns, not UTF-16 indices. A transcript alone cannot
// distinguish an input row from output, so never fall back to the last line of a log.
export function readComposerLine(screen?: Screen) {
  if (!screen || screen.type !== 'normal' || !screen.cursorX) return
  const { baseY, cursorY, cursorX } = screen
  const row = screen.getLine(baseY + cursorY)
  if (!row || row.isWrapped || screen.getLine(baseY + cursorY + 1)?.isWrapped) return
  const tail = row.translateToString(true, cursorX).trim()
  if (tail && !/^[│┃║]$/.test(tail)) return
  const prefix = row.translateToString(false, 0, cursorX)
  const value = /^\s*[│┃║]?\s*[❯›>]\s+(.+?)\s*$/u.exec(prefix)?.[1]?.trim()
  if (
    !value ||
    /[\p{Cc}\u2500-\u257f]|(?:password|passphrase|passwd|secret|비밀번호|암호|인증번호|PIN|OTP)\s*[:：]|^[*•●]+$/iu.test(
      value,
    )
  )
    return
  for (let col = 0; col < cursorX; col++) if (row.getCell(col)?.isInvisible()) return
  return value
}

type Draft = ReturnType<typeof useComposerDraft>
export function useDraftCarry({ prompt, setPrompt }: Draft) {
  const history = useRef<{ before: Draft['prompt']; after: Draft['prompt'] } | null>(null)
  function carry(value?: string) {
    if (!value || prompt.text === value || prompt.text.endsWith('\n' + value)) return
    const text = prompt.text ? prompt.text + '\n' + value : value
    if (text.length > 64000) return
    const after = { text, marks: prompt.marks }
    history.current = { before: prompt, after }
    setPrompt(after)
  }
  function undoCarry() {
    const h = history.current
    if (!h || h.after !== prompt) return false
    history.current = null
    setPrompt(h.before)
    return true
  }
  return { carry, undoCarry }
}

export function useLineReader(term: React.RefObject<{ buffer: { active: Screen } } | null>) {
  return useMemo(() => {
    let typed = false
    return {
      read() {
        if (!typed) return
        typed = false
        return readComposerLine(term.current?.buffer.active)
      },
      track(send: (s: string) => void) {
        typed = false
        return (d: string) => {
          // Keep only an activity flag, never a second copy of the keystrokes.
          typed = !['\r', '\n', '\x03', '\x15', '\x1b'].some((c) => d.includes(c)) && /[^\p{Cc}]/u.test(d)
          send(d)
        }
      },
    }
  }, [term])
}
