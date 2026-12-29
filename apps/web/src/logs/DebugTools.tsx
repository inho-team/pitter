import type { DebugReply } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { usePitter, type PitterStore, type LogTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ProjectRuns } from './ProjectRuns.js'
import type { DebugApi } from './debug-types.js'
import './debug.css'

type Mode = 'logs' | 'runs' | 'network'
type Props = {
  store: PitterStore
  debug: DebugApi
  active: boolean
  tab: LogTab
  children: (active: boolean) => ReactNode
}

export function DebugTools({ store, debug, active, tab, children }: Props) {
  const { t } = useI18n()
  const [mode, setMode] = useState<Mode>('logs')
  const { projects, project, pages, page, setChoice, setTarget } = useTargets(store, tab)
  return (
    <div className="log-pane debug-tools">
      <div className="log-bar">
        {(['logs', 'runs', 'network'] as const).map((m) => (
          <button key={m} className="ui-btn small" aria-pressed={m === mode} onClick={() => setMode(m)}>
            {t(`debug.${m}`)}
          </button>
        ))}
        {mode === 'runs' && project && (
          <select
            className="ui-input small inline"
            value={project}
            aria-label={t('debug.project')}
            onChange={(e) => setChoice(e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        )}
        {mode === 'network' && page && (
          <select
            className="ui-input small inline"
            value={page}
            aria-label={t('debug.page')}
            onChange={(e) => setTarget(e.target.value)}
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || p.url}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="log-pane" hidden={mode !== 'logs'}>
        {children(active && mode === 'logs')}
      </div>
      <div className="log-pane" hidden={mode !== 'runs'}>
        {project ? (
          <ProjectRuns key={project} project={project} store={store} debug={debug} active={active && mode === 'runs'} />
        ) : (
          <div className="log-foot">{t('debug.noProject')}</div>
        )}
      </div>
      {mode === 'network' &&
        (page ? (
          <Network key={page} page={page} debug={debug} active={active} />
        ) : (
          <div className="log-foot">{t('debug.noPage')}</div>
        ))}
    </div>
  )
}

export function Network({ page, debug, active }: { page: string; debug: DebugApi; active: boolean }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText("pitter debug network '" + page.replaceAll("'", "'\\''") + "' read")
      setCopied(true)
    } catch {
      setFailed(true)
    }
  }
  const [data, setData] = useState<DebugReply>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (!active || busy) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const next = await debug({ op: 'network', page, action: 'read' })
        if (stale) return
        setData((old) => {
          const keepStoppedSnapshot = !next.active && !next.network?.length && old?.active === false
          return keepStoppedSnapshot ? old : next
        })
        timer = setTimeout(read, next.active ? 1000 : 4000)
      } catch {
        if (!stale) setFailed(true)
      }
    }
    void read()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [active, busy, debug, page, refresh])
  async function toggle() {
    setBusy(true)
    setFailed(false)
    try {
      setData(await debug({ op: 'network', page, action: data?.active ? 'stop' : 'start' }))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="log-bar">
        <button className="ui-btn small" disabled={busy || !data} onClick={() => void toggle()}>
          {t(data?.active ? 'debug.finish' : 'debug.record')}
        </button>
        <button
          className="ui-btn small"
          disabled={busy}
          onClick={() => {
            setFailed(false)
            setRefresh((n) => n + 1)
          }}
        >
          {t('debug.refresh')}
        </button>
        <button className="ui-btn small" onClick={() => void copy()}>
          {t(copied ? 'debug.copied' : 'debug.copy')}
        </button>
        {failed && <span role="alert">{t('debug.failed')}</span>}
        {!data?.network?.length && data?.active && t('debug.waitNetwork')}
      </div>
      <div className="log-lines">
        <table>
          <thead>
            <tr>
              {(['method', 'origin', 'result', 'duration', 'trace'] as const).map((k) => (
                <th key={k}>{t(`debug.${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data?.network?.map((r, i) => (
              <tr key={i}>
                <td>{r.method}</td>
                <td>{r.origin}</td>
                <td>{r.status || t('debug.noReply')}</td>
                <td>{Math.round(r.durationMs)} ms</td>
                <td>{r.traceId}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function useTargets(store: PitterStore, tab: LogTab) {
  const host = usePitter(store, (s) => s.hosts.find((h) => h.isLocal && h.state === 'connected')?.id)
  const trees = usePitter(store, (s) => s.trees)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const projects = (host ? (trees[host] ?? []) : [])
    .filter((r) => r.kind !== 'krill')
    .flatMap((r) => r.worktrees.map((w) => ({ id: w.id, label: r.name + ' / ' + w.displayName })))
  const pages = Object.values(usePitter(store, (s) => s.browserPages))
  const [choice, setChoice] = useState('')
  const [target, setTarget] = useState('')
  const project =
    projects.find((p) => p.id === choice)?.id ??
    projects.find((p) => selected?.hostId === host && p.id === selected?.worktreeId)?.id ??
    projects[0]?.id
  const page =
    pages.find((p) => p.id === target)?.id ??
    pages.find((p) => tab.source.kind === 'page' && tab.source.pageId === p.id)?.id ??
    pages[0]?.id
  return { projects, project, pages, page, setChoice, setTarget }
}
