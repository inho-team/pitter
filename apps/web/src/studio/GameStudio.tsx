import { UnityEditView } from './UnityEditView.js'
import type { UnityAction, UnityStudioBridge, UnityStudioResult } from '@pitter/protocol'
import { readScene, readTests } from '@pitter/game-unity/review'
import { Box, Camera, FlaskConical, FolderOpen } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import './game-studio.css'

type Scene = ReturnType<typeof readScene>
type Tests = ReturnType<typeof readTests>

function useLabel() {
  const { lang } = useI18n()
  return (ko: string, en: string) => (lang === 'ko' ? ko : en)
}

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
  const label = useLabel()
  const picker = useRef<HTMLInputElement>(null)
  const [entry, setEntry] = useState<{ name: string; value: T }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function open(file: File) {
    setError(false)
    setBusy(true)
    try {
      if (file.size > (accept === '.png' ? 32 : 8) * 1024 ** 2) throw new Error('File too large')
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
        <button type="button" disabled={busy} onClick={() => picker.current?.click()}>
          <FolderOpen size={14} />
          {label(accept.slice(1).toUpperCase() + ' 열기', 'Open ' + accept.slice(1).toUpperCase())}
        </button>
      </div>
      {error && (
        <p role="alert">
          {label('파일 형식과 용량을 확인해 주세요.', 'Check the file format and size.')} ({accept === '.png' ? 32 : 8}{' '}
          MiB)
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
  const label = useLabel()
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
        {scene.scene || label('장면', 'Scene')} · {scene.rows.length}
        {scene.playing !== undefined && (scene.playing ? ' · Play Mode' : ' · Edit Mode')}
      </div>
      <input
        type="search"
        aria-label={label('오브젝트 또는 컴포넌트 찾기', 'Find object or component')}
        placeholder={label('오브젝트 또는 컴포넌트 찾기', 'Find object or component')}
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
        <small>{label('표시할 오브젝트가 없습니다.', 'No objects to display.')}</small>
      )}
    </>
  )
}

