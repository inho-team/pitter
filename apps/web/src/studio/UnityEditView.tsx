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
  const { t } = useI18n()
  const edit = local ?? remote
  if (!edit) return null
  const before = edit.original
  const comparing = compare === edit.serial && !!before
  const frame = comparing ? before : edit
  const { phase, actor } = edit
  const label = {
    preview: t('studio.editor.editing'),
    failed: t('studio.editor.unconfirmed'),
    applied: t('studio.editor.applied'),
  }[phase]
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
          <button
            className="ui-btn small"
            aria-pressed={comparing}
            onClick={() => setCompare(comparing ? '' : edit.serial)}
          >
            {comparing ? t('studio.editor.showAfter') : t('studio.editor.showBefore')}
          </button>
        )}
      </div>
      <div>
        {'summary' in edit ? (
          <>
            <b>
              {
                {
                  create: t('studio.editor.create'),
                  delete: t('studio.editor.delete'),
                  material: t('studio.editor.material'),
                  animation: t('studio.editor.animation'),
                }[edit.field]
              }
            </b>{' '}
            · {edit.summary}
          </>
        ) : (
          <>
            {
              {
                position: t('studio.editor.position'),
                rotation: t('studio.editor.rotation'),
                scale: t('studio.editor.scale'),
              }[edit.field]
            }{' '}
            · Local XYZ　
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
  const { t } = useI18n()
  return frame.jpeg ? (
    <div className="unity-frame">
      <img src={'data:image/jpeg;base64,' + frame.jpeg} alt={t('studio.editor.unityMainCamera')} />
      {!!frame.point[2] && (
        <div
          className="unity-pointer"
          style={{ left: frame.point[0] * 100 + '%', top: frame.point[1] * 100 + '%', color }}
        >
          <MousePointer2 size={26} fill="currentColor" stroke="var(--agent-ink)" strokeWidth={1.2} />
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
    <small>{t('studio.editor.mainCameraUnavailable')}</small>
  )
}
