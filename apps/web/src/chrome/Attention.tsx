import { createContext, useContext } from 'react'
import type { AgentSummary } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { useLongPress } from '../theme/long-press.js'

export function Unread({ s }: { s: AgentSummary | undefined }) {
  const { t } = useI18n()
  if (!s?.unread) return null
  return (
    <span
      role="img"
      aria-label={t('agent.unread')}
      title={t('agent.unread')}
      style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)' }}
    />
  )
}

export function muteItems(store: PitterStore, t: Translate, hostId: string, scope: 'worktree' | 'session', id: string) {
  return (['always', 'hour', 'today', 'week', 'off'] as const).map((duration) => ({
    label: t(`agent.mute.${scope}.${duration}`),
    run: () => store.client.send({ v: 1, type: 'attention.mute', hostId, scope, id, duration }),
  }))
}

export const SessionMenu = createContext<
  ((s: AgentSummary, x: number, y: number, keyboard: boolean) => void) | undefined
>(undefined)
export function useSessionMenu(s?: AgentSummary) {
  const menu = useContext(SessionMenu)
  const press = useLongPress((x, y) => s && menu?.(s, x, y, false))
  if (!s || !menu) return {}
  return {
    ...press,
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      e.preventDefault()
      const b = e.currentTarget.getBoundingClientRect()
      menu(s, b.left, b.bottom, true)
    },
  }
}
