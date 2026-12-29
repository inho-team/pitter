import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import type { StudioEdit } from '@pitter/protocol'

type Key = { time: number | string; eye: number[]; target: number[]; fov_y: number }
type CameraPath = { keys: Key[] }
export function Camera({
  edit,
  busy,
  save,
  seek,
  start,
  end,
}: {
  edit: StudioEdit
  busy: boolean
  save: (e: StudioEdit) => void
  seek: (s: number) => void
  start: number
  end: number
}) {
  const { t } = useI18n()
  const [path, setPath] = useState<CameraPath>(() => JSON.parse(edit.value))
  const [index, select] = useState(0)
  const key = path.keys[index]!
  const value = JSON.stringify(path, null, 2)
  function update(change: Partial<Key>) {
    setPath({ ...path, keys: path.keys.map((k, i) => (i === index ? { ...k, ...change } : k)) })
  }
  return (
    <div className="st-camera st-field">
      <label>
        {t('studio.editor.cameraKeyframe')}
        <select
          value={index}
          onChange={(e) => {
            const i = Number(e.target.value)
            select(i)
            const time = path.keys[i]!.time
            if (typeof time === 'number' && time >= 0 && time <= 1)
              seek(Math.min(end - 0.001, start + (end - start) * time))
          }}
        >
          {path.keys.map((k, i) => (
            <option key={i} value={i}>
              {i + 1} · {typeof k.time === 'number' ? Math.round(k.time * 100) + '%' : k.time}
            </option>
          ))}
        </select>
      </label>
      {(['eye', 'target'] as const).map((field) => (
        <div key={field}>
          <small>{field === 'eye' ? t('studio.editor.positionLabel') : t('studio.editor.target')} · mm</small>
          <div className="st-axes">
            {key[field].map((v, i) => (
              <label key={i}>
                {'XYZ'[i]}
                <input
                  type="number"
                  step="any"
                  aria-label={field + ' ' + 'XYZ'[i]}
                  value={v}
                  onChange={(e) => {
                    const next = e.target.valueAsNumber
                    if (Number.isFinite(next)) update({ [field]: key[field].map((old, j) => (i === j ? next : old)) })
                  }}
                />
              </label>
            ))}
          </div>
        </div>
      ))}
      <label>
        {t('studio.editor.verticalFieldOfView')} · {key.fov_y}°
        <input type="range" min="1" max="160" value={key.fov_y} onChange={(e) => update({ fov_y: +e.target.value })} />
      </label>
      {value !== edit.value && (
        <>
          <button onClick={() => setPath(JSON.parse(edit.value))}>{t('studio.editor.cancel')}</button>
          <button disabled={busy} className="st-primary ui-btn small primary" onClick={() => save({ ...edit, value })}>
            {t('studio.editor.save')}
          </button>
        </>
      )}
    </div>
  )
}
