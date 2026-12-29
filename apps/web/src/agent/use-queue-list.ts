import { canSendHead } from './queue-send.js'
import { type Edit } from './QueueEditor.js'
import type { AgentQueue, QueueAction, QueuedMessage } from '@pitter/protocol'
import { useEffect, useImperativeHandle, type Ref, useId, useLayoutEffect, useRef, useState } from 'react'
import type { QueueOutcome } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

/** The number of messages shown when collapsed. */
const FOLDED = 3
const orderOf = (list: QueuedMessage[]) => JSON.stringify(list.map((m) => m.id))
export const stateOf = (m: QueuedMessage) => `${m.version}/${m.state}/${m.held}`

export type Side = 'before' | 'after'
/** The order with id moved next to anchor in the list. undefined if the position is unchanged. */
function movedOrder(ids: string[], id: string, side: Side, anchor: string): string[] | undefined {
  if (id === anchor || !ids.includes(id) || !ids.includes(anchor)) return
  const next = ids.filter((x) => x !== id)
  next.splice(next.indexOf(anchor) + (side === 'after' ? 1 : 0), 0, id)
  return next.every((x, i) => x === ids[i]) ? undefined : next
}

export type QueueListProps = {
  ref?: Ref<{ sendHead(): void }>
  queue: AgentQueue
  agent: string
  waitForReply?: boolean
  working: boolean
  tight?: boolean
  mobile: boolean
  /** Disconnected from the device or server, so they cannot be handled. */
  disabled: boolean
  /** Strips the leading part that a person did not write. */
  visible?(text: string): string
  onAction(action: QueueAction): Promise<QueueOutcome>
  /** Tells the composer. When text is given, moves the text being edited into the input. */
  onNote(note: string, text?: string): void
}

