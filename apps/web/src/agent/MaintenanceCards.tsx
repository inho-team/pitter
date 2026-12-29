import { ActionButton } from '../theme/ActionButton.js'
import { reviewDraft, type SeenModel, type MemoryNotice, type MaintenanceAction } from '@pitter/protocol'
import { useState } from 'react'
import { usePitter, worktreeOptions, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { layers } from '../theme/layers.js'

export function MaintenanceCards({
  store,
  settings,
  onClose,
}: {
  store: PitterStore
  settings?: boolean
  onClose?: () => void
}) {
  const { lang, t } = useI18n()
  const state = usePitter(store, (s) => s.maintenance)
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const offline = usePitter(store, (s) => s.disconnected)
  const [busy, setBusy] = useState(false)
  const agents = usePitter(store, (s) => s.agents)
  // Keep the path to a pending question clear, including after a narrow viewport switch.
  const needsAnswer = Object.values(agents).some((list) => list.some((a) => !a.hidden && a.status === 'attention'))
  if (!state || offline || (!settings && needsAnswer)) return null
  const memory = settings ? undefined : state.memories[0]
  const models = settings ? state.models : state.models.filter((m) => m.status === 'new').slice(0, 1)
  if (!memory && !models.length) return null
  const fallback = worktreeOptions(hosts, trees).find((p) => p.host.isLocal && p.host.state === 'connected')
  function act(item: SeenModel | MemoryNotice, action: MaintenanceAction['action'], open = false) {
    if (busy) return
    setBusy(true)
    store
      .maintenance(item.id, action)
      .then(() => {
        if (!open) return
        const place = item.place ?? fallback
        if (!place) return
        const model = 'status' in item ? item.id : item.model
        const text = reviewDraft(model ?? '', state?.folders ?? [], lang === 'ko', 'lines' in item)
        store.startAgent(place, item.agent, text, { model })
        onClose?.()
      })
      .catch(() => store.notify(new Error(t('maintenance.error'))))
      .finally(() => setBusy(false))
  }
  return (
    <section
      aria-live="polite"
      style={
        settings
          ? {}
          : {
              position: 'fixed',
              right: 16,
              top: 56,
              maxHeight: 'calc(100dvh - 80px)',
              boxSizing: 'border-box',
              overflowY: 'auto',
              width: 'min(390px,90vw)',
              padding: 16,
              zIndex: layers.overlay,
              background: 'var(--panel)',
              border: '1px solid var(--line)',
              borderRadius: 12,
              boxShadow: 'var(--card-shadow)',
            }
      }
    >
      {settings && <h3 className="settings-caption">{t('maintenance.models')}</h3>}
      {memory ? (
        <>
          <p>{t(memory.changed ? 'maintenance.changed' : 'maintenance.large', { name: memory.name })}</p>
          <ActionButton variant="primary" disabled={busy} onClick={() => act(memory, 'backup', true)}>
            {t('maintenance.backup')}
          </ActionButton>
          <ActionButton disabled={busy} onClick={() => act(memory, 'dismiss')}>
            {t('maintenance.later')}
          </ActionButton>
        </>
      ) : (
        models.map((m) => (
          <div key={m.id} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
            <strong>{settings ? m.id : t('maintenance.title', { model: m.id })}</strong>
            {!settings && <p>{t('maintenance.body')}</p>}
            <ActionButton
              variant="primary"
              disabled={busy || !(m.place ?? fallback)}
              onClick={() => act(m, 'later', true)}
            >
              {t('maintenance.open')}
            </ActionButton>
            {settings ? (
              m.status === 'muted' && (
                <ActionButton disabled={busy} onClick={() => act(m, 'new')}>
                  {t('maintenance.unmute')}
                </ActionButton>
              )
            ) : (
              <>
                <ActionButton disabled={busy} onClick={() => act(m, 'later')}>
                  {t('maintenance.later')}
                </ActionButton>
                <ActionButton disabled={busy} onClick={() => act(m, 'muted')}>
                  {t('maintenance.mute')}
                </ActionButton>
              </>
            )}
          </div>
        ))
      )}
    </section>
  )
}
