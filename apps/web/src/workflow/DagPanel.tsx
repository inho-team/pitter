import { errorMessage } from '../api/api-failure.js'
import { useState } from 'react'
import {
  DagPlan,
  dagWaves,
  MAX_DAG_TASKS,
  type DagAction,
  type DagRun,
  type AgentSummary,
  type SessionBinding,
  type WorkflowTask,
  type DagTaskInput,
  type ChannelRef,
} from '@pitter/protocol'
import { useI18n, serverText } from '../i18n/index.js'
import { BadgePill, STEP_BADGE, RUN_BADGE } from './kinds.js'
import './dag.css'

// Only translate diagnostic lines inserted by the server. Leave paths and diff hunks intact.
function evidenceText(diff: string) {
  return diff
    .split('\n')
    .map((line) =>
      ['Binary or too large', 'Some reported changes are unavailable.', 'Git evidence unavailable.'].includes(line)
        ? serverText(line)
        : line,
    )
    .join('\n')
}
export type DagControls = {
  agents: Record<string, AgentSummary[]>
  plan(id: string, brief: string): Promise<string | undefined>
  act(id: string, cmd: DagAction): Promise<unknown>
  open(s: SessionBinding): void
}
type Props = {
  controls: DagControls
  workflowId: string
  run: DagRun | undefined
  spaces: (ChannelRef & { label: string })[]
  close(): void
  select(id: string): void
}

export function DagPanel({ controls, workflowId, run, spaces, close, select }: Props) {
  const { t } = useI18n()
  const [brief, setBrief] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const act = (cmd: DagAction) => void submit(() => controls.act(run!.id, cmd))
  return (
    <section className="dag">
      <header>
        <strong>
          {t('dag.new')} {run && '#' + run.number}
        </strong>
        {run && <span>{t(`dag.${run.phase}`)}</span>}
        <button onClick={close}>{t('dag.back')}</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!run ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit(async () => {
              const id = await controls.plan(workflowId, brief)
              if (id) select(id)
            })
          }}
        >
          <textarea
            required
            maxLength={12000}
            aria-label={t('dag.brief')}
            placeholder={t('dag.brief')}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
          />
          <button disabled={busy || !brief.trim()}>{t('dag.plan')}</button>
        </form>
      ) : (
        <>
          <p>{run.brief}</p>
          {run.phase === 'paused' && (
            <button disabled={busy} onClick={() => act({ action: 'resume' })}>
              {t('dag.resume')}
            </button>
          )}
          {run.phase === 'draft' ? (
            <Draft run={run} spaces={spaces} act={act} busy={busy} />
          ) : (
            !!run.tasks.length && <Tasks run={run} controls={controls} act={act} busy={busy} />
          )}
        </>
      )}
    </section>
  )
}

