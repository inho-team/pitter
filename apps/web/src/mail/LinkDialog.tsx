import { ActionButton } from '../theme/ActionButton.js'
import { openLink } from '../open-link.js'
import { layers } from '../theme/layers.js'
import { useState } from 'react'
import { useReturnFocus } from '../connections/use-return-focus.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'

/** Shows where a link in a message really goes. Only web pages can be opened from here. */
export function LinkDialog({ url, onClose }: { url: string; onClose(): void }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  useReturnFocus()
  const web = /^https?:/i.test(url)
  const copy = () => navigator.clipboard.writeText(web ? url : url.replace(/^mailto:/i, '')).then(() => setCopied(true))
  return (
    <DialogFrame
      title={t(web ? 'mail.link.title' : 'mail.link.mailTitle')}
      maxWidth={520}
      zIndex={layers.nested}
      onClose={onClose}
      footer={
        <>
          <ActionButton autoFocus onClick={onClose}>
            {t('add.cancel')}
          </ActionButton>
          <ActionButton onClick={() => void copy().catch(() => {})}>
            {t(copied ? 'mail.link.copied' : 'mail.link.copy')}
          </ActionButton>
          {web && (
            <ActionButton
              variant="primary"
              onClick={() => {
                openLink(url)
                onClose()
              }}
            >
              {t('mail.link.open')}
            </ActionButton>
          )}
        </>
      }
    >
      <div className="ui-form mail-link">
        {web && (
          <p>
            {t('mail.link.host')} <strong>{new URL(url).host}</strong>
          </p>
        )}
        <code className="mono">{url}</code>
      </div>
    </DialogFrame>
  )
}
