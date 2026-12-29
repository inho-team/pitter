import { UnityEditView } from './UnityEditView.js'
import type { UnityAction, UnityStudioBridge, UnityStudioResult } from '@pitter/protocol'
import { readScene, readTests } from '@pitter/game-unity/review'
import { Box, Camera, FlaskConical, FolderOpen } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import './game-studio.css'

type Scene = ReturnType<typeof readScene>
type Tests = ReturnType<typeof readTests>

function ImportPanel<T>({
  title,
  icon,
  accept,
  help,
  load,
  children,
}: {
  title: string
  icon: ReactNode
  accept: string
  help: ReactNode
  load(file: File): Promise<T>
  children(value: T): ReactNode
}) {
  const { t } = useI18n()
  const picker = useRef<HTMLInputElement>(null)
  const [entry, setEntry] = useState<{ name: string; value: T }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function open(file: File) {
    setError(false)
    setBusy(true)
    try {
      if (file.size > (accept === '.png' ? 32 : 8) * 1024 ** 2) throw new Error('file_too_large')
      setEntry({ name: file.name, value: await load(file) })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label={title}>
      <div className="game-toolbar">
        {icon}
        <strong>{title}</strong>
        <input
          hidden
          type="file"
          accept={accept}
          ref={picker}
          aria-label={title}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void open(file)
          }}
        />
        <button className="ui-btn small" type="button" disabled={busy} onClick={() => picker.current?.click()}>
          <FolderOpen size={14} />
          {t('studio.editor.openFormat', { format: accept.slice(1).toUpperCase() })}
        </button>
      </div>
      {error && (
        <p role="alert">
          {t('studio.editor.checkTheFileFormatAndSize')} ({accept === '.png' ? 32 : 8} MiB)
        </p>
      )}
      {entry ? (
        <>
          <small>{entry.name}</small>
          {children(entry.value)}
        </>
      ) : (
        <p>{help}</p>
      )}
    </section>
  )
}

function Hierarchy({ scene }: { scene: Scene }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [id, select] = useState<number>()
  const search = query.trim().toLowerCase()
  const matches = scene.rows.filter(
    (row) => !search || [row.name, ...row.components].some((v) => v.toLowerCase().includes(search)),
  )
  const active = matches.find((row) => row.id === id) ?? matches[0]
  return (
    <>
      <div>
        {scene.scene || t('studio.editor.scene')} · {scene.rows.length}
        {scene.playing !== undefined && (scene.playing ? ' · Play Mode' : ' · Edit Mode')}
      </div>
      <input
        className="ui-input small"
        type="search"
        aria-label={t('studio.editor.findObjectOrComponent')}
        placeholder={t('studio.editor.findObjectOrComponent')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="game-tree">
        {matches.map((row) => (
          <button
            type="button"
            key={row.id}
            aria-pressed={row === active}
            style={{ paddingInlineStart: 8 + Math.min(row.depth, 12) * 12 }}
            onClick={() => select(row.id)}
          >
            {row.name || '#' + row.id}
          </button>
        ))}
      </div>
      {active ? (
        <div className="game-inspect">
          <strong>
            {active.name} · #{active.id}
          </strong>
          {active.tint && (
            <div>
              <span style={{ backgroundColor: active.tint, display: 'inline-block', width: 12, height: 12 }} />{' '}
              {active.tint}
            </div>
          )}
          {active.keys?.map((key) => (
            <div key={key}>{key}</div>
          ))}
          {active.components.map((name, i) => (
            <div key={i} className={name === 'Missing' ? 'game-error' : ''}>
              {name}
            </div>
          ))}
        </div>
      ) : (
        <small>{t('studio.editor.noObjectsToDisplay')}</small>
      )}
    </>
  )
}

function Results({ tests }: { tests: Tests }) {
  const { t } = useI18n()
  return (
    <>
      <div className="game-summary">
        <span>
          {t('studio.editor.passed')} {tests.passed}
        </span>
        <span className={tests.failed ? 'game-error' : ''}>
          {t('studio.editor.failed')} {tests.failed}
        </span>
        <span>
          {t('studio.editor.skipped')} {tests.skipped}
        </span>
      </div>
      {tests.failures.map(({ name, message }, i) => (
        <details key={i}>
          <summary>{name || t('studio.editor.failedTest')}</summary>
          <pre>{message}</pre>
        </details>
      ))}
      {tests.failed > tests.failures.length && <small>{t('studio.editor.someFailureDetailsAreUnavailable')}</small>}
    </>
  )
}

async function readCapture(file: File) {
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(12) !== 0x49484452 ||
    header.getUint32(16) > 4096 ||
    header.getUint32(20) > 4096
  )
    throw new Error('invalid_capture')
  const png = file.slice(0, file.size, 'image/png')
  const image = await createImageBitmap(png)
  image.close()
  return png
}

