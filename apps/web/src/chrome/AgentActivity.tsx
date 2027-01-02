import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CheckCircle, CircleAlert, LoaderCircle, MessageCircle } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import type { ActivityItem } from './agent-activity-model.js'
import './agent-activity.css'

type Action = (id: string) => void
type Props = {
  items: ActivityItem[]
  visible?: number
  linger?: number
  onApprove?: Action
  onDeny?: Action
  onView?: Action
  onRetry?: Action
  onDismiss?: Action
  canDecide?: (id: string) => boolean
  busy?: (id: string) => boolean
}
const icons = { started: LoaderCircle, waiting: MessageCircle, finished: CheckCircle, failed: CircleAlert }
function Toast({
  item,
  p,
  hidden,
  paused,
  beyond,
}: {
  item: ActivityItem
  p: Props
  hidden: boolean
  paused: boolean
  beyond: boolean
}) {
  const { t } = useI18n()
  const { id, kind } = item
  const Icon = icons[kind]
  const row = useRef<HTMLLIElement>(null)
  const dismiss = useRef(p.onDismiss)
  const remaining = useRef(p.linger ?? 8000)
  useLayoutEffect(() => {
    dismiss.current = p.onDismiss
  })
  useLayoutEffect(() => {
    remaining.current = p.linger ?? 8000
  }, [kind, p.linger])
  // Ref cleanup runs while the outgoing button still owns focus.
  const keepFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return
    return () => {
      if (button.ownerDocument.activeElement === button) row.current?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    if (kind !== 'finished' || paused || !dismiss.current) return
    const start = Date.now()
    const timer = setTimeout(() => dismiss.current?.(id), remaining.current)
    return () => {
      clearTimeout(timer)
      remaining.current -= Date.now() - start
    }
  }, [id, kind, paused])
  const decide = kind === 'waiting' && (p.canDecide?.(id) ?? true)
  const button = (label: string, action?: Action) =>
    action && (
      <button ref={keepFocus} type="button" disabled={p.busy?.(id)} onClick={() => action(id)}>
        {label}
      </button>
    )
  return (
    <li ref={row} data-activity={kind} tabIndex={-1} hidden={beyond} inert={hidden} aria-hidden={hidden}>
      <div className="activity-state" key={kind}>
        <Icon aria-hidden size={16} />
        <strong dir="auto">{item.agent}</strong>
        <span>{t(`agentFeed.${kind}`)}</span>
      </div>
      <div dir="auto" className="activity-title">
        {item.title}
      </div>
      {item.detail && <div dir="auto">{item.detail}</div>}
      {kind === 'started' && (
        <span className="activity-track" aria-hidden>
          <span
            style={{ width: item.progress === undefined ? '35%' : Math.min(1, Math.max(0, item.progress)) * 100 + '%' }}
          />
        </span>
      )}
      <div className="activity-buttons">
        {decide && button(t('approval.deny'), p.onDeny)}
        {decide && button(t('approval.approve'), p.onApprove)}
        {kind === 'failed' && button(t('agentFeed.retry'), p.onRetry)}
        {(kind === 'finished' || (kind === 'waiting' && !decide) || kind === 'failed') &&
          button(t('agentFeed.view'), p.onView)}
        {button(t('agentFeed.dismiss'), p.onDismiss)}
      </div>
    </li>
  )
}

export function AgentActivity(p: Props) {
  const { t } = useI18n()
  const [expanded, expand] = useState(false)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const id = useId()
  const items = [...new Map(p.items.map((item) => [item.id, item])).values()].reverse()
  const top = items[0]
  const count = (kind: ActivityItem['kind']) => items.filter((i) => i.kind === kind).length
  const show = expanded ? items.length : (p.visible ?? 3)
  const fold = () => {
    toggle.current?.focus()
    expand(false)
  }
  return (
    <section
      className="agent-feed"
      aria-label={t('agentFeed.title')}
      hidden={!top}
      onMouseEnter={() => {
        setHover(true)
        expand(true)
      }}
      onMouseLeave={() => setHover(false)}
      onFocus={(e) => {
        setFocus(true)
        if (!e.currentTarget.contains(e.relatedTarget)) expand(true)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded) {
          e.stopPropagation()
          fold()
        }
      }}
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {top && top.agent + ' ' + t(`agentFeed.${top.kind}`) + ' ' + top.title}
      </span>
      <header>
        <strong>{t('agentFeed.title')}</strong>
        <span>{t('agentFeed.count', { running: count('started'), waiting: count('waiting') })}</span>
        <button
          ref={toggle}
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => (expanded ? fold() : expand(true))}
        >
          {t(expanded ? 'agentFeed.fold' : 'agentFeed.all')}
        </button>
      </header>
      <ul
        id={id}
        onClick={(e) => {
          if (!(e.target as Element).closest('button')) expand(true)
        }}
      >
        {items.map((item, i) => (
          <Toast
            key={item.id}
            item={item}
            p={p}
            beyond={i >= show}
            hidden={i >= show || (!expanded && i > 0)}
            paused={hover || focus}
          />
        ))}
      </ul>
    </section>
  )
}
