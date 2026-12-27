import { useEffect, useLayoutEffect, useState } from 'react'
import { View } from 'react-native'
import { DraftLayers, refinementModel, type RefinePrompt } from '@pitter/protocol'
import { DraftRequest, starterControls, type StarterField, type StarterState } from '@pitter/app-core/prompt-starter'
import { call } from '../connection/api'
import { useConnection } from '../connection/provider'
import { lang, t } from '../i18n'
import { Button } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

export function PromptStarter(field: StarterField) {
  const { session, phase, lists } = useConnection()
  const credentials = session.kind === 'paired' && phase.kind === 'connected' ? session.credentials : undefined
  const { origin, token } = credentials ?? {}
  const { host, worktree, busy, text, attachments } = field
  const available = !!credentials && !!refinementModel(lists.hosts ?? [], (id) => lists.available[id])
  const scope = JSON.stringify([host, worktree, origin])
  const [loaded, setLayers] = useState<{ scope: string; layers: DraftLayers }>()
  const layers = loaded?.scope === scope ? loaded.layers : {}
  const [state, set] = useState<StarterState>({})
  const [request] = useState(() => new DraftRequest())
  useEffect(() => {
    let live = true
    if (!origin || !token) return
    const body = host && worktree ? { host, worktree } : { personal: true }
    void call(fetch, origin, '/api/v1/templates', { method: 'POST', token, body }).then(
      (value) => {
        const parsed = DraftLayers.safeParse(value)
        if (live && parsed.success) setLayers({ scope, layers: parsed.data })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [origin, token, host, worktree, scope])
  useLayoutEffect(() => {
    request.bind(field.onChange)
  })
  useLayoutEffect(() => {
    return () => {
      request.invalidate()
      set((s) => (s.pending ? { ...s, pending: false } : s))
    }
  }, [request, text, busy, host, worktree, available, attachments, origin, token])
  const refine =
    available && credentials
      ? (body: RefinePrompt) =>
          call(fetch, credentials.origin, '/api/v1/templates/refine', {
            method: 'POST',
            token: credentials.token,
            body,
            timeoutMs: 185000,
          })
      : undefined
  const ui = starterControls(field, layers, lang, state, set, request, refine)
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        {ui.choices.map((c) => (
          <Button
            key={c.name}
            label={t(`draft.${c.name}`)}
            selected={c.selected}
            kind={c.selected ? 'primary' : 'secondary'}
            disabled={c.disabled}
            onPress={c.press}
          />
        ))}
      </View>
      {ui.checkpoint && (
        <Text kind="support" color="muted" numberOfLines={1} adjustsFontSizeToFit>
          {t('starter.gate')}
        </Text>
      )}
      {ui.dismiss && (
        <>
          <Text kind="support" color="muted" numberOfLines={1} adjustsFontSizeToFit>
            {t('starter.hint')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
            {ui.refine && (
              <Button label={t('starter.refine')} busy={!!state.pending} disabled={busy} onPress={ui.refine} />
            )}
            <Button label={t('starter.dismiss')} onPress={ui.dismiss} />
          </View>
        </>
      )}
    </View>
  )
}