function Capture({ png }: { png: Blob }) {
  const { t } = useI18n()
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const src = URL.createObjectURL(png)
    if (image.current) image.current.src = src
    return () => URL.revokeObjectURL(src)
  }, [png])
  return <img ref={image} alt={t('studio.editor.unityCameraCapture')} />
}

function useUnityBridge() {
  const [bridge, setBridge] = useState(() => window.pitter?.unity)
  useEffect(() => {
    if (bridge) return
    let live = true
    const endpoint = '/api/v1/video/unity'
    void fetch(endpoint)
      .then(async (r) => {
        if (!r.ok || !(await r.json()).available || !live) return
        const invoke: UnityStudioBridge = async (action) => {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          if (!res.ok) throw Error('Unity · ' + res.status)
          return res.json()
        }
        setBridge(() => invoke)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [bridge])
  return bridge
}
export function GameStudio() {
  const bridge = useUnityBridge()
  const { t } = useI18n()
  return (
    <div className="game-studio">
      {bridge && <LiveUnity invoke={bridge} />}
      {bridge && !window.pitter?.unity && <small>{t('studio.editor.selectTheProjectAndApproveOperations')}</small>}
      <div className="game-intro">
        <strong>Unity · {t('studio.editor.localReview')}</strong>
        <span>{t('studio.editor.runPlayModeAndTestsIn')}</span>
      </div>
      <div className="game-grid">
        <ImportPanel
          title={t('studio.editor.hierarchy')}
          icon={<Box size={16} />}
          accept=".json"
          help={t('studio.editor.installPitterEditorbridgeInUnityAnd')}
          load={async (file) => readScene(await file.text())}
        >
          {(scene) => <Hierarchy key={scene.rows[0]?.id} scene={scene} />}
        </ImportPanel>
        <div>
          <ImportPanel
            title={t('studio.editor.gameView')}
            icon={<Camera size={16} />}
            accept=".png"
            help={t('studio.editor.choosePitterStudioCaptureMainCamera')}
            load={readCapture}
          >
            {(png) => <Capture png={png} />}
          </ImportPanel>
          <ImportPanel
            title={t('studio.editor.testResults')}
            icon={<FlaskConical size={16} />}
            accept=".xml"
            help={t('studio.editor.openAnEditModeOrPlay')}
            load={async (file) => readTests(await file.text())}
          >
            {(tests) => <Results tests={tests} />}
          </ImportPanel>
        </div>
      </div>
    </div>
  )
}

function LiveUnity({ invoke }: { invoke: UnityStudioBridge }) {
  const { t } = useI18n()
  const [state, set] = useState<UnityStudioResult>()
  const [scene, setScene] = useState<Scene>()
  const [pending, setPending] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    const snapshot = window.pitter?.unitySnapshot
    if (!snapshot) return
    let version = 0
    const refresh = async () => {
      const request = ++version
      try {
        const result = await snapshot()
        if (version !== request || !result) return
        set(result)
        setScene(result.nodes ? readScene(JSON.stringify(result.nodes)) : undefined)
        fail(false)
      } catch {
        if (version === request) fail(true)
      }
    }
    const unsubscribe = window.pitter?.onUnityChange?.(refresh)
    void refresh()
    return () => {
      ++version
      unsubscribe?.()
    }
  }, [])
  const agent = state?.agent
  const progress = {
    waiting: t('studio.editor.waitingForApproval'),
    running: t('studio.editor.running'),
    done: t('studio.editor.completed'),
    declined: t('studio.editor.declined'),
    failed: t('studio.editor.failedLabel'),
  }
  const commands: Record<Exclude<UnityAction, 'activity'>, string> = {
    choose: t('studio.editor.chooseUnityProject'),
    status: t('studio.editor.checkConnection'),
    enter: t('studio.editor.enterPlayMode'),
    exit: t('studio.editor.exitPlayMode'),
    shot: t('studio.editor.captureCamera'),
    hierarchy: t('studio.editor.readHierarchy'),
    console: t('studio.editor.readConsole'),
    EditMode: t('studio.editor.editModeTests'),
    PlayMode: t('studio.editor.playModeTests'),
  }
  async function request(action: UnityAction) {
    setPending(true)
    fail(false)
    try {
      const reply = await invoke(action)
      if (!reply) return
      if (window.pitter?.unitySnapshot || action === 'choose' || reply.project !== state?.project) {
        setScene(reply.nodes ? readScene(JSON.stringify(reply.nodes)) : undefined)
        set(reply)
        return
      }
      if (reply.nodes) setScene(readScene(JSON.stringify(reply.nodes)))
      if (reply.playing !== undefined || reply.connected === false) setScene(undefined)
      set({
        ...state,
        ...reply,
        ...(reply.playing !== undefined || reply.connected === false ? { image: undefined, logs: undefined } : {}),
      })
    } catch {
      fail(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="game-live">
      <strong>Unity · {state ? state.version : t('studio.editor.editorBridge')}</strong>
      <small>{state?.project}</small>
      <UnityEditView invoke={invoke} local={state?.edit} />
      {agent && (
        <p role="status">
          CLI · {agent.operation} · {progress[agent.status]}
        </p>
      )}
      {state?.dimensions && <small>{state.dimensions.join(' · ').toUpperCase()}</small>}
      {state?.compile && (
        <p>
          {t('studio.editor.compileErrors')} {state.compile.errors} · {t('studio.editor.warnings')}{' '}
          {state.compile.warnings}
        </p>
      )}
      {state?.build && (
        <p>
          {state.build.outputPath} ·{' '}
          {state.build.ok ? t('studio.editor.buildSucceeded') : t('studio.editor.buildFailed')}
        </p>
      )}
      <div className="game-toolbar">
        {(Object.keys(commands) as (keyof typeof commands)[])
          .filter((k) => k === 'choose' || state)
          .map((k) => (
            <button
              className="ui-btn small"
              key={k}
              disabled={pending || agent?.status === 'running' || agent?.status === 'waiting'}
              onClick={() => void request(k)}
            >
              {commands[k]}
            </button>
          ))}
      </div>
      <p>{t('studio.editor.forLiveActionsChoosePitterBridge')}</p>
      {error && <p role="alert">{t('studio.unityFailed')}</p>}
      {pending && <p role="status">{t('studio.editor.waitingForUnity')}</p>}
      {state && <LiveResult state={state} scene={scene} />}
    </section>
  )
}
function LiveResult({ state, scene }: { state: UnityStudioResult; scene: Scene | undefined }) {
  const { t } = useI18n()
  return (
    <>
      {state.connected !== undefined && (
        <p>
          {state.connected ? t('studio.editor.bridgeConnected') : state.detail || t('studio.editor.bridgeDisconnected')}
        </p>
      )}
      {state.playing !== undefined && <strong>{state.playing ? 'Play Mode' : 'Edit Mode'}</strong>}
      {scene && <Hierarchy scene={scene} />}
      {state.image && <img alt={t('studio.editor.unityCameraCapture')} src={state.image} />}
      {state.tests && (
        <>
          <strong>{state.tests.platform}</strong>
          <Results tests={state.tests} />
        </>
      )}
      {state.logs && (
        <details open>
          <summary>
            {t('studio.editor.console')} · {state.logs.length}
          </summary>
          {state.logs.map((entry, i) => (
            <pre key={i}>
              {entry.level} · {entry.message}
            </pre>
          ))}
        </details>
      )}
    </>
  )
}
