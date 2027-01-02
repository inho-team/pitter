import { formatDateTime, workToolKind, type AgentItem } from '@pitter/protocol'
import { useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { PaneModel } from './use-agent-pane.js'
import type { useStop } from './use-stop.js'
import { turnEvents, type RunPulseProps } from './run-pulse.js'
import { TurnActivity } from './ChatProgress.js'
import { RunPulse } from './RunPulse.js'
import { RunCard } from './RunCard.js'
import { runCardModel } from './run-card-model.js'
import { useTurnClock } from './use-turn-clock.js'

export type ControlledPane = PaneModel & { control: ReturnType<typeof useStop> }

export function latestTurn(items: readonly AgentItem[], startedAt?: number) {
  const from = items.findLastIndex((i) => i.kind === 'user')
  const turn = items.slice(Math.max(from, 0)).filter((i) => !i.historical)
  const start =
    turn[0]?.kind === 'user' && turn[0].observedAt !== undefined
      ? turn[0].observedAt
      : (startedAt ?? turn.find((i) => i.observedAt !== undefined)?.observedAt)
  if (start === undefined) return
  const end = turn.reduce((last, item) => Math.max(last, item.observedAt ?? start), start)
  const result = turn.findLast((i) => i.kind === 'turn')
  const limit = result?.label === 'completed' ? undefined : turn.findLast((i) => i.reason === 'usage_limit')
  const events = turnEvents(turn, start)
  const latest = turn.findLast((i) => i.tool || i.kind === 'reasoning' || i.kind === 'diff')
  return { start, end, result, limit, events, latest, turn }
}

export function ChatPulse(data: ControlledPane) {
  const { view, items, pending } = data
  const turn = useMemo(() => latestTurn(items, view.startedAt), [items, view.startedAt])
  if (!turn)
    return pending.length ? null : (
      <TurnActivity
        agent={data.tab.agent}
        items={data.transcript}
        sending={data.tab.pendingText !== undefined && !view.items.length}
        working={view.working}
      />
    )
  if (!turn.events.length && !pending.length && !turn.limit && !view.working) return null
  if (
    !view.working &&
    !pending.length &&
    !turn.limit &&
    !['completed', 'interrupted', 'failed'].includes(turn.result?.label ?? '')
  )
    return null
  return <Live key={JSON.stringify([data.sessionId, turn.start])} data={data} turn={turn} />
}

type Turn = NonNullable<ReturnType<typeof latestTurn>>
type Copy = ReturnType<typeof useI18n>
function useActions(data: ControlledPane, turn: Turn) {
  const { sessionId, tab, store, view, control } = data
  const { events } = turn
  const [requested, setRequested] = useState<string>()
  const request = useRef<string | undefined>(undefined)
  const writable =
    !!sessionId && !tab.comparison && !view.sending && !control.waiting && !itemsReadOnly(view.items, sessionId)
  const send = async (text: string) => {
    const key = JSON.stringify([text, events.at(-1)?.id])
    if (request.current === key || !writable) return
    request.current = key
    try {
      if (await store.sendAgent(tab.id, text, [], true)) setRequested(key)
      else if (request.current === key) request.current = undefined
    } catch (e) {
      if (request.current === key) request.current = undefined
      store.notify(e)
    }
  }

  function action(text: string) {
    if (!writable || requested === JSON.stringify([text, events.at(-1)?.id])) return
    return () => void send(text)
  }
  return { action, writable }
}

function limitState(turn: Turn, working: boolean, { t, lang }: Copy): Partial<RunPulseProps> | undefined {
  const { limit, start, latest } = turn
  if (!limit) return
  if (limit.recovery === 'stopped' && !working)
    return {
      status: 'stopped',
      stop: { by: 'limit', cause: t('pulse.interrupted'), kept: t('pulse.kept'), canResume: false },
    }
  if (limit.recovery !== 'sent') {
    const state: Partial<RunPulseProps> = { status: 'rate-limited' }
    if (limit.resetsAt) state.limit = { resumesAt: limit.resetsAt - start, label: formatDateTime(limit.resetsAt, lang) }
    return state
  }
  if (working && (latest?.observedAt ?? 0) <= (limit.observedAt ?? 0))
    return { status: 'retrying', activity: t('pulse.rate-limited') }
}

function workState(
  turn: Turn,
  tick: number,
  t: Copy['t'],
  action: ReturnType<typeof useActions>['action'],
): Partial<RunPulseProps> {
  const { latest } = turn
  const p: Partial<RunPulseProps> = {}
  if (latest?.kind === 'reasoning') p.activity = t('agent.thinking')
  if (latest?.tool?.state === 'running') {
    p.activity = latest.tool.name
    if (
      workToolKind(latest.tool.name) === 'command' &&
      latest.observedAt !== undefined &&
      tick - latest.observedAt >= 10000
    )
      return { ...p, status: 'quiet' }
  }
  const ask = action(t('pulse.prompt'))
  if (ask) p.onNudge = ask
  return p
}
function finishedState(
  turn: Turn,
  t: Copy['t'],
  action: ReturnType<typeof useActions>['action'],
): Partial<RunPulseProps> | undefined {
  const label = turn.result?.label
  if (label === 'completed') return { status: 'done' }
  if (label !== 'interrupted' && label !== 'failed') return
  const interrupted = label === 'interrupted'
  const resume = interrupted && action(t('pulse.continue'))
  return {
    status: 'stopped',
    stop: {
      by: interrupted ? 'you' : 'error',
      cause: interrupted ? t('pulse.interrupted') : t('pulse.failed'),
      kept: t('pulse.kept'),
      canResume: interrupted,
    },
    ...(resume ? { onResume: resume } : {}),
  }
}
function usePulseTime(working: boolean, prompt: AgentItem | undefined, turn: Turn) {
  const { limit, start, end } = turn
  const tick = useTurnClock(!!(working || prompt || (limit?.resetsAt && limit.recovery !== 'sent')))
  const now = Math.max(0, (working || prompt || limit ? tick : end) - start)

  return { tick, now }
}
function showCard(steps: number, turn: Turn, prompt?: AgentItem) {
  return steps > 0 && !turn.limit && !prompt?.ask
}
function Live({ data, turn }: { data: ControlledPane; turn: Turn }) {
  const copy = useI18n()
  const { t } = copy
  const { pending, tab, view, control } = data
  const { events } = turn
  const { writable, action } = useActions(data, turn)
  const prompt = pending.find((item) => !tab.assistant || item.kind !== 'approval')
  const anchor = useRef<HTMLDivElement>(null)
  const { tick, now } = usePulseTime(view.working, prompt, turn)
  const card = useMemo(() => runCardModel(turn.turn, view.working), [turn, view.working])
  let props: RunPulseProps = { events, now }
  if (!prompt && pending.length) return null
  const showSteps = showCard(card.steps.length, turn, prompt)
  const onStop = writable && view.working ? () => control.stop() : undefined
  if (!showSteps && onStop) props.onStop = onStop
  if (prompt) {
    props.status = 'waiting'
    props.waiting = { question: prompt.approval?.title ?? prompt.ask?.questions[0]?.text ?? t('pulse.waiting') }
    props.onOpen = () => {
      const dock = anchor.current?.closest('[data-agent-pane]')?.querySelector<HTMLElement>('.approval-dock')
      dock?.scrollIntoView({ block: 'nearest' })
      dock?.querySelector<HTMLElement>('textarea, input, button:not(:disabled)')?.focus()
    }
  } else {
    const state =
      limitState(turn, view.working, copy) ??
      (view.working ? workState(turn, tick, t, action) : finishedState(turn, t, action))
    if (!state) return null
    props = { ...props, ...state }
  }
  return (
    <div ref={anchor}>
      {showSteps ? (
        <RunPulse {...props}>
          <RunCard
            announceEnd={false}
            title={t('runCard.title')}
            steps={card.steps}
            status={card.status}
            artifacts={card.artifacts.filter((a) =>
              a.href ? data.settings.nativeChatOpenedPullRequests : data.settings.nativeChatTurnDiffSummary,
            )}
            {...(onStop && { onStop })}
          />
        </RunPulse>
      ) : (
        <RunPulse {...props} />
      )}
    </div>
  )
}

function itemsReadOnly(items: readonly AgentItem[], session: string) {
  return items.some((i) => i.handoff?.from.sessionId === session)
}
