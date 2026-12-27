import { randomUUID } from 'node:crypto'
import type { GlobalVoiceOptions, VoiceCommand, VoiceReply } from '@pitter/protocol'
import type { VoiceNative } from './voice-native.js'

export type Display =
  | 'starting'
  | 'listening'
  | 'finishing'
  | 'review'
  | 'copied'
  | 'failed'
  | 'setup'
  | 'permissions'
  | 'inserted'
  | 'draftReview'
  | 'drafted'
  | 'draftFailed'
type Ports = {
  native: VoiceNative
  focused(): boolean
  allowed(): boolean
  send(command: VoiceCommand): void
  escape(callback?: () => void): boolean
  display(state?: Display, preview?: string, level?: number): void
  copy(text: string): Promise<boolean>
}
export function voiceSession(options: GlobalVoiceOptions, p: Ports) {
  let current: { id: string; phase: 'record' | 'finish' | 'pending' | 'review' | 'draft'; text: string } | undefined
  let down = false
  let disposed = false
  let timeout: ReturnType<typeof setTimeout> | undefined
  function end(state?: Display) {
    if (current) {
      p.send({ op: 'cancel', id: current.id })
      current = undefined
      p.escape()
    }
    clearTimeout(timeout)
    p.display(state)
  }
  function finish() {
    if (!current || current.phase !== 'record') return
    current.phase = 'finish'
    p.display('finishing')
    p.send({ op: 'finish', id: current.id })
  }
  async function insert() {
    const turn = current
    if (!turn || !turn.text) return
    if (p.focused()) return end()
    if (!p.allowed()) return end('permissions')
    p.escape()
    const text = turn.text
    current = undefined
    clearTimeout(timeout)
    p.display()
    const ok = await p.native.insert(text).catch(() => false)
    if (disposed) return
    if (ok === 'changed') return p.send({ op: 'cancel', id: turn.id })
    p.send({ op: ok ? 'inserted' : 'cancel', id: turn.id })
    const state = ok ? 'inserted' : !p.allowed() ? 'permissions' : (await p.copy(text)) ? 'copied' : 'failed'
    if (!disposed && !current) p.display(state)
  }
  let inserting = false
  function commit() {
    if (options.destination === 'assistant') {
      if (current?.phase !== 'review') return
      current.phase = 'draft'
      p.send({ op: 'draft', id: current.id })
      return
    }
    inserting = true
    void insert().finally(() => {
      inserting = false
    })
  }
  function press() {
    if (disposed || down || inserting) return
    if (p.focused()) return end()
    if (!p.allowed()) return end('permissions')
    const at = performance.now()
    down = true
    const prior = current
    if (!current) {
      if (!p.escape(() => end())) {
        down = false
        return end('failed')
      }
      current = { id: randomUUID(), phase: 'record', text: '' }
      if (options.destination === 'cursor') p.native.capture?.()
      p.display('starting')
      p.send({ op: 'start', id: current.id, options })
      timeout = setTimeout(() => end('failed'), 10 * 60 * 1000)
    } else if (current.phase === 'review') commit()
    else if (current.phase === 'record' && options.mode !== 'hold') finish()
    const turn = current
    void p.native.release(options.key.slice(-1)).then(
      () => {
        down = false
        if (!turn || turn !== current || turn.phase === 'draft') return
        if (!p.allowed()) return end('permissions')
        if (turn.phase === 'pending') return commit()
        if (!prior && (options.mode === 'hold' || (options.mode === 'auto' && performance.now() - at >= 300))) finish()
      },
      () => {
        down = false
        if (!disposed) end('failed')
      },
    )
  }
  function result(text: string) {
    if (!current) return
    if (current.phase !== 'finish' || !text.trim()) return end('failed')
    current.text = text
    if (options.destination !== 'assistant' && !options.review) {
      if (!down) return commit()
      // Keep Escape active until the shortcut is up, then recheck focus and permissions.
      current.phase = 'pending'
      return
    }
    current.phase = 'review'
    p.display(options.destination === 'assistant' ? 'draftReview' : 'review', text)
  }
  function reply(event: VoiceReply) {
    if (!current || current.id !== event.id) return
    if (current.phase !== 'draft' && !p.allowed()) return end('permissions')
    switch (event.op) {
      case 'drafted':
      case 'draftFailed':
        if (current.phase === 'draft') end(event.op)
        return
      case 'failed':
      case 'setup':
        return end(event.op)
      case 'meter':
        if (current.phase === 'record') p.display('listening', event.preview, event.level)
        return
      case 'finishing':
        if (current.phase === 'record') {
          current.phase = 'finish'
          p.display('finishing')
        }
        return
      case 'result':
        return result(event.text)
    }
  }
  return {
    press,
    reply,
    cancel: () => end(),
    dispose() {
      disposed = true
      end()
      p.native.close()
    },
  }
}
