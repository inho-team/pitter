import type { ScreenStatus } from '@pitter/protocol'
import { useEffect, useRef } from 'react'
import type { Rect } from '../device/device-input.js'
import { useI18n } from '../i18n/index.js'
import type { PitterStore } from '../api/store.js'

type Request = ReturnType<PitterStore['get']>['computerControls'][number]
type Activity = NonNullable<ScreenStatus['control']>
const pending = new WeakMap<PitterStore, { item: Request; expires: number }>()

export function takeFromChat(store: PitterStore, item: Request) {
  pending.set(store, { item, expires: Date.now() + 15_000 })
  store.openScreen(item.hostId)
}

export function consumeTakeover(store: PitterStore, hostId: string, activity: Activity | undefined) {
  const request = pending.get(store)
  if (request?.item.hostId !== hostId) return false
  pending.delete(store)
  const { item } = request
  const current = store.get().computerControls.find((c) => c.hostId === hostId)
  return (
    Date.now() < request.expires &&
    (activity?.state === 'waiting' || activity?.state === 'ai') &&
    current?.session?.sessionId === item.session?.sessionId &&
    current?.session?.hostId === item.session?.hostId &&
    activity.app === item.app &&
    activity.target === item.target &&
    activity.reason === item.reason &&
    activity.action === item.action
  )
}

const actions = ['click', 'scroll', 'key', 'type', 'set', 'drag', 'paste', 'action'] as const
export function ActivityLabel({ activity }: { activity: Activity }) {
  const { t } = useI18n()
  if (activity.state === 'idle') return null
  const key = actions.find((item) => item === activity.action)
  const action = key ? t(`computer.act.${key}`) : activity.action === 'open' ? t('screen.openApp') : undefined
  return (
    <span role="status" style={{ flex: 1, overflowWrap: 'anywhere' }}>
      {[t(`screen.${activity.state}`), activity.app, action, activity.target, activity.reason]
        .filter(Boolean)
        .join(' · ')}
    </span>
  )
}

export function ScreenActivity({
  activity,
  transfer,
}: {
  activity: Activity | undefined
  transfer?: (() => void) | undefined
}) {
  const { t } = useI18n()
  if (!activity || activity.state === 'idle') return null
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '8px 12px',
        background: 'var(--menu)',
        fontSize: 13,
      }}
    >
      <ActivityLabel activity={activity} />
      {transfer && activity.state !== 'other' && (
        <button className="ui-btn primary" onClick={transfer}>
          {t(activity.state === 'user' ? 'screen.handover' : 'screen.takeover')}
        </button>
      )}
    </div>
  )
}

export function ActivityPointer({
  activity,
  fit,
  live,
}: {
  activity: Activity | undefined
  fit: Rect | undefined
  live: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (live && (!activity || activity.state === 'idle')) return
    const node = ref.current
    if (!node) return
    node.getAnimations?.().forEach((a) => a.cancel())
    node.style.display = 'none'
    if (activity?.state !== 'ai' || activity.x === undefined || activity.y === undefined) return
    node.style.display = 'block'
    node.style.left = `${100 * activity.x}%`
    node.style.top = `${100 * activity.y}%`
    node.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 850, fill: 'forwards' })
  }, [activity, live])
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        left: fit?.x ?? 0,
        top: fit?.y ?? 0,
        width: fit?.width ?? '100%',
        height: fit?.height ?? '100%',
      }}
    >
      <span
        data-screen-pointer=""
        aria-hidden="true"
        ref={ref}
        style={{
          position: 'absolute',
          pointerEvents: 'none',
          border: '3px solid var(--accent)',
          borderRadius: '50%',
          width: 28,
          height: 28,
          transform: 'translate(-50%, -50%)',
          boxShadow: '0 0 0 2px var(--screen-ink), 0 0 0 4px var(--screen-scrim)',
          display: 'none',
        }}
      />
    </div>
  )
}
