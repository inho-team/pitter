import { useEffect, useId, useState } from 'react'
import type { VideoJob, StudioProject, StudioRequest } from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { LayersIcon, UndoIcon } from '../theme/icons.js'
import { ScenePane } from '../scene/ScenePane.js'
import { Monitor } from './Monitor.js'
import { GameStudio } from './GameStudio.js'
import { SceneStrip } from './SceneStrip.js'
import { Inspector } from './Inspector.js'
import { Timeline, clock } from './Timeline.js'
import './studio.css'

type Props = { store: PitterStore; active: boolean; pick?: { id: string } | undefined }
const folder = (path: string) => path.split(/[\\/]/).at(-2) || path
const expandLabel = (wide: boolean, ko: boolean) => (wide ? (ko ? '축소' : 'Restore') : ko ? '넓게 보기' : 'Expand')
export function Studio({ store, active, pick }: Props) {
  const { lang, t } = useI18n()
  const ko = lang === 'ko'
  const [pathOpen, setPathOpen] = useState(false)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    if (!wide || !active) return
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setWide(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [wide, active])
  const modes = { video: ko ? '영상' : 'Video', scene: '3D', game: ko ? '게임' : 'Game' }
  const [mode, setMode] = useState<keyof typeof modes>('video')
  const jobs = usePitter(store, (s) => s.videoJobs)
  const paths = useRecent(store, active && mode === 'video', jobs)
  const [path, setPath] = useState('')
  const [project, setProject] = useState<StudioProject>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [at, setAt] = useState(0)
  const [render, setRender] = useState<{ id: string; revision: string }>()
  const job = jobs.find(
    (j) => j.id === render?.id && render.revision === project?.revision && j.episode === project?.episode,
  )
  const visible = active && mode === 'video'
  const api = store.client.video
  const chosen = jobs.find((j) => j.id === pick?.id)?.episode
  const [previous, setPrevious] = useState<{ id: string }>()
  if (chosen && pick && previous !== pick) {
    setPrevious(pick)
    setMode('video')
    setPath(chosen)
    setBusy(true)
    setError('')
  }
  useEffect(() => {
    if (!chosen || !pick) return
    let live = true
    void api
      .studio({ action: 'open', episode: chosen })
      .then(
        ({ project: next }) => {
          if (live && next) {
            setProject(next)
            setPath(next.episode)
            setAt(0)
            setRender(undefined)
          }
        },
        () => {
          if (live) setError(t('studio.openFailed'))
        },
      )
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [chosen, pick, api, t])
  async function run(q: StudioRequest) {
    setBusy(true)
    setError('')
    try {
      const { project: p } = await api.studio(q)
      if (p) {
        if (q.action === 'open') {
          setPathOpen(false)
          setPath(p.episode)
          setAt(0)
          setRender(undefined)
        } else setAt((v) => afterEdit(p, q, v))
        setProject(p)
      }
    } catch {
      setError(t(q.action === 'open' ? 'studio.openFailed' : 'studio.editFailed'))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!visible || !project || busy) return
    let cancelled = false,
      waiting = false
    const timer = setInterval(async () => {
      if (waiting) return
      waiting = true
      try {
        const r = await api.studio({ action: 'poll', episode: project.episode, since: project.seq })
        if (!cancelled && r.project) {
          setProject(r.project)
          setAt((v) => Math.min(v, r.project!.totalSecs))
        }
      } catch {
        if (!cancelled) setError(t('studio.syncFailed'))
      } finally {
        waiting = false
      }
    }, 650)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [visible, api, project, busy, t])
  async function start(p: StudioProject) {
    setBusy(true)
    setError('')
    try {
      const j = await store.startVideo({ kind: 'render', episode: p.episode, draft: p.draft })
      setRender({ id: j.id, revision: p.revision })
    } catch {
      setError(t('studio.renderFailed'))
    } finally {
      setBusy(false)
    }
  }
  const p = project
  const form = <EpisodeForm paths={paths} path={path} setPath={setPath} busy={busy} run={run} />
  return (
    <section data-path-open={pathOpen} data-wide={wide && active} className="studio" aria-label={t('studio.title')}>
      <header className="st-toolbar">
        <strong>
          <LayersIcon size={17} /> Studio
        </strong>
        {(Object.keys(modes) as (keyof typeof modes)[]).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
            {modes[m]}
          </button>
        ))}
        {mode === 'video' && p && form}
        <button className="st-jobs" onClick={() => store.openView('videos', t('video.title'), job?.id)}>
          {ko ? '렌더 목록' : 'Renders'}
        </button>
        <button aria-pressed={wide} onClick={() => setWide(!wide)}>
          {expandLabel(wide, ko)}
        </button>
      </header>
      {mode === 'game' && <GameStudio />}
      {mode === 'scene' && (
        <ScenePane store={store} active={active} tab={{ kind: 'scene', id: 'studio-scenes', title: '3D' }} />
      )}
      {mode === 'video' && (
        <>
          {error && (
            <div className="st-error" role="alert">
              {error}
              <button onClick={() => setError('')}>×</button>
            </div>
          )}
          {p ? (
            <EditView
              key={p.episode}
              pathOpen={pathOpen}
              togglePath={() => setPathOpen(!pathOpen)}
              store={store}
              p={p}
              at={at}
              setAt={setAt}
              visible={visible}
              busy={busy}
              run={run}
              job={job}
              start={start}
            />
          ) : (
            <Launch
              form={form}
              paths={paths}
              busy={busy}
              open={(x) => {
                setPath(x)
                void run({ action: 'open', episode: x })
              }}
            />
          )}
        </>
      )}
    </section>
  )
}