function Results({ tests }: { tests: Tests }) {
  const label = useLabel()
  return (
    <>
      <div className="game-summary">
        <span>
          {label('통과', 'Passed')} {tests.passed}
        </span>
        <span className={tests.failed ? 'game-error' : ''}>
          {label('실패', 'Failed')} {tests.failed}
        </span>
        <span>
          {label('건너뜀', 'Skipped')} {tests.skipped}
        </span>
      </div>
      {tests.failures.map(({ name, message }, i) => (
        <details key={i}>
          <summary>{name || label('실패한 테스트', 'Failed test')}</summary>
          <pre>{message}</pre>
        </details>
      ))}
      {tests.failed > tests.failures.length && (
        <small>{label('일부 실패 내역은 표시되지 않습니다.', 'Some failure details are unavailable.')}</small>
      )}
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
    throw new Error('Invalid capture')
  const png = file.slice(0, file.size, 'image/png')
  const image = await createImageBitmap(png)
  image.close()
  return png
}

function Capture({ png }: { png: Blob }) {
  const label = useLabel()
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const src = URL.createObjectURL(png)
    if (image.current) image.current.src = src
    return () => URL.revokeObjectURL(src)
  }, [png])
  return <img ref={image} alt={label('Unity 카메라 캡처', 'Unity camera capture')} />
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
  const label = useLabel()
  return (
    <div className="game-studio">
      {bridge && <LiveUnity invoke={bridge} />}
      {bridge && !window.pitter?.unity && (
        <small>
          {label(
            '프로젝트 선택과 작업 승인은 연결된 컴퓨터에서 진행하세요.',
            'Select the project and approve operations on the paired computer.',
          )}
        </small>
      )}
      <div className="game-intro">
        <strong>Unity · {label('로컬 검토', 'Local review')}</strong>
        <span>
          {label(
            'Unity에서 플레이와 테스트를 실행한 뒤 결과 파일을 여세요. 파일은 이 화면에서만 읽습니다.',
            'Run Play Mode and tests in Unity, then open the results here. Files stay in this view.',
          )}
        </span>
      </div>
      <div className="game-grid">
        <ImportPanel
          title={label('장면 계층', 'Hierarchy')}
          icon={<Box size={16} />}
          accept=".json"
          help={label(
            'Unity에 Pitter.EditorBridge를 설치하고 Pitter › Studio › Export Scene을 선택하세요.',
            'Install Pitter.EditorBridge in Unity and choose Pitter › Studio › Export Scene.',
          )}
          load={async (file) => readScene(await file.text())}
        >
          {(scene) => <Hierarchy key={scene.rows[0]?.id} scene={scene} />}
        </ImportPanel>
        <div>
          <ImportPanel
            title={label('게임 화면', 'Game view')}
            icon={<Camera size={16} />}
            accept=".png"
            help={label(
              'Unity에서 Pitter › Studio › Capture Main Camera를 선택하면 PitterArtifacts 폴더에 PNG가 저장됩니다.',
              'Choose Pitter › Studio › Capture Main Camera in Unity to save a PNG in PitterArtifacts.',
            )}
            load={readCapture}
          >
            {(png) => <Capture png={png} />}
          </ImportPanel>
          <ImportPanel
            title={label('테스트 결과', 'Test results')}
            icon={<FlaskConical size={16} />}
            accept=".xml"
            help={label(
              'Unity Test Runner에서 저장한 Edit Mode 또는 Play Mode의 NUnit XML 파일을 여세요.',
              'Open an Edit Mode or Play Mode NUnit XML report saved by Unity Test Runner.',
            )}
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
  const label = useLabel()
  const [state, set] = useState<UnityStudioResult>()
  const [scene, setScene] = useState<Scene>()
  const [pending, setPending] = useState(false)
  const [error, fail] = useState('')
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
        fail('')
      } catch (e) {
        if (version === request) fail(e instanceof Error ? e.message : String(e))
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
    waiting: label('승인을 기다리고 있습니다.', 'Waiting for approval.'),
    running: label('실행하고 있습니다.', 'Running…'),
    done: label('작업을 마쳤습니다.', 'Completed.'),
    declined: label('사용자가 거절했습니다.', 'Declined.'),
    failed: label('작업에 실패했습니다.', 'Failed.'),
  }
  const commands: Record<Exclude<UnityAction, 'activity'>, string> = {
    choose: label('Unity 프로젝트 선택', 'Choose Unity project'),
    status: label('연결 확인', 'Check connection'),
    enter: label('플레이 시작', 'Enter Play Mode'),
    exit: label('플레이 종료', 'Exit Play Mode'),
    shot: label('카메라 캡처', 'Capture camera'),
    hierarchy: label('계층 읽기', 'Read hierarchy'),
    console: label('콘솔 읽기', 'Read console'),
    EditMode: label('편집 모드 테스트', 'Edit Mode tests'),
    PlayMode: label('플레이 모드 테스트', 'Play Mode tests'),
  }
  async function request(action: UnityAction) {
    setPending(true)
    fail('')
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
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="game-live">
      <strong>Unity · {state ? state.version : label('에디터 연결', 'Editor bridge')}</strong>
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
          {label('컴파일 오류', 'Compile errors')} {state.compile.errors} · {label('경고', 'Warnings')}{' '}
          {state.compile.warnings}
        </p>
      )}
      {state?.build && (
        <p>
          {state.build.outputPath} ·{' '}
          {state.build.ok
            ? label('빌드에 성공했습니다.', 'Build succeeded.')
            : label('빌드에 실패했습니다.', 'Build failed.')}
        </p>
      )}
      <div className="game-toolbar">
        {(Object.keys(commands) as (keyof typeof commands)[])
          .filter((k) => k === 'choose' || state)
          .map((k) => (
            <button
              key={k}
              disabled={pending || agent?.status === 'running' || agent?.status === 'waiting'}
              onClick={() => void request(k)}
            >
              {commands[k]}
            </button>
          ))}
      </div>
      <p>
        {label(
          '실시간 작업은 Unity에서 Pitter › Bridge › Start를 선택하세요. 일괄 테스트를 실행하기 전에는 에디터를 닫으세요.',
          'For live actions, choose Pitter › Bridge › Start in Unity. Close the editor before running batch tests.',
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {pending && <p role="status">{label('Unity 응답을 기다리고 있습니다.', 'Waiting for Unity…')}</p>}
      {state && <LiveResult state={state} scene={scene} />}
    </section>
  )
}
function LiveResult({ state, scene }: { state: UnityStudioResult; scene: Scene | undefined }) {
  const label = useLabel()
  return (
    <>
      {state.connected !== undefined && (
        <p>
          {state.connected
            ? label('브리지가 연결되었습니다.', 'Bridge connected.')
            : state.detail || label('브리지가 연결되지 않았습니다.', 'Bridge disconnected.')}
        </p>
      )}
      {state.playing !== undefined && <strong>{state.playing ? 'Play Mode' : 'Edit Mode'}</strong>}
      {scene && <Hierarchy scene={scene} />}
      {state.image && <img alt={label('Unity 카메라 캡처', 'Unity camera capture')} src={state.image} />}
      {state.tests && (
        <>
          <strong>{state.tests.platform}</strong>
          <Results tests={state.tests} />
        </>
      )}
      {state.logs && (
        <details open>
          <summary>
            {label('콘솔', 'Console')} · {state.logs.length}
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
