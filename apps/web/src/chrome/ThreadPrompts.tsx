import { isPendingAsk, type AgentItem } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { InlineReview } from '../agent/ApprovalInbox.js'
import { PendingPrompts } from '../agent/PendingPrompts.js'
import { usePitter, type PitterStore } from '../api/store.js'
import type { RoomViewModel } from './use-room-view.js'

type Source = { hostId: string; sessionId: string; label: string }

function SessionPrompts({ store, source }: { store: PitterStore; source: Source }) {
  const { hostId, sessionId, label } = source
  const [items, setItems] = useState<AgentItem[]>([])
  useEffect(
    () =>
      store.observePrompts(hostId, sessionId, {
        update: (view) =>
          setItems(
            view.items.filter(
              (i) => !i.historical && isPendingAsk(i) && (i.kind !== 'question' || i.ask!.questions.length > 0),
            ),
          ),
        ended: () => setItems([]),
      }),
    [store, hostId, sessionId],
  )
  if (!items.length) return null
  return (
    <div className="chat thread-prompts">
      <strong>{label}</strong>
      <PendingPrompts
        store={store}
        scope={[hostId, sessionId]}
        items={items}
        mobile={false}
        disabled={false}
        onApprove={(id, revision, option) => store.approve(source, id, revision, option)}
        onAnswer={(id, revision, answers) => store.answer(source, id, revision, answers)}
      />
    </div>
  )
}

// Bind to runs belonging to messages in this thread, never the selected workspace or active agent tab.
export function ThreadPrompts({ model }: { model: RoomViewModel }) {
  const {
    p: { store },
    messages,
    jobs,
    bindings,
    members,
  } = model
  const offline = usePitter(store, (s) => s.disconnected)
  const hosts = usePitter(store, (s) => s.hosts)
  const requests = usePitter(store, (s) => s.approvals)
  const agents = usePitter(store, (s) => s.agents)
  const sources = new Map<string, Source>()
  const channelRuns = new Set<string>()
  const flows = new Set<string>()
  function add(source: Source) {
    const host = hosts.find((h) => h.id === source.hostId)
    if (host?.state === 'connected' && source.sessionId)
      sources.set(JSON.stringify([source.hostId, source.sessionId]), {
        ...source,
        label: source.label + ' · ' + host.name,
      })
  }
  // The work floor can receive attention before the channel run changes to waiting.
  const addSession = (session: (typeof bindings)[number]) =>
    add({ ...session, label: members.find((m) => m.id === session.memberId)?.name ?? session.agent })
  for (const s of bindings) {
    if (agents[s.hostId]?.some((a) => a.sessionId === s.sessionId && a.status === 'attention')) addSession(s)
  }
  for (const msg of messages) {
    for (const run of jobs.get(msg.id) ?? []) {
      channelRuns.add(run.id)
      if (run.flow) flows.add(run.flow.runId)
      if (run.state !== 'waiting' || run.choices) continue
      for (const w of run.workers ?? []) if (w.asks) add({ ...w, label: w.title })
      if (!run.sessionId || run.phase === 'worker') continue
      const matches = bindings.filter(
        (s) =>
          s.sessionId === run.sessionId && (run.flow ? s.workflowRun === run.flow.runId : s.memberId === run.memberId),
      )
      if (matches.length === 1) addSession(matches[0]!)
    }
  }
  return (
    <>
      {requests?.map((r) =>
        r.state === 'pending' &&
        ((r.run && flows.has(r.run)) || (r.channelRunId && channelRuns.has(r.channelRunId))) ? (
          <InlineReview key={r.id} request={r} offline={offline} />
        ) : null,
      )}
      {!offline && [...sources].map(([key, source]) => <SessionPrompts key={key} store={store} source={source} />)}
    </>
  )
}
