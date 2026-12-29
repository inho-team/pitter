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
function Field({ edit, save, busy }: { edit: StudioEdit; save: (e: StudioEdit) => void; busy: boolean }) {
  const { t } = useI18n()
  const names = {
    gain_db: t('studio.editor.recordingLevel'),
    order: t('studio.editor.sceneOrder'),
    narration: t('studio.editor.narration'),
    heading: t('studio.editor.heading'),
    background: t('studio.editor.background'),
    text: t('studio.editor.text'),
    camera_path: t('studio.editor.cameraPath'),
  }
  const [value, set] = useState(edit.value)
  return (
    <div className="st-field">
      <label>
        {names[edit.field]}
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
        <small>{t('studio.editor.editingTheScriptKeepsTheExisting')}</small>
      )}
      {value !== edit.value && (
        <>
          <button onClick={() => set(edit.value)}>{t('studio.editor.cancel')}</button>
          <button
            className="st-primary ui-btn small primary"
            disabled={busy || !value.trim()}
            onClick={() => save({ ...edit, value })}
          >
            {t('studio.editor.save')}
          </button>
        </>
      )}
    </div>
  )
}
export function Inspector({ project: p, scene, line, busy, run, seek, preview, proposal }: Props) {
  const sceneName = useSceneName()
  const { t } = useI18n()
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
  const statuses = {
    accepted: t('studio.editor.accepted'),
    rejected: t('studio.editor.rejected'),
    edited: t('studio.editor.edited'),
    undone: t('studio.editor.undone'),
  }
  return (
    <aside className="st-inspect">
      <h3>
        {t('studio.editor.agentProposals')} · {p.pending.length}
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
              {actor} · {editLabel(e, t)}
            </button>
            <button
              aria-pressed={proposal === id}
              onClick={() => {
                if (proposal !== id) seek(target.start)
                preview(id)
              }}
            >
              {proposal === id ? t('studio.editor.original') : t('studio.editor.preview')}
            </button>
            {e.field === 'camera_path' ? (
              <ins>{editSummary(e, p, t)}</ins>
            ) : (
              <>
                <del>{current}</del>
                <ins>{e.field === 'order' ? Number(e.value) + 1 : e.value + (e.field === 'gain_db' ? ' dB' : '')}</ins>
              </>
            )}
            <button disabled={busy} onClick={() => run({ action: 'review', ...base, id, accept: false })}>
              {t('studio.editor.reject')}
            </button>
            <button
              className="st-primary ui-btn small primary"
              disabled={busy}
              onClick={() => run({ action: 'review', ...base, id, accept: true })}
            >
              {t('studio.editor.accept')}
            </button>
          </article>
        )
      })}
      {!p.pending.length && <small>{t('studio.editor.noPendingProposals')}</small>}
      <h3>
        {t('studio.editor.inspector')} · {scene + 1} {sceneName(s?.kind)}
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
      {!!p.history.length && <h3>{t('studio.editor.history')}</h3>}
      {p.history.map((h) => (
        <small key={h.id + h.time}>
          {h.actor || t('studio.editor.manual')} · {editLabel(h.edit, t)}
          {h.edit.field === 'order' && ' → ' + (Number(h.edit.value) + 1)} · {statuses[h.status]}
        </small>
      ))}
    </aside>
  )
}
