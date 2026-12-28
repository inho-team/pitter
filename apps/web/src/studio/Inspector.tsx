import { useSceneName } from './scene-name.js'
import type { StudioEdit, StudioRequest, StudioProject } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { Camera } from './Camera.js'
import { FieldDrafts, editLabel, editSummary } from './LiveEdits.js'
import { Fragment, useState } from 'react'

type Props = {
  project: StudioProject
  scene: number
  line: number
  busy: boolean
  run: (q: StudioRequest) => void
  seek: (v: number) => void
  preview: (id: string) => void
  proposal?: string | undefined
}
const names = {
  gain_db: '녹음 음량',
  order: '장면 순서',
  narration: '내레이션',
  heading: '제목',
  background: '배경색',
  text: '본문',
  camera_path: '카메라 경로',
}
function Field({ edit, save, busy }: { edit: StudioEdit; save: (e: StudioEdit) => void; busy: boolean }) {
  const ko = useI18n().lang === 'ko'
  const [value, set] = useState(edit.value)
  return (
    <div className="st-field">
      <label>
        {ko ? names[edit.field] : edit.field === 'gain_db' ? 'Recording level' : edit.field}
        {edit.field === 'gain_db' ? (
          <>
            {' · ' + value + ' dB'}
            <input type="range" min="-60" max="12" step="0.5" value={value} onChange={(e) => set(e.target.value)} />
          </>
        ) : edit.field === 'background' ? (
          <input type="color" value={value} onChange={(e) => set(e.target.value)} />
        ) : (
          <textarea
            rows={edit.field === 'camera_path' ? 8 : 3}
            spellCheck={false}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </label>
      {edit.field === 'narration' && value !== edit.value && (
        <small>
          {ko ? '대본을 바꿔도 기존 녹음은 유지됩니다.' : 'Editing the script keeps the existing recording.'}
        </small>
      )}
      {value !== edit.value && (
        <>
          <button onClick={() => set(edit.value)}>{ko ? '취소' : 'Cancel'}</button>
          <button className="st-primary" disabled={busy || !value.trim()} onClick={() => save({ ...edit, value })}>
            {ko ? '저장' : 'Save'}
          </button>
        </>
      )}
    </div>
  )
}
export function Inspector({ project: p, scene, line, busy, run, seek, preview, proposal }: Props) {
  const sceneName = useSceneName()
  const ko = useI18n().lang === 'ko'
  const s = p.scenes[scene],
    l = p.lines[line]
  const base = { episode: p.episode, revision: p.revision }
  const fields: StudioEdit[] = []
  if (l) fields.push({ target: 'line', index: line, field: 'narration', value: l.narration })
  if (l?.gainDb !== undefined) fields.push({ target: 'line', index: line, field: 'gain_db', value: String(l.gainDb) })
  for (const field of ['heading', 'text', 'background', 'camera_path'] as const) {
    const value = s?.[field]
    if (value !== undefined) fields.push({ target: 'scene', field, index: scene, value })
  }
  const statuses = { accepted: '승인', rejected: '거절', edited: '수정', undone: '실행 취소' }
  return (
    <aside className="st-inspect">
      <h3>
        {ko ? '에이전트 제안' : 'Agent proposals'} · {p.pending.length}
      </h3>
      {p.pending.map(({ id, actor, edit: e }) => {
        const target = e.target === 'scene' ? p.scenes[e.index]! : p.lines[e.index]!
        const current =
          e.field === 'order'
            ? e.index + 1
            : e.target === 'scene'
              ? p.scenes[e.index]![e.field]
              : e.field === 'gain_db'
                ? p.lines[e.index]!.gainDb + ' dB'
                : p.lines[e.index]!.narration
        return (
          <article key={id}>
            <button onClick={() => seek(target.start)}>
              {actor} · {editLabel(e, ko)}
            </button>
            <button
              aria-pressed={proposal === id}
              onClick={() => {
                if (proposal !== id) seek(target.start)
                preview(id)
              }}
            >
              {proposal === id ? (ko ? '원본 보기' : 'Original') : ko ? '미리보기' : 'Preview'}
            </button>
            {e.field === 'camera_path' ? (
              <ins>{editSummary(e, p, ko)}</ins>
            ) : (
              <>
                <del>{current}</del>
                <ins>{e.field === 'order' ? Number(e.value) + 1 : e.value + (e.field === 'gain_db' ? ' dB' : '')}</ins>
              </>
            )}
            <button disabled={busy} onClick={() => run({ action: 'review', ...base, id, accept: false })}>
              {ko ? '거절' : 'Reject'}
            </button>
            <button
              className="st-primary"
              disabled={busy}
              onClick={() => run({ action: 'review', ...base, id, accept: true })}
            >
              {ko ? '승인' : 'Accept'}
            </button>
          </article>
        )
      })}
      {!p.pending.length && <small>{ko ? '검토할 제안이 없습니다.' : 'No pending proposals.'}</small>}
      <h3>
        {ko ? '속성' : 'Inspector'} · {scene + 1} {sceneName(s?.kind)}
      </h3>
      {s?.assets?.map((a) => (
        <small key={a}>{a}</small>
      ))}
      {fields.map((edit) => (
        <Fragment key={edit.field + edit.index}>
          <FieldDrafts p={p} edit={edit} />
          {edit.field === 'camera_path' && s ? (
            <Camera
              key={edit.index + edit.value}
              edit={edit}
              busy={busy}
              save={(e) => run({ action: 'edit', ...base, edit: e })}
              start={s.start}
              end={s.end}
              seek={seek}
            />
          ) : (
            <Field
              key={edit.field + edit.index + edit.value}
              edit={edit}
              busy={busy}
              save={(e) => run({ action: 'edit', ...base, edit: e })}
            />
          )}
        </Fragment>
      ))}
      {!!p.history.length && <h3>{ko ? '작업 이력' : 'History'}</h3>}
      {p.history.map((h) => (
        <small key={h.id + h.time}>
          {h.actor || (ko ? '직접 편집' : 'Manual')} · {editLabel(h.edit, ko)}
          {h.edit.field === 'order' && ' → ' + (Number(h.edit.value) + 1)} · {ko ? statuses[h.status] : h.status}
        </small>
      ))}
    </aside>
  )
}
