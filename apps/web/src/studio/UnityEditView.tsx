import type { UnityEdit, UnityFrame, UnityStudioBridge } from '@pitter/protocol'
import { MousePointer2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/index.js'

const xyz = (values: number[]) => values.map((n) => Number(n.toFixed(4))).join(', ')
function useActivity(invoke: UnityStudioBridge) {
  const [remote, setRemote] = useState<UnityEdit>()
  useEffect(() => {
    if (window.pitter?.unity) return
    let active = true
    let timer: number
    async function poll() {
      try {
        const result = document.hidden ? null : await invoke('activity')
        if (active) setRemote(result?.edit)
      } catch {
        if (active) setRemote(undefined)
      }
      if (active) timer = window.setTimeout(poll, 650)
    }
    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [invoke])
  return remote
}
export function UnityEditView({ invoke, local }: { invoke: UnityStudioBridge; local: UnityEdit | undefined }) {
  const remote = useActivity(invoke)
  const [compare, setCompare] = useState('')
  const ko = useI18n().lang === 'ko'
  const edit = local ?? remote
  if (!edit) return null
  const before = edit.original
  const comparing = compare === edit.serial && !!before
  const frame = comparing ? before : edit
  const { phase, actor } = edit
  const label = ko
    ? { preview: '편집 중', failed: '적용을 확인할 수 없습니다.', applied: '적용 완료' }[phase]
    : { preview: 'Editing', failed: 'Unconfirmed', applied: 'Applied' }[phase]
  const hue = [...actor].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0)
  const color = 'hsl(' + hue + ' 85% 68%)'
  return (
    <div className="unity-edit">
      <div className="game-toolbar">
        <strong style={{ background: color }}>
          <MousePointer2 size={14} fill="currentColor" />
          {actor}
        </strong>
        <span role="status">{label}</span>
        <b>
          {edit.name}
          {edit.id !== 0 && ' · #' + edit.id}
        </b>
        {phase === 'applied' && before?.jpeg && edit.jpeg && (
          <button aria-pressed={comparing} onClick={() => setCompare(comparing ? '' : edit.serial)}>
            {comparing ? (ko ? '변경 후 보기' : 'Show after') : ko ? '변경 전 보기' : 'Show before'}
          </button>
        )}
      </div>
      <div>
        {'summary' in edit ? (
          <>
            <b>
              {ko
                ? { create: '생성', delete: '삭제', material: '머티리얼', animation: '키프레임' }[edit.field]
                : edit.field}
            </b>{' '}
            · {edit.summary}
          </>
        ) : (
          <>
            {ko ? { position: '위치', rotation: '회전', scale: '크기' }[edit.field] : edit.field} · Local XYZ　
            {xyz(edit.before)} → <b>{xyz(edit.after)}</b>
          </>
        )}
      </div>
      <CameraFrame frame={frame} edit={edit} color={color} />
    </div>
  )
}

function CameraFrame({ frame, edit, color }: { frame: UnityFrame; edit: UnityEdit; color: string }) {
  const { actor, field, phase } = edit
  const ko = useI18n().lang === 'ko'
  return frame.jpeg ? (
    <div className="unity-frame">
      <img src={'data:image/jpeg;base64,' + frame.jpeg} alt={ko ? 'Unity 메인 카메라' : 'Unity main camera'} />
      {!!frame.point[2] && (
        <div
          className="unity-pointer"
          style={{ left: frame.point[0] * 100 + '%', top: frame.point[1] * 100 + '%', color }}
        >
          <MousePointer2 size={26} fill="currentColor" stroke="#101820" strokeWidth={1.2} />
          <span
            style={{
              background: color,
              right: frame.point[0] > 0.6 ? 0 : undefined,
              bottom: frame.point[1] > 0.78 ? 25 : undefined,
            }}
          >
            {actor}
          </span>
        </div>
      )}
      {phase === 'preview' && field === 'position' && !!frame.destination[2] && (
        <i
          style={{
            left: frame.destination[0] * 100 + '%',
            top: frame.destination[1] * 100 + '%',
            borderColor: color,
          }}
        />
      )}
    </div>
  ) : (
    <small>{ko ? '메인 카메라 화면을 가져올 수 없습니다.' : 'Main camera unavailable.'}</small>
  )
}
