import { useQueueList, type QueueListModel, type QueueListProps, type Side, stateOf } from './use-queue-list.js'
import { rowSend } from './queue-send.js'
import { Action, Editor, type Edit } from './QueueEditor.js'
import { QueuePreview } from './QueuePreview.js'
import type { QueuedMessage } from '@pitter/protocol'
import { MoreIcon } from '../theme/icons.js'
import { ChevronDown, GripVertical, ListEnd, Pencil, Send, Trash2 } from 'lucide-react'

/** Accepts only what was dragged from this list. Dropping on the composer does not insert it as text. */
const DRAG = 'application/x-pitter-queue'
function dropSide(row: HTMLElement, y: number): Side {
  const box = row.getBoundingClientRect()
  return y < box.top + box.height / 2 ? 'before' : 'after'
}

/** Messages the device holds while the agent works. Stacked above the input in the order sent. */
export function QueueList(props: QueueListProps) {
  const model = useQueueList(props)
  const {
    mobile,
    disabled,
    t,
    listId,
    setManualFold,
    setListFocus,
    open,
    setOpen,
    edit,
    resuming,
    said,
    root,
    paused,
    autoFold,
    folded,
    messages,
    resume,
    more,
    shown,
    small,
  } = model
  if (!messages.length) return null
  const heading = () => (
    <div
      style={{
        ...small,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: mobile ? '0 5px 4px' : '0 6px',
        minHeight: mobile ? undefined : 32,
      }}
    >
      {mobile ? (
        <span style={{ flex: 1, minWidth: 0 }}>
          {t('queue.title', { n: messages.length })}
          {paused && ` · ${t('queue.paused')}`}
        </span>
      ) : (
        <button
          type="button"
          className="queue-fold"
          aria-controls={listId}
          aria-expanded={!folded}
          onClick={() => setManualFold(!folded)}
        >
          {folded ? t('queue.title', { n: messages.length }) : t(paused ? 'queue.paused' : 'queue.heading')}
          <ChevronDown size={12} style={{ transform: folded ? '' : 'rotate(180deg)' }} />
        </button>
      )}
      {paused && (
        <Action mobile={mobile} primary disabled={disabled || resuming} onClick={() => void resume()}>
          {t('queue.resume')}
        </Action>
      )}
      {more > 0 && (mobile || !folded) && (
        <Action mobile={mobile} onClick={() => setOpen(!open)}>
          {open ? t('queue.less') : t('queue.more', { n: more })}
        </Action>
      )}
    </div>
  )
  const list = () => (
    <ul
      id={listId}
      data-auto-fold={autoFold || undefined}
      onFocus={() => setListFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setListFocus(false)
      }}
      hidden={!mobile && folded}
      style={{
        position: 'relative',
        listStyle: 'none',
        margin: 0,
        padding: mobile ? 0 : '0 6px 6px',
        display: !mobile && folded ? 'none' : 'flex',
        flexDirection: 'column',
        gap: mobile ? 6 : 0,
        maxHeight: mobile ? '36vh' : edit ? 288 : 160,
        overflowY: 'auto',
      }}
    >
      {shown.map((m) => queueRow(model, m))}
    </ul>
  )
  return (
    <section
      ref={root}
      data-queue
      data-desktop={mobile ? undefined : true}
      aria-label={t('queue.title', { n: messages.length })}
      style={{
        position: 'relative',
        padding: mobile ? '4px 16px 0' : '0 16px',
        maxWidth: 'var(--chat-width)',
        width: '100%',
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      <div className="queue-frame">
        {heading()}
        <span role="status" className="sr-only">
          {said}
        </span>
        {list()}
      </div>
    </section>
  )
}

function queueActions(model: QueueListModel, m: QueuedMessage, locked: boolean) {
  const { queue, agent, working, mobile, visible, t, setMenu, edit, setEdit, press } = model
  const action = model.waitForReply && working ? 'wait' : rowSend(queue, m, agent, working)
  const send = action !== 'wait' && (
    <Action
      mobile={mobile}
      icon={<Send size={12} />}
      caption={t(action === 'interrupt' ? 'queue.interrupt' : 'queue.sendLabel')}
      disabled={locked}
      onClick={() => void press(m, 'send')}
    >
      {t(action === 'interrupt' ? 'queue.interrupt' : 'queue.send')}
    </Action>
  )
  const tools = (
    <>
      {m.editable && (
        <Action
          mobile={mobile}
          icon={<Pencil size={14} />}
          disabled={locked || !!edit}
          onClick={() => {
            const text = visible(m.text)
            setMenu(undefined)
            setEdit({ id: m.id, version: m.version, was: text, text, saving: false })
          }}
        >
          {t('queue.edit')}
        </Action>
      )}
      <Action mobile={mobile} icon={<Trash2 size={14} />} disabled={locked} onClick={() => void press(m, 'remove')}>
        {t('queue.remove')}
      </Action>
    </>
  )
  return { send, tools }
}

function queueLine(
  model: QueueListModel,
  m: QueuedMessage,
  locked: boolean,
  grip: boolean,
  at: number,
  actions: ReturnType<typeof queueActions>,
) {
  const { mobile, visible, t, menu, setMenu, moving, setDrag, setDrop, refocus, messages, move } = model
  const { send, tools } = actions
  return (
    <div
      className={mobile ? undefined : 'queue-line'}
      style={{
        position: 'relative',
        display: 'flex',
        gap: mobile ? 8 : 4,
        alignItems: mobile ? 'center' : undefined,
      }}
    >
      {!mobile && (
        <span className="queue-symbol" aria-hidden="true">
          <ListEnd size={14} />
        </span>
      )}
      {grip && (
        <button
          className="queue-grip"
          aria-label={t('queue.move')}
          title={t('queue.moveTip')}
          // Blocking with disabled would lose focus during the move. move does the blocking.
          aria-disabled={locked || moving || undefined}
          draggable={!locked && !moving}
          onDragStart={(ev) => {
            ev.dataTransfer.setData(DRAG, m.id)
            ev.dataTransfer.effectAllowed = 'move'
            const card = ev.currentTarget.closest('li')
            if (card) ev.dataTransfer.setDragImage(card, 12, 12)
            setDrag(m.id)
          }}
          onDragEnd={() => {
            setDrag(undefined)
            setDrop(undefined)
          }}
          onKeyDown={(ev) => {
            if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return
            ev.preventDefault()
            const up = ev.key === 'ArrowUp'
            const next = messages[at + (up ? -1 : 1)]
            if (!next || locked || moving) return
            refocus.current = m.id
            void move(m.id, up ? 'before' : 'after', next.id)
          }}
          style={{
            width: 20,
            height: 28,
            flex: 'none',
            position: 'absolute',
            left: -3,
            display: 'grid',
            placeItems: 'center',
            borderRadius: 4,
            color: 'var(--chat-muted)',
          }}
        >
          <GripVertical size={14} />
        </button>
      )}
      <QueuePreview mobile={mobile} text={visible(m.text)} files={m.files} tools={tools} send={send} />
      {mobile ? (
        <button
          aria-label={t('queue.actions')}
          aria-expanded={menu === m.id}
          disabled={locked}
          onClick={() => setMenu(menu === m.id ? undefined : m.id)}
          style={{ width: 44, height: 44, flex: 'none', display: 'grid', placeItems: 'center' }}
        >
          <MoreIcon size={18} />
        </button>
      ) : null}
    </div>
  )
}

function queueEditor(model: QueueListModel, m: QueuedMessage, e: Edit) {
  const { mobile, disabled, setEdit, save } = model
  return (
    <Editor
      edit={e}
      mobile={mobile}
      canSave={!disabled && !e.saving && (!!e.text.trim() || !!m.files?.length)}
      onChange={(text) => setEdit({ ...e, text })}
      onSave={() => void save(m, e)}
      onCancel={() => setEdit(undefined)}
    />
  )
}

function queueStatus(
  model: QueueListModel,
  m: QueuedMessage,
  e: Edit | undefined,
  actions: ReturnType<typeof queueActions>,
) {
  const { mobile, t, menu, unknown, small } = model
  const { send, tools } = actions
  return (
    <>
      {mobile && !e && menu === m.id && (
        <div style={{ display: 'flex', flexWrap: 'wrap' }}>
          {send}
          {tools}
        </div>
      )}
      {(m.state === 'returned' || m.held) && (
        <div style={small}>{t(m.state === 'returned' ? 'queue.returned' : 'queue.held')}</div>
      )}
      {unknown === m.id && (
        <div role="alert" style={{ ...small, color: 'var(--redtext)' }}>
          {t('queue.unknown')}
        </div>
      )}
    </>
  )
}

function queueStyle(model: QueueListModel, m: QueuedMessage, mark: Side | undefined, waiting: boolean) {
  const { mobile, drag } = model
  return {
    border: mobile || m.held ? `1px solid ${m.held ? 'var(--amberline)' : 'var(--line2)'}` : 'none',
    borderRadius: mobile ? 12 : 0,
    padding: mobile ? '7px 8px 7px 12px' : '6px 10px',
    background: mobile ? 'var(--surface)' : 'transparent',
    boxShadow: mark ? `0 ${mark === 'before' ? -3 : 3}px 0 -1px var(--accent)` : undefined,
    opacity: waiting || drag === m.id ? 0.55 : 1,
    flex: 'none',
  } as const
}

function queueRow(model: QueueListModel, m: QueuedMessage) {
  const { queue, mobile, disabled, edit, pressed, drag, setDrag, drop, setDrop, messages, move } = model
  const e = edit?.id === m.id ? edit : undefined
  const waiting = pressed[m.id] === stateOf(m)
  const locked = disabled || waiting
  const grip = !mobile && !e && !!queue.movable && messages.length > 1
  const at = messages.indexOf(m)
  const mark = drop?.id === m.id && drag !== m.id ? drop.side : undefined
  const actions = queueActions(model, m, locked)
  return (
    <li
      key={m.id}
      data-queued={m.id}
      tabIndex={mobile ? undefined : -1}
      onPointerUp={(event) => {
        if (mobile || event.pointerType !== 'touch' || !(event.target as Element).closest('.queue-text')) return
        event.currentTarget.focus({ preventScroll: true })
      }}
      aria-busy={waiting || e?.saving || undefined}
      onDragOver={(ev) => {
        if (!drag || !ev.dataTransfer.types.includes(DRAG)) return
        ev.preventDefault()
        const side = dropSide(ev.currentTarget, ev.clientY)
        if (drop?.id !== m.id || drop.side !== side) setDrop({ id: m.id, side })
      }}
      onDrop={(ev) => {
        // A quick drop can arrive before the last dragover is drawn.
        if (!drag || !ev.dataTransfer.types.includes(DRAG)) return
        ev.preventDefault()
        setDrag(undefined)
        setDrop(undefined)
        void move(drag, dropSide(ev.currentTarget, ev.clientY), m.id)
      }}
      style={queueStyle(model, m, mark, waiting)}
    >
      {e ? queueEditor(model, m, e) : queueLine(model, m, locked, grip, at, actions)}
      {queueStatus(model, m, e, actions)}
    </li>
  )
}
