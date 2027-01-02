import {
  REWORK_LIMIT,
  reviewSources,
  TICKET_STATUSES,
  type Member,
  type Team,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowScope,
} from '@pitter/protocol'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { Targets } from './ProcessDialog.js'
import type { ReviewWarning } from './review-family.js'

export type Props = {
  warning: ReviewWarning | undefined
  spaces?: { hostId: string; worktreeId: string; label: string }[] | undefined
  teams?: Team[]
  node: WorkflowNode
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  members: Member[]
  scope: WorkflowScope
  onPatch(p: Partial<WorkflowNode>): void
  onConfig(c: Record<string, unknown>): void
  onConnect(to: string): void
  onEdgeLabel(id: string, label: string): void
  onRemoveEdge(id: string): void
  onDelete(): void
}

export const label: CSSProperties = { fontSize: 12, fontWeight: 600, color: 'var(--text4)' }
export const box: CSSProperties = {
  height: 32,
  padding: '0 10px',
  borderRadius: 8,
  border: '1px solid var(--ui-line)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 13,
  width: '100%',
  boxSizing: 'border-box',
}
const area: CSSProperties = {
  ...box,
  height: 'auto',
  padding: '8px 10px',
  lineHeight: 1.55,
  resize: 'vertical',
  fontFamily: 'inherit',
}
const TICKET_STATUS_KEY = {
  todo: 'ticket.status.todo',
  progress: 'ticket.status.progress',
  review: 'ticket.status.review',
  done: 'ticket.status.done',
} as const

export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={label}>{name}</span>
      {children}
    </label>
  )
}

function AgentOptions(p: Props) {
  const { t } = useI18n()
  const c = p.node.config
  const eligible = reviewSources(p, p.node.id)
  const reviewIds = Array.isArray(c.reviewTargets)
    ? c.reviewTargets.filter((v): v is string => typeof v === 'string')
    : []
  const pinned = c.workspace as { hostId: string; worktreeId: string } | undefined
  const selected = p.spaces?.findIndex((s) => s.hostId === pinned?.hostId && s.worktreeId === pinned?.worktreeId) ?? -1
  const alternative = p.warning?.alternative
  return (
    <>
      {p.warning && (
        <div role="status" style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--redtext)' }}>
          {t('wf.familyWarning')}
          {alternative && (
            <button
              type="button"
              style={{ ...box, height: 'auto', padding: 6, marginTop: 6 }}
              onClick={() => p.onConfig({ ...c, who: alternative.id })}
            >
              {t('wf.familySwap', { name: alternative.name })}
            </button>
          )}
        </div>
      )}
      <label style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={c.chatOnly === true}
          onChange={(e) => p.onConfig({ ...c, chatOnly: e.target.checked, reviewTargets: undefined })}
        />
        {t('wf.chatOnly')}
      </label>
      {c.chatOnly !== true && (
        <Field name={t('wf.runTree')}>
          <select
            aria-label={t('wf.runTree')}
            style={box}
            value={pinned ? selected : -2}
            onChange={(e) => {
              const s = p.spaces?.[Number(e.target.value)]
              p.onConfig({
                ...c,
                chatOnly: false,
                workspace: s ? { hostId: s.hostId, worktreeId: s.worktreeId } : undefined,
              })
            }}
          >
            <option value={-2}>{t('wf.defaultSpace')}</option>
            {pinned && selected < 0 && (
              <option disabled value={-1}>
                {t('wf.missingTree', { id: pinned.worktreeId })}
              </option>
            )}
            {p.spaces?.map((s, i) => (
              <option key={i} value={i}>
                {s.label}
              </option>
            ))}
          </select>
          <small>{t('wf.allStepsInfo')}</small>
        </Field>
      )}
      {c.chatOnly !== true && (eligible.length > 0 || reviewIds.length > 0) && (
        <Field name={t('wf.fixSteps')}>
          {[
            ...eligible,
            ...reviewIds
              .filter((id) => !eligible.some((o) => o.id === id))
              .map((id) => ({ id, title: t('wf.missingStep', { id }) })),
          ].map((src) => (
            <label key={src.id} style={{ display: 'flex', gap: 6, fontSize: 12, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={reviewIds.includes(src.id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...reviewIds, src.id] : reviewIds.filter((id) => id !== src.id)
                  p.onConfig({ ...c, chatOnly: false, reviewTargets: next.length ? next : undefined })
                }}
              />
              {src.title}
            </label>
          ))}
          <small>{reviewIds.length ? t('wf.repeatInfo', { limit: REWORK_LIMIT }) : t('wf.selectReview')}</small>
        </Field>
      )}
    </>
  )
}

function configFields(p: Props) {
  const c = p.node.config
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '')
  const num = (k: string) => (typeof c[k] === 'number' ? String(c[k]) : '')
  const set = (k: string, v: unknown) => p.onConfig({ ...c, [k]: v })
  const text = (k: string, name: string) => (
    <Field name={name}>
      <input aria-label={name} value={str(k)} onChange={(e) => set(k, e.target.value)} style={box} />
    </Field>
  )
  const number = (k: string, name: string, min = 0, placeholder?: string) => (
    <Field name={name}>
      <input
        aria-label={name}
        type="number"
        min={min}
        placeholder={placeholder}
        value={num(k)}
        onChange={(e) => set(k, e.target.value === '' ? undefined : Number(e.target.value))}
        style={box}
      />
    </Field>
  )
  const longText = (k: string, name: string) => (
    <Field name={name}>
      <textarea aria-label={name} rows={5} value={str(k)} onChange={(e) => set(k, e.target.value)} style={area} />
    </Field>
  )
  return { str, set, text, number, longText }
}