function afterEdit(p: StudioProject, q: StudioRequest, at: number) {
  const change = p.history[0]
  if (
    change?.edit.field === 'order' &&
    (q.action === 'move' || q.action === 'undo' || (q.action === 'review' && q.accept))
  ) {
    const index = q.action === 'undo' ? change.edit.index : Number(change.edit.value)
    return p.scenes[index]?.start ?? 0
  }
  return Math.min(at, p.totalSecs)
}
function useRecent(store: PitterStore, active: boolean, jobs: VideoJob[]) {
  const [recent, setRecent] = useState<string[]>([])
  useEffect(() => {
    if (!active) return
    let live = true
    void store.client.video.studio({ action: 'recent' }).then(
      (r) => {
        if (live) setRecent(r.recent ?? [])
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [active, store])
  return [...new Set([...recent, ...jobs.map((j) => j.episode)])].slice(0, 20)
}
function EpisodeForm({
  paths,
  path,
  setPath,
  busy,
  run,
}: {
  paths: string[]
  path: string
  setPath: (path: string) => void
  busy: boolean
  run: (q: StudioRequest) => void
}) {
  const ko = useI18n().lang === 'ko'
  const list = useId()
  return (
    <form
      className="st-path"
      onSubmit={(e) => {
        e.preventDefault()
        void run({ action: 'open', episode: path.trim() })
      }}
    >
      <datalist id={list}>
        {paths.map((x) => (
          <option key={x} value={x}>
            {folder(x)}
          </option>
        ))}
      </datalist>
      <input
        list={list}
        aria-label={ko ? '프로젝트 경로' : 'Episode path'}
        placeholder="/…/episode.json"
        value={path}
        onChange={(e) => setPath(e.target.value)}
      />
      <button className="st-primary" disabled={!path.trim() || busy}>
        {busy ? '…' : ko ? '열기' : 'Open'}
      </button>
    </form>
  )
}
function Launch({
  form,
  paths,
  busy,
  open,
}: {
  form: React.ReactNode
  paths: string[]
  busy: boolean
  open: (path: string) => void
}) {
  const ko = useI18n().lang === 'ko'
  return (
    <div className="st-launch">
      <div className="st-reel" aria-hidden="true">
        {[2, 4, 3, 5, 4, 2].map((n, i) => (
          <i key={i} style={{ flex: n }} />
        ))}
      </div>
      <h2>{ko ? '영상 프로젝트 열기' : 'Open a video project'}</h2>
      <p>
        {ko
          ? 'Pitter 서버에 있는 episode.json의 전체 경로를 입력하세요.'
          : 'Enter the full path to episode.json on the Pitter server.'}
      </p>
      {form}
      {!!paths.length && <h3>{ko ? '최근 프로젝트' : 'Recent projects'}</h3>}
      {paths.map((x) => (
        <button
          className="st-recent"
          key={x}
          disabled={busy}
          onClick={() => {
            open(x)
          }}
        >
          <b>{folder(x)}</b>
          <small>{x}</small>
        </button>
      ))}
    </div>
  )
}
type EditProps = {
  pathOpen: boolean
  togglePath: () => void
  store: PitterStore
  p: StudioProject
  at: number
  setAt: (time: number) => void
  visible: boolean
  busy: boolean
  run: (q: StudioRequest) => void
  job: VideoJob | undefined
  start: (p: StudioProject) => void
}
function EditView(props: EditProps) {
  const { store, p, setAt, visible, busy, run, job } = props
  const [compare, setCompare] = useState<string>()
  const [actor, watch] = useState<string>()
  const following = p.cursors?.find((c) => c.actor === actor)
  const proposal = following?.proposalId ?? p.pending.find((x) => x.id === compare)?.id
  const seek = (t: number) => {
    watch(undefined)
    setAt(t)
  }
  if (actor && !following) watch(undefined)
  const at = following?.at ?? props.at
  const si = Math.max(
    0,
    p.scenes.findLastIndex((s) => s.start <= at),
  )
  const li = p.lines.findIndex((l) => l.start <= at && at < l.end)
  return (
    <>
      <ProjectBar {...props} />
      <div className="st-edit">
        <SceneStrip p={p} store={store} active={visible} selected={si} seek={seek} />
        <Monitor
          store={store}
          active={visible}
          project={p}
          at={at}
          seek={seek}
          proposal={proposal}
          following={following}
          stop={() => seek(at)}
          output={!following && !proposal && job?.status === 'done' ? job : undefined}
        />
        <Inspector
          proposal={proposal}
          preview={(id) => {
            if (id === proposal) seek(at)
            else watch(undefined)
            setCompare(id === proposal ? undefined : id)
          }}
          key={p.episode}
          project={p}
          scene={si}
          line={li}
          busy={busy}
          run={run}
          seek={seek}
        />
      </div>
      <Timeline
        following={following}
        follow={(c) => {
          setCompare(undefined)
          if (actor === c.actor) seek(at)
          else watch(c.actor)
        }}
        busy={busy}
        move={(from, to) => run({ action: 'move', episode: p.episode, revision: p.revision, from, to })}
        project={p}
        at={at}
        seek={seek}
      />
    </>
  )
}
function ProjectBar({ pathOpen, togglePath, p, job, run, busy, start }: EditProps) {
  const { lang, t } = useI18n()
  const ko = lang === 'ko'
  const rendering = job?.status === 'running' || job?.status === 'queued'
  const base = { episode: p.episode, revision: p.revision }
  return (
    <>
      <div className="st-top">
        <button
          className="st-switch"
          aria-expanded={pathOpen}
          onClick={togglePath}
          title={ko ? '프로젝트 변경' : 'Switch project'}
        >
          {folder(p.episode)} ▾
        </button>
        <b title={p.episode}>{folder(p.episode)}</b>
        <span>
          {p.fps} fps · {clock(p.totalSecs)}
        </span>
        {p.draft && <em>{ko ? '누락된 녹음은 무음으로 재생됩니다.' : 'Missing recordings play as silence.'}</em>}
        <button
          disabled={busy || !p.canUndo || !!p.pending.length}
          onClick={() => void run({ action: 'undo', ...base })}
        >
          <UndoIcon size={14} />
          {ko ? '실행 취소' : 'Undo'}
        </button>
        <button className="st-primary" disabled={busy || rendering} onClick={() => void start(p)}>
          {rendering
            ? job.progress
              ? Math.floor((100 * job.progress.frame) / job.progress.total) + '%'
              : t(`video.status.${job.status}`)
            : ko
              ? '검토본 렌더'
              : 'Render preview'}
        </button>
      </div>
      {job?.error && (
        <div role="alert" className="st-error">
          {t('studio.renderFailed')}
        </div>
      )}
    </>
  )
}
