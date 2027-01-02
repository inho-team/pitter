import { displayWorkflow } from '../workflow/template-labels.js'
import { RequestChannels, workOutcome } from '../workflow/request-runs.js'
import { EmptyState } from '../chrome/EmptyState.js'
import { workToolKind, type AgentItem, type VideoJob, type WorkFile } from '@pitter/protocol'
import { WorkSourceContext, type WorkSource } from './work-source-context.js'
import { useContext, useMemo, useState } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { ApprovalCard } from '../agent/ApprovalCard.js'
import { RunCard } from '../agent/RunCard.js'
import { workflowSteps } from '../agent/run-card-model.js'
import { EngineMark } from '../agent/EngineMark.js'
import { Avatar } from '../chrome/AgentsPanel.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { AgentIcon, FilmIcon } from '../theme/icons.js'
import { useAsks, useNow, useWork } from './useWork.js'
import { workViews, type WorkBody, type WorkView } from './work-view.js'
import './work.css'

const FILTERS = ['all', 'working', 'attention'] as const
type Filter = (typeof FILTERS)[number]
type Props = {
  store: PitterStore
  /** 채널·DM에서 시킨 세션의 Bot. */
  owners: Map<string, string>
  onChat(at: { hostId: string; sessionId: string }): void
  onVideo(jobId: string): void
}

