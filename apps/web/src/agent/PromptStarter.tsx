import { useEffect, useLayoutEffect, useState } from 'react'
import { refinementModel, type DraftLayers } from '@pitter/protocol'
import { DraftRequest, starterControls, type StarterField, type StarterState } from '@pitter/app-core/prompt-starter'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export function PromptStarter(field: StarterField & { store?: PitterStore | undefined }) {
  return field.store ? <Connected {...field} store={field.store} /> : <Controls {...field} available={false} />
}

function Connected({ store, ...field }: StarterField & { store: PitterStore }) {
  const available = usePitter(
    store,
    (s) => !s.disconnected && !!refinementModel(s.hosts, (id) => s.agentsAvailable[id]),
  )
  return <Controls {...field} store={store} available={available} />
}

function Controls(field: StarterField & { store?: PitterStore | undefined; available: boolean }) {
  const { lang, t } = useI18n()
  const { host, worktree, busy, text, available, attachments } = field
  const settings = field.store?.client.settings
  const scope = JSON.stringify([host, worktree])
  const [loaded, setLayers] = useState<{ scope: string; layers: DraftLayers }>()
  const layers = loaded?.scope === scope ? loaded.layers : {}
  const [state, set] = useState<StarterState>({})
  const [request] = useState(() => new DraftRequest())
  useEffect(() => {
    let live = true
    settings?.templates?.(host && worktree ? { host, worktree } : { personal: true }).then(
      (v) => {
        if (live) setLayers({ scope, layers: v })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [settings, host, worktree, scope])
  useLayoutEffect(() => {
    request.bind(field.onChange)
  })
  useLayoutEffect(() => {
    return () => {
      request.invalidate()
      set((s) => (s.pending ? { ...s, pending: false } : s))
    }
  }, [request, text, busy, host, worktree, available, attachments, lang])
  const ui = starterControls(field, layers, lang, state, set, request, available ? settings?.refinePrompt : undefined)
  return (
    <div style={{ display: 'grid', gap: 4, fontSize: 12, color: 'var(--muted)' }}>
      <div role="group" aria-label={t('starter.mode')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {ui.choices.map((c) => (
          <button
            type="button"
            className="ui-btn"
            key={c.name}
            disabled={c.disabled}
            aria-pressed={c.selected}
            onClick={c.press}
            style={{ borderRadius: 16, borderColor: c.selected ? 'var(--accent)' : undefined, fontSize: 12 }}
          >
            {t(`draft.${c.name}`)}
          </button>
        ))}
      </div>
      {ui.checkpoint && <span>{t('starter.gate')}</span>}
      {ui.dismiss && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <span>{t('starter.hint')}</span>
          {ui.refine && (
            <button
              type="button"
              className="ui-btn"
              disabled={busy || state.pending}
              aria-busy={state.pending}
              onClick={ui.refine}
            >
              {t('starter.refine')}
            </button>
          )}
          <button type="button" aria-label={t('starter.dismiss')} onClick={ui.dismiss}>
            ×
          </button>
        </div>
      )}
    </div>
  )
}
