import { PAGE_NOTES_MAX } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { ChatIcon, PencilIcon, PickIcon } from '../theme/icons.js'
import { BarButton } from './AddressBar.js'

export function PickButtons(p: {
  picking: boolean
  drawing: boolean
  notes: number
  onPick(): void
  onDraw(): void
  onNotes(): void
}) {
  const { t } = useI18n()
  const full = p.notes >= PAGE_NOTES_MAX
  return (
    <>
      <BarButton label={t('pick.start')} disabled={full} pressed={p.picking} onClick={p.onPick}>
        <PickIcon size={15} />
      </BarButton>
      <BarButton label={t('draw.start')} disabled={full} pressed={p.drawing} onClick={p.onDraw}>
        <PencilIcon size={14} />
      </BarButton>
      {p.notes > 0 && (
        <button type="button" className="browser-notes-count" onClick={p.onNotes}>
          <ChatIcon size={13} />
          {t('pick.notes', { n: p.notes })}
        </button>
      )}
    </>
  )
}

export function PickBar(p: {
  picking: 'note' | 'copy' | undefined
  told: string
  /** The card is open and the screen is frozen. */
  held: boolean
  chosen: number
  onWrite(): void
  onCopy(): void
  onClear(): void
}) {
  const { t } = useI18n()
  if (!p.picking && !p.told && !p.held) return null
  const some = p.picking === 'note' && p.chosen > 0
  const hint = p.picking === 'copy' ? 'pick.copyHint' : 'pick.hint'
  return (
    <div className="browser-pick-bar">
      <span role="status" className="browser-clip">
        {p.told || (some ? t('pick.chosen', { n: p.chosen }) : t(hint))}
      </span>
      {some && (
        <>
          <button type="button" className="text" onClick={p.onWrite}>
            {t('pick.write')}
          </button>
          <button type="button" className="text" onClick={p.onCopy}>
            {t('pick.copyElements')}
          </button>
          <button type="button" className="text" onClick={p.onClear}>
            {t('pick.clearChosen')}
          </button>
        </>
      )}
    </div>
  )
}
