import { useMemo, useState } from 'react'
import type { ChannelSnapshot, PendingAsk } from '@pitter/protocol'
import { usePitter, type PitterStore, type PitterState } from '../api/store.js'
import { demoFrame } from '../demo/session.js'
import { resolveNotification } from '../pwa/open-space.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useAsks } from '../work/useWork.js'
import { AgentActivity } from './AgentActivity.js'
import { engineOf } from '../agent/EngineMark.js'
import { agentActivityItems, sessionKey } from './agent-activity-model.js'

// Only offer a one-time decision when its entire context fits here. Rich requests open in chat.
function decisions(asks: PendingAsk[], requests: PitterState['approvals']) {
  const result = new Map<string, { ask: PendingAsk; allow: string; deny: string; title: string }>()
  for (const ask of asks) {
    const id = sessionKey(ask)
    const a = ask.item.approval
    if (!a || a.state !== 'pending' || a.description || a.reason || a.requiredPath || ask.item.activity?.edits?.length)
      continue
    if (asks.some((other) => other !== ask && sessionKey(other) === id)) continue
    if (requests?.some((r) => r.state === 'pending' && r.session && sessionKey(r.session) === id)) continue
    const allow = a.options.find((o) => o.intent === 'allow_once' && !o.destructive)
    const deny = a.options.find((o) => o.intent === 'reject_once' || o.intent === 'deny')
    const title = [a.title, a.detail].filter(Boolean).join(' — ')
    if (allow && deny && a.options.length === 2 && title.length <= 90)
      result.set(id, { ask, allow: allow.id, deny: deny.id, title })
  }
  return result
}
type Props = { store: PitterStore; channels: ChannelSnapshot; onOpen?: () => void }
export function LiveActivity(props: Props) {
  // Guided scenes share sample data with unrelated sessions and approval requests.
  return demoFrame ? null : <WorkspaceActivity {...props} />
}

function WorkspaceActivity({ store, channels, onOpen }: Props) {
  const agents = usePitter(store, (s) => s.agents)
  const events = usePitter(store, (s) => s.activity)
  const runs = usePitter(store, (s) => s.runs)
  const flows = usePitter(store, (s) => s.workflows)
  const disconnected = usePitter(store, (s) => s.disconnected)
  const requests = usePitter(store, (s) => s.approvals)
  const [since] = useState(Date.now)
  const [hidden, hide] = useState(new Map<string, string>())
  const [pending, setPending] = useState(new Set<string>())
  const minimal = usePitterSettings().settings.notify.level === 'minimal'
  const data = useMemo(
    () =>
      agentActivityItems(Object.values(agents).flat(), runs, events, since, new Map(flows.map((f) => [f.id, f.name]))),
    [agents, runs, events, since, flows],
  )
  const asks = useAsks(
    store.client,
    !disconnected && !minimal && data.some((i) => i.kind === 'waiting' && i.target && 'sessionId' in i.target),
  )
  const choices = decisions(asks, requests)
  const items = new Map(
    data.map((i) => {
      const choice = i.kind === 'waiting' && choices.get(i.id)
      const agent = i.target && 'run' in i.target ? i.agent : engineOf(i.agent).name
      return [i.id, { ...i, agent, title: minimal ? '' : choice ? choice.title : i.title }] as const
    }),
  )
  const version = (id: string) => {
    const item = items.get(id)
    const ask = choices.get(id)?.ask.item
    return JSON.stringify([item?.kind, item?.time, ask?.id, ask?.revision])
  }
  const dismiss = (id: string) =>
    hide((old) => {
      const keep = new Map([...old].filter(([key]) => items.has(key)))
      return keep.set(id, version(id))
    })
  function open(id: string) {
    const target = items.get(id)?.target
    const action = target && resolveNotification(store, target, channels)
    if (action) {
      action()
      onOpen?.()
    }
  }
  async function choose(id: string, key: 'allow' | 'deny') {
    const choice = choices.get(id)
    if (!choice || pending.has(id)) return
    const { ask } = choice
    setPending((old) => new Set(old).add(id))
    try {
      if (await store.approve(ask, ask.item.id, ask.item.revision, choice[key])) dismiss(id)
    } finally {
      setPending((old) => {
        const next = new Set(old)
        next.delete(id)
        return next
      })
    }
  }
  const visible = [...items.values()].filter((i) => hidden.get(i.id) !== version(i.id))
  return !disconnected && visible.length ? (
    <AgentActivity
      items={visible}
      onView={open}
      onDismiss={dismiss}
      busy={(id) => pending.has(id)}
      canDecide={(id) => choices.has(id)}
      onApprove={(id) => void choose(id, 'allow')}
      onDeny={(id) => void choose(id, 'deny')}
    />
  ) : null
}