export function useQueueList({
  ref,
  queue,
  agent,
  waitForReply,
  working,
  tight,
  mobile,
  disabled,
  visible = (text) => text,
  onAction,
  onNote,
}: QueueListProps) {
  const { t } = useI18n()
  const listId = useId()
  const [manualFold, setManualFold] = useState<boolean>()
  const [listFocus, setListFocus] = useState(false)
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState<string>()
  const [edit, setEdit] = useState<Edit>()
  /** The pressed message and its state then. Waits until the list changes, even after the device accepts it. */
  const [pressed, setPressed] = useState<Record<string, string>>({})
  const [unknown, setUnknown] = useState<string>()
  const [resuming, setResuming] = useState(false)
  /** The order to show after a move until the device sends a new list. Discarded if base differs from the current list. */
  const [moved, setMoved] = useState<{ base: string; ids: string[] }>()
  const [moving, setMoving] = useState(false)
  const [said, setSaid] = useState('')
  const [drag, setDrag] = useState<string>()
  const [drop, setDrop] = useState<{ id: string; side: Side }>()
  /** The handle moved with the keyboard. It loses focus when its DOM position changes, so focus is given back. */
  const refocus = useRef<string>(undefined)
  const root = useRef<HTMLElement>(null)
  const { paused } = queue
  const autoFold = !mobile && manualFold === undefined && !edit && !listFocus && !drag
  const folded = manualFold ?? (autoFold && !!tight)

  if (moved && moved.base !== orderOf(queue.messages)) setMoved(undefined)
  const messages = moved ? moved.ids.flatMap((id) => queue.messages.find((m) => m.id === id) ?? []) : queue.messages
  const order = orderOf(messages)
  useLayoutEffect(() => {
    const id = refocus.current
    if (!id) return
    refocus.current = undefined
    const card = [...(root.current?.querySelectorAll<HTMLElement>('[data-queued]') ?? [])].find(
      (el) => el.dataset.queued === id,
    )
    card?.querySelector<HTMLElement>('.queue-grip')?.focus()
  }, [order, open])

  if (!paused && resuming) setResuming(false)
  // If the message is delivered while being edited, the text is not discarded. While saving, the result decides.
  useEffect(() => {
    if (!edit || edit.saving || messages.some((m) => m.id === edit.id)) return
    // Must finish together with handing it to the input, so the same text is not handed over twice.
    // oxlint-disable-next-line react/set-state-in-effect
    setEdit(undefined)
    if (edit.text !== edit.was) onNote(t('queue.orphan'), edit.text)
  }, [edit, messages, onNote, t])

  const press = async (m: QueuedMessage, op: 'send' | 'remove') => {
    setMenu(undefined)
    setUnknown(undefined)
    setPressed((p) => ({ ...p, [m.id]: stateOf(m) }))
    const got = await onAction({ op, messageId: m.id })
    if (got === 'done') return
    setPressed((p) => ({ ...p, [m.id]: '' }))
    if (got === 'unknown') setUnknown(m.id)
    if (got === 'gone') onNote(t('queue.gone'))
  }
  useImperativeHandle(ref, () => ({
    sendHead() {
      const head = messages[0]
      if (
        !head ||
        moved ||
        !canSendHead(queue, agent, working) ||
        disabled ||
        moving ||
        edit ||
        resuming ||
        unknown ||
        pressed[head.id] === stateOf(head)
      )
        return
      void press(head, 'send')
    },
  }))
  const move = async (id: string, side: Side, anchorId: string) => {
    const ids = messages.map((m) => m.id)
    const next = movedOrder(ids, id, side, anchorId)
    if (!next || moving || disabled) return
    const at = next.indexOf(id)
    // Moving into the collapsed part expands it so the moved message stays visible.
    if (at >= FOLDED) setOpen(true)
    setUnknown(undefined)
    setMoving(true)
    setMoved({ base: orderOf(queue.messages), ids: next })
    setSaid(t('queue.movedTo', { n: at + 1, total: next.length }))
    const got = await onAction({ op: 'move', messageId: id, side, anchorId })
    setMoving(false)
    if (got === 'done') return
    setMoved(undefined)
    setSaid('')
    if (got === 'unknown') setUnknown(id)
    if (got === 'gone') onNote(t('queue.gone'))
    if (got === 'changed') onNote(t('queue.moveChanged'))
  }
  const save = async (m: QueuedMessage, e: Edit) => {
    const shown = visible(m.text)
    const text = e.text.trim()
    // A save with an unknown outcome that actually succeeded also ends here.
    if (text === shown) return setEdit(undefined)
    setUnknown(undefined)
    setEdit({ ...e, saving: true })
    const hidden = m.text.slice(0, m.text.length - shown.length)
    const got = await onAction({ op: 'edit', messageId: e.id, version: e.version, text: hidden + text })
    if (got === 'unknown' || got === 'failed') {
      setEdit({ ...e, saving: false })
      if (got === 'unknown') setUnknown(e.id)
      return
    }
    setEdit(undefined)
    if (got !== 'done') onNote(t('queue.orphan'), text)
  }
  const resume = async () => {
    setUnknown(undefined)
    setResuming(true)
    const got = await onAction({ op: 'resume' })
    if (got === 'done') return
    setResuming(false)
    if (got === 'unknown') onNote(t('queue.unknown'))
  }

  const more = messages.length - FOLDED
  const shown = messages.filter((m, i) => open || i < FOLDED || m.id === edit?.id)
  const small = { fontSize: 12, lineHeight: 1.45, color: 'var(--muted)' } as const

  return {
    queue,
    agent,
    waitForReply,
    working,
    mobile,
    disabled,
    visible,
    t,
    listId,
    setManualFold,
    setListFocus,
    open,
    setOpen,
    menu,
    setMenu,
    edit,
    setEdit,
    pressed,
    unknown,
    resuming,
    moving,
    said,
    drag,
    setDrag,
    drop,
    setDrop,
    refocus,
    root,
    paused,
    autoFold,
    folded,
    messages,
    press,
    move,
    save,
    resume,
    more,
    shown,
    small,
  }
}

export type QueueListModel = ReturnType<typeof useQueueList>
