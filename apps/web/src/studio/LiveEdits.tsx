import type { StudioEdit, StudioProject } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { useEffect, useRef, type CSSProperties } from 'react'
import './live-edits.css'

export type Presence = NonNullable<StudioProject['cursors']>[number]
function color(actor: string) {
  let hash = 0
  for (const letter of actor) hash = (hash * 31 + letter.charCodeAt(0)) | 0
  return { '--agent': `hsl(${Math.abs(hash) % 360} 82% 70%)` } as CSSProperties
}
function Pointer() {
  return (
    <svg className="st-pointer" viewBox="0 0 18 21" aria-hidden="true">
      <path d="M1 1 16 12 9 13 5 20Z" fill="var(--agent)" stroke="#101625" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}
export function editLabel(e: StudioEdit, ko: boolean) {
  const names = ko
    ? {
        gain_db: '녹음 음량',
        order: '장면 이동',
        heading: '제목',
        text: '본문',
        camera_path: '카메라',
        narration: '내레이션',
        background: '배경색',
      }
    : {
        gain_db: 'Level',
        order: 'Move scene',
        heading: 'Title',
        text: 'Text',
        camera_path: 'Camera',
        narration: 'Narration',
        background: 'Background',
      }
  return names[e.field] + ' ' + (e.index + 1)
}
export function editSummary(e: StudioEdit, p: StudioProject, ko: boolean) {
  if (e.field === 'gain_db') return (p.lines[e.index]?.gainDb ?? 0) + ' → ' + e.value + ' dB'
  if (e.field === 'order') return e.index + 1 + ' → ' + (Number(e.value) + 1)
  if (e.field !== 'camera_path') return e.value
  try {
    const before = JSON.parse(p.scenes[e.index]?.camera_path ?? '{}').keys
    const keys = JSON.parse(e.value).keys
    const i = keys.findIndex((k: unknown, j: number) => JSON.stringify(k) !== JSON.stringify(before?.[j]))
    const key = keys[i]
    if (i < 0 || !key) return keys.length + (ko ? '개 키프레임' : ' keyframes')
    return (
      '#' +
      (i + 1) +
      ' · ' +
      [key.eye?.join(', '), key.target && '→ ' + key.target.join(', '), key.fov_y + '°'].filter(Boolean).join(' ')
    )
  } catch {
    return ko ? '카메라 경로' : 'Camera path'
  }
}
export function AgentBar({
  p,
  following,
  follow,
  clock,
}: {
  p: StudioProject
  following: Presence | undefined
  follow: (c: Presence) => void
  clock: (v: number) => string
}) {
  const ko = useI18n().lang === 'ko'
  const rail = useRef<HTMLDivElement>(null)
  const cursors = p.cursors ?? []
  const latest = cursors[0]?.actor
  const actor = following?.actor
  useEffect(() => {
    const root = rail.current
    if (!root) return
    const item = actor ? root.querySelector<HTMLElement>('[aria-pressed=true]') : root.firstElementChild
    if (item instanceof HTMLElement) root.scrollLeft = item.offsetLeft
  }, [actor, latest])
  if (!cursors.length) return null
  return (
    <div className="st-actors" ref={rail} role="group" aria-label={ko ? '에이전트 위치' : 'Agent positions'}>
      {cursors.map((c) => {
        const selected = following?.actor === c.actor
        const status = selected
          ? ko
            ? '따라보는 중'
            : 'Following'
          : c.proposalId
            ? ko
              ? '검토 대기'
              : 'Proposed'
            : c.draftId
              ? ko
                ? '편집 중'
                : 'Editing'
              : clock(c.at)
        const detail = c.edit ? editLabel(c.edit, ko) + ' · ' + editSummary(c.edit, p, ko) : clock(c.at)
        return (
          <button
            key={c.actor}
            style={color(c.actor)}
            aria-pressed={selected}
            onClick={() => follow(c)}
            title={(selected ? (ko ? '따라보기 중지' : 'Stop following') : ko ? '따라보기' : 'Follow') + ' · ' + detail}
          >
            <Pointer />
            <div>
              <strong>
                <bdi>{c.actor}</bdi>
                <small>{status}</small>
              </strong>
              {(c.edit || selected) && <div className="st-activity">{detail}</div>}
            </div>
          </button>
        )
      })}
    </div>
  )
}
export function LivePointers({ p, following }: { p: StudioProject; following: Presence | undefined }) {
  const cursors = p.cursors ?? []
  const pct = (s: number) => (100 * s) / p.totalSecs + '%'
  const occupied: number[][] = [[], [], []]
  return (
    <>
      {cursors.map((c) => {
        const e = c.edit
        const target = e && (e.target === 'line' ? p.lines : p.scenes)[e.index]
        const dest = e?.field === 'order' ? p.scenes[Number(e.value)] : undefined
        const time = dest?.start ?? c.at
        const lane = e?.target === 'line' ? 2 : e ? 1 : 0
        const row = occupied[lane]!
        const offset = row.filter((t) => Math.abs(t - time) < p.totalSecs * 0.18).length
        row.push(time)
        return (
          <span
            className="st-presence"
            key={c.actor}
            style={color(c.actor)}
            aria-hidden="true"
            data-follow={following?.actor === c.actor}
          >
            {target && (
              <span
                className="st-live-region"
                style={{ top: lane * 25 + '%', left: pct(target.start), width: pct(target.end - target.start) }}
              />
            )}
            {dest && target && (
              <span
                className="st-live-move"
                key={c.draftId ?? c.proposalId}
                style={
                  {
                    left: pct(dest.start),
                    width: pct(target.end - target.start),
                    '--from': ((target.start - dest.start) / (target.end - target.start)) * 100 + '%',
                  } as CSSProperties
                }
              >
                {e!.index + 1 + ' → ' + (Number(e!.value) + 1)}
              </span>
            )}
            <span
              className="st-live-pin"
              style={{ left: pct(time), top: lane * 25 + '%', marginTop: Math.min(offset, 2) * 14 }}
              data-end={time > p.totalSecs * 0.76}
            >
              <Pointer />
              <bdi>{c.actor}</bdi>
            </span>
          </span>
        )
      })}
    </>
  )
}
export function Watching({ p, c, stop }: { p: StudioProject; c: Presence; stop: () => void }) {
  const ko = useI18n().lang === 'ko'
  const edit = c.edit
  return (
    <div className="st-watching" style={color(c.actor)}>
      <Pointer />
      <div>
        <strong>
          {c.actor} · {edit ? editLabel(edit, ko) : ko ? '따라보는 중' : 'Following'}{' '}
          {c.proposalId ? (ko ? '· 검토 대기' : '· Proposed') : c.draftId ? (ko ? '· 초안' : '· Draft') : ''}
        </strong>
        {edit && (
          <div aria-live="polite">
            {edit.field === 'background' && <i style={{ background: edit.value }} />}
            {editSummary(edit, p, ko)}
          </div>
        )}
      </div>
      <button onClick={stop}>{ko ? '따라보기 중지' : 'Stop following'}</button>
    </div>
  )
}
export function FieldDrafts({ p, edit }: { p: StudioProject; edit: StudioEdit }) {
  const ko = useI18n().lang === 'ko'
  return (
    <>
      {p.cursors?.map(
        (c) =>
          c.edit?.field === edit.field &&
          c.edit.index === edit.index && (
            <div className="st-field-draft" key={c.actor} style={color(c.actor)}>
              <Pointer />
              <bdi>{c.actor}</bdi> · {c.proposalId ? (ko ? '검토 대기' : 'Proposed') : ko ? '편집 중' : 'Editing'}
              <div key={c.draftId ?? c.proposalId}>{editSummary(c.edit, p, ko)}</div>
            </div>
          ),
      )}
    </>
  )
}
