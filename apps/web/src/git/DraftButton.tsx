import { resolveDraft } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export function DraftButton({
  client,
  host,
  worktree,
  disabled,
  insert,
}: {
  client: PitterClient['settings']
  host: string
  worktree: string
  disabled: boolean
  insert: (s: string) => void
}) {
  const { t } = useI18n()
  const [body, set] = useState('')
  useEffect(() => {
    let live = true
    client?.templates?.({ host, worktree }).then(
      (layers) => {
        if (live) set(resolveDraft(layers, 'pr_body').draft.body)
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [client, host, worktree])
  return body ? (
    <button type="button" disabled={disabled} onClick={() => insert(body)}>
      {t('draft.insert')}
    </button>
  ) : null
}