/** 작업 현장: 지금 일하는 에이전트를 카드로 모아 본다. 보는 동안만 그린다. */
export function WorkPane({ store, owners, onChat, onVideo }: Props) {
  const source = useContext(WorkSourceContext)
  const data = useContext(RequestChannels)
  const runs = usePitter(store, (s) => s.runs)
  const workflows = usePitter(store, (s) => s.workflows)
  const { t, lang } = useI18n()
  const [filter, setFilter] = useState<Filter>('all')
  const disconnected = usePitter(store, (s) => s.disconnected)
  const agents = usePitter(store, (s) => s.agents)
  const members = usePitter(store, (s) => s.members)
  const trees = usePitter(store, (s) => s.trees)
  const browserSpaces = usePitter(store, (s) => s.browserSpaces)
  const videoJobs = usePitter(store, (s) => s.videoJobs)
  // A queued run has no agent session to subscribe to yet.
  const queue = disconnected
    ? []
    : runs.flatMap((run) => {
        if (!run.queued || run.status !== 'waiting') return []
        const flow = workflows.find((w) => w.id === run.workflowId)
        return flow ? [{ run, flow: displayWorkflow(lang, flow, members) }] : []
      })
  const cards = useWork(store.client, !disconnected)
  const asks = useAsks(store.client, !disconnected)
  const requests = usePitter(store, (s) => s.approvals)
  const now = useNow(15_000)
  /** The approval to decide on the card. Requests with their own review window are decided there. */
  const approvalOf = (v: WorkView) => {
    const to = v.target
    if (v.body.kind !== 'ask' || to.kind !== 'chat') return undefined
    const mine = (r: { hostId: string; sessionId: string } | undefined) =>
      r?.hostId === to.hostId && r.sessionId === to.sessionId
    if (requests?.some((r) => r.state === 'pending' && mine(r.session))) return undefined
    const item = asks.find((a) => mine(a) && a.item.approval)?.item
    return item && { item, choose: (id: string, rev: number, option: string) => store.approve(to, id, rev, option) }
  }
  const views = useMemo(
    () => cards && workViews({ agents, members, trees, browserSpaces, videoJobs, disconnected, owners }, cards, now),
    [cards, agents, members, trees, browserSpaces, videoJobs, disconnected, owners, now],
  )
  const pick = (f: Filter) => (f === 'all' ? views : views?.filter((v) => v.state === f)) ?? []
  const groups = filter === 'all' ? (['attention', 'working', 'done', 'unknown'] as const) : [filter]
  const open = ({ target: to }: WorkView) => {
    if (to.kind === 'video') onVideo(to.jobId)
    else if (to.kind === 'space') store.openSpace(to.spaceId)
    else onChat(to)
  }
  return (
    <section className="work-floor" aria-label={t('work.title')}>
      <header className="ui-head">
        <h2>{t('work.title')}</h2>
        {(!!views?.length || !!queue.length) && (
          <div className="ui-seg">
            {FILTERS.map((f) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {t(`work.filter.${f}`, { count: pick(f).length + (f === 'all' ? queue.length : 0) })}
              </button>
            ))}
          </div>
        )}
      </header>
      {!views ? (
        <EmptyState className="work-pane" layout="panel" loading={!disconnected}>
          {t(disconnected ? 'work.offline' : 'work.loading')}
        </EmptyState>
      ) : !views.length && !queue.length ? (
        <EmptyState className="work-pane" layout="panel">
          {t('work.empty')}
          <p className="work-note">{t('work.emptyHint')}</p>
        </EmptyState>
      ) : (
        <div className="work-pane">
          {disconnected && <p className="work-note">{t('work.offline')}</p>}
          {filter === 'all' && !!queue.length && (
            <section className="work-group">
              <h3>
                {t('room.queued')} <span>{queue.length}</span>
              </h3>
              <ul className="work-grid">
                {queue.map(({ run, flow }) => (
                  <li className="work-card" key={run.id}>
                    <button onClick={() => store.selectProcess(run.workflowId, run.id)}>
                      {flow.name} · #{run.number}
                    </button>
                    {!!flow.nodes.length && (
                      <RunCard title={t('runCard.title')} steps={workflowSteps(run, flow)} status="queued" />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {groups.map((state) => {
            const rows = views.filter((v) => v.state === state)
            if (state === 'unknown' && !rows.length) return null
            return (
              <section key={state} className="work-group">
                {filter === 'all' && (
                  <h3>
                    {state === 'done' ? t('work.recent') : t(`work.state.${state}`)}
                    {state !== 'attention' && state !== 'working' && (
                      <>
                        {' '}
                        <span>{rows.length}</span>
                      </>
                    )}
                  </h3>
                )}
                {rows.length ? (
                  <ul className="work-grid">
                    {rows.map((v) => (
                      <Card
                        result={
                          v.state === 'done' && 'sessionId' in v.target
                            ? workOutcome(data, runs, v.target, v.startedAt, v.endedAt)
                            : undefined
                        }
                        source={'sessionId' in v.target ? source?.(v.target) : undefined}
                        key={v.key}
                        view={v}
                        approval={approvalOf(v)}
                        now={now}
                        onOpen={() => open(v)}
                      />
                    ))}
                  </ul>
                ) : (
                  <p className="work-note">{t('work.none')}</p>
                )}
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}

function openLabel(t: Translate, v: WorkView): string {
  if (v.body.kind === 'ask' || v.body.kind === 'browser-ask') return t('work.open.ask')
  return t(`work.open.${v.target.kind}`)
}

function activity(t: Translate, now: WorkView['now']) {
  if (!now || typeof now === 'string') return now
  const kind = workToolKind(now.name)
  const label = kind === 'other' ? now.name : t(`work.tool.${kind}`)
  return now.target ? `${label} ${now.target}` : label
}

function Card(p: {
  result: ReturnType<typeof workOutcome>
  source: ReturnType<WorkSource>
  view: WorkView
  approval: { item: AgentItem; choose: Parameters<typeof ApprovalCard>[0]['onApprove'] } | undefined
  now: number
  onOpen(): void
}) {
  const { t } = useI18n()
  const { view: v } = p
  const name = v.name ?? t('video.title')
  const label = p.approval ? t('work.open.chat') : openLabel(t, v)
  const answer = v.body.kind === 'ask' ? p.source?.thread : undefined
  const current = v.failed ? t('work.failed') : activity(t, v.now)
  return (
    <li className="work-card" data-state={v.state} aria-label={name}>
      <div className="work-who">
        <Mark view={v} />
        <div>
          <strong title={name}>{name}</strong>
          {p.source &&
            (p.source.open ? (
              <button className="work-source" title={p.source.label} onClick={p.source.open}>
                {p.source.label}
              </button>
            ) : (
              <span title={p.source.label}>{p.source.label}</span>
            ))}
          {v.task && v.task !== p.approval?.item.approval?.title && <span title={v.task}>{v.task}</span>}
        </div>
        <Status result={p.result} view={v} now={p.now} />
      </div>
      {p.approval ? (
        <div className="work-approval chat">
          <ApprovalCard
            key={`${p.approval.item.id}/${p.approval.item.revision}`}
            item={p.approval.item}
            approval={p.approval.item.approval!}
            disabled={false}
            mobile={false}
            onApprove={p.approval.choose}
          />
        </div>
      ) : v.body.kind === 'text' && !v.body.text && v.state !== 'working' ? null : (
        <div className="work-body">
          <Body body={v.body} />
        </div>
      )}
      <div className="work-foot">
        <span title={current}>{current}</span>
        <button
          data-main={(v.state === 'attention' && !p.approval) || undefined}
          aria-label={`${name}: ${label}`}
          onClick={answer ?? p.onOpen}
        >
          {label}
        </button>
      </div>
    </li>
  )
}

function Mark({ view: v }: { view: WorkView }) {
  if (v.member) return <Avatar m={v.member} size={28} font={12} />
  return (
    <span className="work-mark" aria-hidden="true">
      {v.agent ? (
        <EngineMark agent={v.agent} size={16} />
      ) : v.key.startsWith('video:') ? (
        <FilmIcon size={16} />
      ) : (
        <AgentIcon size={16} />
      )}
    </span>
  )
}

function Status({ view: v, now, result }: { view: WorkView; now: number; result: ReturnType<typeof workOutcome> }) {
  const { t } = useI18n()
  if (v.state === 'done') {
    if (result)
      return (
        <span className="work-state" data-result={result}>
          {result === 'canceled' ? t('wf.run.canceled') : t(`room.${result}`)}
        </span>
      )
    const minutes = Math.max(0, Math.floor((now - (v.endedAt ?? now)) / 60_000))
    return <span className="work-state">{minutes ? t('work.doneAgo', { minutes }) : t('work.doneNow')}</span>
  }
  return (
    <span className="work-state">
      {t(`work.state.${v.state}`)}
      {v.state === 'working' && v.startedAt !== undefined && <Elapsed since={v.startedAt} />}
    </span>
  )
}

/** 1초마다 바뀌는 글은 여기서만 다시 그린다. */
function Elapsed({ since }: { since: number }) {
  const { t } = useI18n()
  const s = Math.max(0, Math.floor((useNow(1000) - since) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  return (
    <span className="work-time">
      {' '}
      {h ? t('work.hoursMinutes', { h, m: two(m) }) : t('work.minutesSeconds', { m, s: two(s % 60) })}
    </span>
  )
}

function Body({ body }: { body: WorkBody }) {
  const { t } = useI18n()
  switch (body.kind) {
    case 'ask':
      return (
        <div className="work-say">
          <span>{t('work.ask')}</span>
          {body.text && <code>{body.text}</code>}
        </div>
      )
    case 'browser-ask':
      return (
        <div className="work-say">
          <span>{t('work.browserAsk')}</span>
          <strong>{body.space}</strong>
        </div>
      )
    case 'video':
      return <Video job={body.job} />
    case 'browser':
      return (
        <div className="work-say">
          <small>{t('work.browser')}</small>
          <strong>{body.last?.site ?? t('work.noSite')}</strong>
          {body.last && <span>{action(t, body.last.do)}</span>}
        </div>
      )
    case 'files':
      return <Files files={body.files} more={body.more} />
    case 'text':
      return <p className="work-text">{body.text ?? t('work.starting')}</p>
  }
}

function action(t: Translate, name: string): string {
  if (name === 'goto' || name === 'back' || name === 'reload') return t('work.do.goto')
  if (name === 'click' || name === 'drag' || name === 'select') return t('work.do.click')
  if (name === 'fill' || name === 'press') return t('work.do.fill')
  if (name === 'scroll') return t('work.do.scroll')
  return t('work.do.other')
}

function Files({ files, more }: { files: WorkFile[]; more: number }) {
  const { t } = useI18n()
  return (
    <ul className="work-files">
      {files.map((f) => (
        <li key={f.path}>
          <span title={f.path} data-deleted={f.deleted}>
            {f.path}
          </span>
          {f.deleted && <small>{t('agent.deleted')}</small>}
          <span className="work-add">+{f.added}</span>
          <span className="work-del">−{f.removed}</span>
        </li>
      ))}
      {more > 0 && <li className="work-more">{t('work.moreFiles', { count: more })}</li>}
    </ul>
  )
}

function Video({ job }: { job: VideoJob }) {
  const { t } = useI18n()
  const p = job.status === 'running' && job.progress && job.progress.total > 0 ? job.progress : undefined
  const percent = p ? Math.min(100, Math.floor((p.frame / p.total) * 100)) : 0
  const kind = job.kind === 'split' ? 'split' : job.final ? 'final' : 'review'
  return (
    <div className="work-say">
      <small>{t(`video.kind.${kind}`)}</small>
      <strong className="work-percent">{p ? `${percent}%` : t(`video.status.${job.status}`)}</strong>
      {p && (
        <>
          <span
            className="work-bar"
            role="progressbar"
            aria-label={t('video.progress')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </span>
          <small>{t('work.frames', { frame: p.frame, total: p.total })}</small>
        </>
      )}
    </div>
  )
}
