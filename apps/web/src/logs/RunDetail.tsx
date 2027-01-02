import type { DebugRun, DebugBreakpoint, DebugAction, DebugLine, DebugReply, DebugProfile } from '@pitter/protocol'
import { useEffect, useState, useRef } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import type { RunProps, Start, DebugApi } from './debug-types.js'

type Detail = RunProps & {
  initial: DebugRun
  runs: DebugRun[]
  profiles: DebugProfile[]
  pick: (id: string) => void
  start: Start
  busy: boolean
  refresh: number
}

function useRead({ initial, project, debug, active, refresh }: Detail) {
  const id = initial.id
  const [run, setRun] = useState(initial)
  const [lines, setLines] = useState<DebugLine[]>([])
  const [gap, setGap] = useState(false)
  const [failed, setFailed] = useState(false)
  const [working, setWorking] = useState(false)
  const [rejected, setRejected] = useState(false)
  const cursor = useRef(0)
  useEffect(() => {
    if (!active || working) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const data = await debug({ op: 'read', project, id, after: cursor.current })
        if (stale) return
        if (!data.run) throw new Error()
        setFailed(false)
        setRun(data.run)
        const batch = data.lines ?? []
        if (data.gap || (batch.at(-1)?.seq ?? 0) > 1500) setGap(true)
        if (batch.length) {
          cursor.current = batch.at(-1)!.seq
          setLines((old) => old.concat(batch).slice(-1500))
        }
        if (data.run.phase !== 'ended' || batch.length) timer = setTimeout(read, 650)
      } catch {
        if (!stale) setFailed(true)
      }
    }
    void read()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [active, working, project, id, debug, refresh])
  async function control(action: DebugAction | 'stop') {
    setWorking(true)
    setRejected(false)
    try {
      await debug({ op: 'control', project, id, generation: run.generation, action })
    } catch {
      setRejected(true)
    } finally {
      setWorking(false)
    }
  }
  return { run, lines, gap, failed: failed || rejected, working, control }
}