export function NodeFields(p: Props) {
  const { t } = useI18n()
  const n = p.node
  const c = n.config
  // 치는 동안의 글을 그대로 둔다. 바로 나눠 되돌려 쓰면 끝에 친 쉼표가 사라져 선택지를 더할 수 없다.
  const [options, setOptions] = useState(() => (Array.isArray(c.options) ? c.options.join(', ') : ''))
  const { str, set, text, number, longText } = configFields(p)
  const whoSelect = (withPrevious: boolean) => (
    <Field name={t('wf.who')}>
      <select aria-label={t('wf.who')} value={str('who')} onChange={(e) => set('who', e.target.value)} style={box}>
        {withPrevious && <option value="previous">{t('wf.who.previous')}</option>}
        <option value="assignee">{t('wf.who.assignee')}</option>
        <option value="lead">{t('wf.who.lead')}</option>
        <Targets teams={p.teams ?? []} members={p.members} />
      </select>
    </Field>
  )
  const statusSelect = (k: string, name: string, any: boolean) => (
    <Field name={name}>
      <select aria-label={name} value={str(k)} onChange={(e) => set(k, e.target.value || undefined)} style={box}>
        {any && <option value="">{t('wf.anyStatus')}</option>}
        {TICKET_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(TICKET_STATUS_KEY[s])}
          </option>
        ))}
      </select>
    </Field>
  )

  const triggerFields = () => {
    switch (n.kind) {
      case 'trigger.ticket':
        return (
          <>
            <Field name={t('wf.event')}>
              <select
                aria-label={t('wf.event')}
                value={str('event') || 'status'}
                onChange={(e) => set('event', e.target.value)}
                style={box}
              >
                {(['created', 'status', 'assigned', 'comment'] as const).map((ev) => (
                  <option key={ev} value={ev}>
                    {t(`wf.event.${ev}`)}
                  </option>
                ))}
              </select>
            </Field>
            {statusSelect('status', t('wf.status'), true)}
            {text('tag', t('wf.tag'))}
            {p.scope === 'team' && (
              <Field name={t('wf.assignedTo')}>
                <select
                  aria-label={t('wf.assignedTo')}
                  value={str('memberId')}
                  onChange={(e) => set('memberId', e.target.value || undefined)}
                  style={box}
                >
                  <option value="">{t('wf.anyone')}</option>
                  {p.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        )
      case 'trigger.schedule':
        return (
          <>
            <Field name={t('wf.daily')}>
              <input
                aria-label={t('wf.daily')}
                type="time"
                value={str('daily')}
                onChange={(e) => set('daily', e.target.value || undefined)}
                style={box}
              />
            </Field>
            {number('everyMinutes', t('wf.everyMinutes'), 1)}
          </>
        )
      default:
        return null
    }
  }
  switch (n.kind) {
    case 'trigger.ticket':
    case 'trigger.schedule':
      return triggerFields()
    case 'agent.assign':
    case 'agent.review':
    case 'agent.lead':
      return (
        <>
          {whoSelect(false)}
          <AgentOptions {...p} />
          {longText('instructions', t('wf.instructions'))}
          {number('timeoutMin', t('wf.timeout'), 1, '30')}
        </>
      )
    case 'action.git':
      return (
        <>
          {whoSelect(true)}
          {text('message', t('wf.commitMessage'))}
        </>
      )
    case 'action.pr':
      return (
        <>
          {whoSelect(true)}
          {text('base', t('wf.base'))}
        </>
      )
    case 'action.shell':
      return (
        <>
          {whoSelect(true)}
          {text('command', t('wf.command'))}
        </>
      )
    case 'flow.condition':
      return (
        <>
          <Field name={t('wf.field')}>
            <select
              aria-label={t('wf.field')}
              value={str('field') || 'tag'}
              onChange={(e) => set('field', e.target.value)}
              style={box}
            >
              <option value="tag">{t('wf.tag')}</option>
              <option value="status">{t('wf.status')}</option>
            </select>
          </Field>
          {text('equals', t('wf.equals'))}
        </>
      )
    case 'flow.loop':
      return number('max', t('wf.times'), 1)
    case 'flow.wait':
      return number('seconds', t('wf.seconds'))
    case 'human.check':
      return longText('prompt', t('wf.prompt'))
    case 'human.ask':
      return (
        <>
          {longText('prompt', t('wf.prompt'))}
          <Field name={t('wf.options')}>
            <input
              aria-label={t('wf.options')}
              value={options}
              onChange={(e) => {
                setOptions(e.target.value)
                set(
                  'options',
                  e.target.value
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                )
              }}
              style={box}
            />
          </Field>
        </>
      )
    case 'action.status':
      return statusSelect('status', t('wf.moveTo'), false)
    case 'action.notify':
      return text('text', t('wf.message'))
    case 'action.http':
      return text('url', t('wf.url'))
    case 'action.video':
      return (
        <>
          {text('episode', t('wf.episode'))}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={c.final === true} onChange={(e) => set('final', e.target.checked)} />
            {t('wf.videoFinal')}
          </label>
          {number('timeoutMin', t('wf.timeout'), 1, '60')}
        </>
      )
    default:
      return null
  }
}