type Actions = { run: DagRun; busy: boolean; act(cmd: DagAction): void }
function Draft({ run, spaces, busy, act }: Actions & Pick<Props, 'spaces'>) {
  const { t } = useI18n()
  const [tasks, set] = useState<DagTaskInput[]>(() =>
    run.tasks.map(({ id, title, prompt, dependsOn }) => ({ id, title, prompt, dependsOn })),
  )
  const [space, setSpace] = useState<ChannelRef | undefined>(run.space)
  const [targets, setTargets] = useState(new Map<string, ChannelRef>())
  const overrides = tasks.flatMap(({ id }) => {
    const space = targets.get(id)
    return space ? [{ taskId: id, space }] : []
  })
  const valid = DagPlan.safeParse(tasks).success
  const update = (i: number, patch: Partial<DagTaskInput>) =>
    set(tasks.map((x, j) => (i === j ? { ...x, ...patch } : x)))
  const add = () => {
    let n = 1
    while (targets.has('T' + n) || tasks.some((x) => x.id === 'T' + n)) n++
    set([...tasks, { id: 'T' + n, title: '', prompt: '', dependsOn: [] }])
  }
  return (
    <>
      <header>
        <label>
          {t('dag.space')}{' '}
          <select
            value={spaces.findIndex((s) => s.hostId === space?.hostId && s.worktreeId === space?.worktreeId)}
            onChange={(e) => {
              const s = spaces[Number(e.target.value)]
              setSpace(s && { hostId: s.hostId, worktreeId: s.worktreeId })
            }}
          >
            <option value={-1} disabled>
              {space?.worktreeId ?? t('dag.space')}
            </option>
            {spaces.map((s, i) => (
              <option key={i} value={i}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button disabled={tasks.length >= MAX_DAG_TASKS} onClick={add}>
          {t('wf.addTask')}
        </button>
        <button
          disabled={busy || !valid || !space}
          onClick={() => act({ action: 'start', tasks, space, ...(overrides.length ? { overrides } : {}) })}
        >
          {t('dag.start')}
        </button>
      </header>
      {!valid && <p role="alert">{t('dag.invalid')}</p>}
      {valid && (
        <Graph tasks={tasks} waves={dagWaves(tasks)} select={(id) => document.getElementById('dag-' + id)?.focus()} />
      )}
      {tasks.map((x, i) => (
        <fieldset key={x.id}>
          <legend>{x.id}</legend>
          <input
            id={'dag-' + x.id}
            aria-label={t('dag.title')}
            value={x.title}
            maxLength={160}
            onChange={(e) => update(i, { title: e.target.value })}
          />
          <button
            disabled={tasks.length === 1}
            onClick={() =>
              set(
                tasks.filter((y) => y !== x).map((y) => ({ ...y, dependsOn: y.dependsOn.filter((id) => id !== x.id) })),
              )
            }
          >
            {t('dag.remove')}
          </button>
          <textarea
            aria-label={t('dag.prompt')}
            maxLength={6000}
            value={x.prompt}
            onChange={(e) => update(i, { prompt: e.target.value })}
          />
          {!!spaces.length && (
            <label>
              {t('dag.space')}{' '}
              <select
                value={spaces.findIndex(
                  (s) => s.hostId === targets.get(x.id)?.hostId && s.worktreeId === targets.get(x.id)?.worktreeId,
                )}
                onChange={(e) => {
                  const s = spaces[Number(e.target.value)]
                  const next = new Map(targets)
                  if (s) next.set(x.id, { hostId: s.hostId, worktreeId: s.worktreeId })
                  else next.delete(x.id)
                  setTargets(next)
                }}
              >
                <option value={-1}>{t('dag.default')}</option>
                {spaces.map((s, j) => (
                  <option key={j} value={j}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {t('dag.parents')}{' '}
          {tasks
            .filter((y) => y !== x)
            .map((y) => (
              <label key={y.id} title={y.title}>
                <input
                  type="checkbox"
                  checked={x.dependsOn.includes(y.id)}
                  onChange={(e) =>
                    update(i, {
                      dependsOn: e.target.checked ? [...x.dependsOn, y.id] : x.dependsOn.filter((id) => id !== y.id),
                    })
                  }
                />
                {y.id}
              </label>
            ))}
        </fieldset>
      ))}
    </>
  )
}

function State({ task }: { task: WorkflowTask }) {
  const { t } = useI18n()
  const s = task.state
  const badge = s === 'working' ? RUN_BADGE.running : s === 'stopped' ? RUN_BADGE.canceled : STEP_BADGE[s]
  return <BadgePill badge={badge} label={t(`dag.${s}`)} />
}

function Graph({ tasks, waves, select }: { tasks: DagTaskInput[]; waves: string[][]; select(id: string): void }) {
  const positions = new Map(waves.flatMap((ids, i) => ids.map((id, j) => [id, { x: i * 240, y: j * 84 }] as const)))
  return (
    <div className="dag-scroll">
      <div
        style={{
          position: 'relative',
          width: waves.length * 240,
          height: Math.max(...waves.map((w) => w.length)) * 84,
        }}
      >
        <svg width="100%" height="100%" aria-hidden>
          {tasks.flatMap((x) =>
            x.dependsOn.map((parent) => {
              const a = positions.get(parent)!,
                b = positions.get(x.id)!
              const y = a.y + 32,
                v = b.y + 32
              const path =
                b.x - a.x > 240
                  ? `H${a.x + 214} V${a.y + 74} H${b.x - 18} V${v} H${b.x}`
                  : `C${a.x + 230} ${y}, ${b.x - 30} ${v}, ${b.x} ${v}`
              return (
                <path
                  key={parent + ':' + x.id}
                  d={`M${a.x + 196} ${y} ${path} m-6 -4 l6 4 -6 4`}
                  stroke="var(--accent)"
                  fill="none"
                  strokeWidth="1.5"
                />
              )
            }),
          )}
        </svg>
        {tasks.map((x) => {
          const { x: left, y: top } = positions.get(x.id)!
          return (
            <button className="dag-node" key={x.id} style={{ left, top }} title={x.title} onClick={() => select(x.id)}>
              {'state' in x && <State task={x as WorkflowTask} />} {x.id}
              <strong>{x.title}</strong>
            </button>
          )
        })}
      </div>
    </div>
  )
}
function Tasks({ run, controls, act, busy }: Actions & Pick<Props, 'controls'>) {
  const { t } = useI18n()
  const [id, select] = useState(run.tasks[0]!.id)
  const task = run.tasks.find((x) => x.id === id) ?? run.tasks[0]!
  const { hostId, worktreeId, sessionId, state } = task
  const live = run.phase === 'tasks' || run.phase === 'paused'
  return (
    <>
      <Graph tasks={run.tasks} waves={run.waves} select={select} />
      {run.tasks
        .filter((x) => x.state === 'working')
        .map((x) => {
          const a = controls.agents[x.hostId!]?.find((s) => s.sessionId === x.sessionId)
          return (
            <p key={x.id} role="status">
              <b>{x.title}</b> · {a?.status === 'attention' && t('agent.status.attention') + ' · '}
              {a?.lastMessage || a?.title || t('dag.working')}
            </p>
          )
        })}
      <div className="dag-detail">
        <nav>
          {run.tasks.map((x) => (
            <button key={x.id} aria-pressed={task === x} onClick={() => select(x.id)}>
              <State task={x} /> {x.title}
            </button>
          ))}
        </nav>
        <article>
          <h3>{task.title}</h3>
          <p>
            {t('dag.parents')} {task.dependsOn.join(', ') || '—'}
          </p>
          {hostId && worktreeId && sessionId && (
            <button onClick={() => controls.open({ hostId, worktreeId, sessionId })}>{t('dag.open')}</button>
          )}
          {live && state === 'working' && (
            <button disabled={busy} onClick={() => act({ action: 'stop', taskId: id })}>
              {t('dag.stop')}
            </button>
          )}
          {live && (state === 'failed' || state === 'stopped') && (
            <button disabled={busy} onClick={() => act({ action: 'retry', taskId: id })}>
              {t('dag.retry')}
            </button>
          )}
          {live && state !== 'done' && state !== 'skipped' && (
            <button disabled={busy} onClick={() => act({ action: 'skip', taskId: id })}>
              {t('dag.skip')}
            </button>
          )}
          {task.worktreeId && <p>{task.worktreeId}</p>}
          {task.retryReason && (
            <p>
              {t('dag.retry')} · {serverText(task.retryReason)}
            </p>
          )}
          <p>{task.prompt}</p>
          {task.error && <p role="alert">{serverText(task.error)}</p>}
          {task.summary && <p>{task.summary}</p>}
          {task.diff && (
            <details>
              <summary>Git diff</summary>
              <pre style={{ whiteSpace: 'pre-wrap' }}>{evidenceText(task.diff)}</pre>
            </details>
          )}
        </article>
      </div>
    </>
  )
}
