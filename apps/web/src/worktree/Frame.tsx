import { ActionButton } from '../theme/ActionButton.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { Sheet } from '../mobile/NewTabSheet.js'

/** The frame of worktree dialogs. A bottom sheet on phones, a centered dialog on wide screens. */
export function Frame(p: { title: string; phone: boolean; onClose(): void; children: ReactNode; footer: ReactNode }) {
  if (!p.phone)
    return (
      <DialogFrame title={p.title} maxWidth={460} zIndex={layers.dialog} onClose={p.onClose} footer={p.footer}>
        <div style={{ ...body, padding: 20 }}>{p.children}</div>
      </DialogFrame>
    )
  return (
    <Sheet title={p.title} onClose={p.onClose} zIndex={layers.dialog}>
      <div style={{ ...body, padding: '4px 8px 0' }}>
        {p.children}
        <div style={{ display: 'flex', gap: 8 }}>{p.footer}</div>
      </div>
    </Sheet>
  )
}

const body = { display: 'flex', flexDirection: 'column', gap: 14 } as const

export function Button(p: {
  phone: boolean
  kind?: 'primary' | 'danger'
  disabled?: boolean
  autoFocus?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <ActionButton
      disabled={p.disabled}
      autoFocus={p.autoFocus}
      onClick={p.onClick}
      variant={p.kind}
      size={p.phone ? 'touch' : undefined}
    >
      {p.children}
    </ActionButton>
  )
}

/** Cancel. The work in progress continues, so only the dialog closes. */
export function CloseButton(p: { phone: boolean; autoFocus?: boolean; onClose(): void }) {
  const { t } = useI18n()
  return (
    <Button phone={p.phone} autoFocus={p.autoFocus ?? false} onClick={p.onClose}>
      {t('add.cancel')}
    </Button>
  )
}
