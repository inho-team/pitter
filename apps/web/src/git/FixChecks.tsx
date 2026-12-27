import type { PullRequest, ReviewCheck } from '@pitter/protocol'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { checkMessage, current, stateOf } from './checks.js'
import { SendToAgent } from './SendToAgent.js'

export function FixChecks({
  store,
  worktree,
  pr,
  checks,
  touch = false,
  onOpened,
}: {
  store: PitterStore
  worktree: WorktreeRef
  pr: PullRequest
  checks: ReviewCheck[]
  touch?: boolean
  onOpened?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<{ signature: string; text: string }>()
  const failed = current(checks).filter((c) => stateOf(c) === 'fail')
  if (!failed.length) return null
  const signature = JSON.stringify([pr.url, pr.head, failed])
  return (
    <>
      <button
        aria-label={t('ci.fix')}
        style={{ color: 'var(--redtext)', minHeight: touch ? 44 : 32, fontWeight: 600 }}
        onClick={() => setDraft({ signature, text: failed.map((c) => checkMessage(t, pr, c, null)).join('\n\n') })}
      >
        {t('ci.fail', { n: failed.length, total: current(checks).length })} · {t('ci.fix')}
      </button>
      {draft?.signature === signature &&
        createPortal(
          <SendToAgent
            store={store}
            worktree={worktree}
            title={t('ci.handTitle')}
            initial={draft.text}
            onClose={() => setDraft(undefined)}
            onOpened={onOpened}
          />,
          document.body,
        )}
    </>
  )
}
