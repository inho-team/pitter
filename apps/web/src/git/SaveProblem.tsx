import { ActionButton } from '../theme/ActionButton.js'
import type { FileContent } from '@pitter/protocol'
import type { ReactNode } from 'react'
import type { Draft } from '../api/drafts.js'
import { useI18n } from '../i18n/index.js'
import { DiffView } from './DiffView.js'

/** Why saving failed, and the choices. Until one is chosen, neither the file on disk nor my text changes. */
export function SaveProblem({
  draft,
  remote = false,
  onDisk,
  onMine,
}: {
  draft: Draft
  /** It is a file on a saved server. */
  remote?: boolean
  onDisk(disk: FileContent): void
  onMine(): void
}) {
  const { t } = useI18n()
  const { conflict, error } = draft
  const box = (text: string, actions?: ReactNode, below?: ReactNode) => (
    <div
      role="alert"
      style={{
        flex: 'none',
        maxHeight: '50%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--amberrow)',
        borderBottom: '1px solid var(--amberline)',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 16px' }}>
        <span style={{ flex: '1 1 260px', fontSize: 12.5, lineHeight: 1.5 }}>{text}</span>
        {actions}
      </div>
      {below}
    </div>
  )
  if (error?.unknown) return box(t('file.saveUnknown'))
  if (error)
    return box(t('file.saveFailed', { message: error.failure ? t(`rf.fail.${error.failure}`) : error.message }))
  if (!conflict) return null
  if (conflict.reason === 'not-utf8') return box(t('file.notUtf8'))
  if (conflict.reason === 'missing')
    return box(
      t('file.missing'),
      <ActionButton disabled={!!draft.saving} onClick={onMine} variant="primary">
        {t('file.recreate')}
      </ActionButton>,
    )
  if (conflict.reason === 'in-place')
    return box(
      t('rf.inPlace'),
      <ActionButton disabled={!!draft.saving} onClick={onMine}>
        {t('rf.inPlaceSave')}
      </ActionButton>,
    )
  const { disk } = conflict
  return box(
    `${t('file.changed')} ${t(remote ? 'rf.changedLegend' : 'file.changedLegend')}`,
    <>
      <ActionButton disabled={!!draft.saving} onClick={() => onDisk(disk)}>
        {t(remote ? 'rf.takeServer' : 'file.takeDisk')}
      </ActionButton>
      {disk.version !== undefined && (
        <ActionButton disabled={!!draft.saving} onClick={onMine} variant="primary">
          {t('file.takeMine')}
        </ActionButton>
      )}
    </>,
    !disk.binary && (
      <div style={{ minHeight: 0, overflow: 'auto', background: 'var(--bg)' }}>
        <DiffView original={disk.content} modified={draft.text} />
      </div>
    ),
  )
}