export function RunDetail(props: Detail) {
  const { store, debug, pick, runs, busy, start, profiles } = props
  const { t, lang } = useI18n()
  const { run, lines, gap, failed, working, control } = useRead(props)
  const [query, setQuery] = useState('')
  const [errors, setErrors] = useState(false)
  const [focus, select] = useState<{ generation: number; index: number; point: DebugBreakpoint }>()
  const current = focus?.generation === run.generation ? focus : undefined
  const index = current?.index ?? 0
  const point = current?.point ?? run.frames[0]
  const parent = runs.find((r) => r.id === run.parent)
  const profile = profiles.find((p) => p.id === run.profile.id)
  const shown = lines.filter(
    (l) => (!errors || l.channel === 'stderr') && l.text.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const [draftError, setDraftError] = useState(false)
  return (
    <>
      <div className="log-bar">
        <select
          className="ui-input small inline"
          aria-label={t('debug.history')}
          value={run.id}
          onChange={(e) => pick(e.target.value)}
        >
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              {describe(r.id === run.id ? run : r, t, lang)}
            </option>
          ))}
        </select>
        {parent && (
          <button className="ui-btn small" onClick={() => pick(parent.id)}>
            {t('debug.previous')} · {describe(parent, t, lang)}
          </button>
        )}
        <Controls run={run} control={control} busy={working} />
        {run.phase === 'ended' && profile && (
          <button className="ui-btn small" disabled={busy} onClick={() => start(profile, run.breakpoint, run.id)}>
            {t('debug.retry')}
          </button>
        )}
        <button
          className="ui-btn small"
          onClick={() => setDraftError(!store.draftAssistant(evidence(run, shown, point, index, t, lang)))}
        >
          {t('debug.ask')}
        </button>
      </div>
      {(failed || draftError) && (
        <div className="log-error" role="alert">
          {t('debug.failed')}
        </div>
      )}
      {point && (
        <div className="debug-inspect">
          {run.frames.length > 0 && (
            <aside>
              {run.frames.map((f, i) => (
                <button
                  key={i}
                  aria-pressed={i === index}
                  onClick={() => select({ generation: run.generation, point: f, index: i })}
                >
                  {f.name} · {f.file}:{f.line}
                </button>
              ))}
              {run.frames[index] && (
                <dl>
                  {Object.entries(run.frames[index].locals).map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </aside>
          )}
          <Source
            key={JSON.stringify([point.file, point.line, props.refresh])}
            debug={debug}
            run={run}
            point={point}
            refresh={props.refresh}
          />
        </div>
      )}
      <div className="log-bar">
        <input
          type="search"
          className="ui-input small inline"
          placeholder={t('logs.find')}
          aria-label={t('logs.find')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="ui-btn small" aria-pressed={errors} onClick={() => setErrors(!errors)}>
          {t('debug.stderr')}
        </button>
        {gap && t('debug.gap')}
      </div>
      <Output
        shown={shown}
        empty={t(lines.length ? 'logs.noMatch' : 'logs.empty.app')}
        open={(point) => select({ generation: run.generation, point, index: -1 })}
      />
    </>
  )
}

function Output({ shown, empty, open }: { shown: DebugLine[]; empty: string; open: (point: DebugBreakpoint) => void }) {
  const { lang } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const last = shown.at(-1)?.seq
  useEffect(() => {
    if (follow.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [last])
  return (
    <div
      className="log-lines"
      ref={ref}
      role="log"
      aria-live="off"
      onScroll={(e) => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 24
      }}
    >
      {shown.map((l) => (
        <div className="log-line" data-level={l.channel === 'stderr' ? 'error' : 'info'} key={l.seq}>
          <time>{new Date(l.at).toLocaleTimeString(lang)}</time>
          <span className="log-text">
            {l.text}{' '}
            {l.location && (
              <button onClick={() => open(l.location!)}>
                {l.location.file}:{l.location.line}
              </button>
            )}
          </span>
        </div>
      ))}
      {!shown.length && <div className="log-line">{empty}</div>}
    </div>
  )
}

function Source({
  debug,
  run,
  point,
  refresh,
}: {
  debug: DebugApi
  run: DebugRun
  point: DebugBreakpoint
  refresh: number
}) {
  const { t } = useI18n()
  const [source, setSource] = useState<DebugReply['source'] | null>()
  const { file, line } = point
  const { id, project } = run
  useEffect(() => {
    let stale = false
    debug({ op: 'source', id, project, file, line }).then(
      (r) => {
        if (!stale) setSource(r.source ?? null)
      },
      () => {
        if (!stale) setSource(null)
      },
    )
    return () => {
      stale = true
    }
  }, [debug, id, project, file, line, refresh])
  const mark = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (source) mark.current?.scrollIntoView?.({ block: 'nearest' })
  }, [source])
  return (
    <section>
      <strong>
        {file}:{line}
      </strong>
      {source === null && <p role="alert">{t('debug.failed')}</p>}
      {source?.lines.map((text, i) => (
        <div key={i} ref={source.first + i === line ? mark : null} aria-current={source.first + i === line}>
          <span>{source.first + i}</span>
          {text}
        </div>
      ))}
    </section>
  )
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
function evidence(
  run: DebugRun,
  shown: DebugLine[],
  point: DebugBreakpoint | undefined,
  index: number,
  t: Translate,
  lang: string,
) {
  const args = quote(run.project) + ' ' + quote(run.id)
  const frame = run.frames[index]
  return [
    t('debug.question'),
    describe(run, t, lang),
    'pitter debug read ' + args,
    point && 'pitter debug source ' + args + ' ' + quote(point.file) + ' ' + point.line,
    t('debug.untrusted'),
    frame && frame.name,
    ...Object.entries(frame?.locals ?? {})
      .slice(0, 12)
      .map(([k, v]) => k + ' = ' + v.slice(0, 160)),
    ...shown.slice(-12).map((l) => l.text.slice(0, 300)),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 6000)
}

export function describe(run: DebugRun, t: Translate, lang: string) {
  const status =
    run.phase === 'ended'
      ? run.code === 0
        ? t('debug.passed')
        : run.code == null
          ? t('debug.stopped')
          : t('debug.failedExit', { code: run.code })
      : t(`debug.${run.phase}`)
  return [run.profile.label, new Date(run.startedAt).toLocaleString(lang), status].join(' · ')
}

export function Controls({
  run,
  control,
  busy,
}: {
  run: DebugRun
  control: (a: DebugAction | 'stop') => void
  busy: boolean
}) {
  const { t } = useI18n()
  const actions: (DebugAction | 'stop')[] = []
  if (run.phase === 'paused') actions.push('continue', 'next', 'in', 'out')
  if (run.phase === 'running' && run.profile.kind !== 'script') actions.push('pause')
  if (run.phase !== 'ended') actions.push('stop')
  return (
    <>
      {actions.map((a) => (
        <button key={a} className="ui-btn small" disabled={busy} onClick={() => control(a)}>
          {t(`debug.${a}`)}
        </button>
      ))}
    </>
  )
}
