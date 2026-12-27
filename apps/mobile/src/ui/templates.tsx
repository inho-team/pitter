import { DraftLayers, DraftName, resolveDraft, starter, type DraftTarget } from '@pitter/protocol'
import { useState } from 'react'
import { View } from 'react-native'
import { call } from '../connection/api'
import { useConnection } from '../connection/provider'
import { lang, t } from '../i18n'
import { Button, Card, SectionTitle } from './parts'
import { Text } from './theme'

function preview(layers: DraftLayers, name: DraftName) {
  const { source, draft } = resolveDraft(layers, name)
  return source === 'default' ? starter(name, lang).body : draft.body
}

export function TemplateCard() {
  const { session, lists } = useConnection()
  const [open, toggle] = useState(false)
  const [layers, set] = useState<DraftLayers>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const [label, select] = useState('')
  if (session.kind !== 'paired') return null
  const { origin, token } = session.credentials
  async function load(target: DraftTarget, title: string) {
    wait(true)
    fail(false)
    set(undefined)
    select(title)
    try {
      set(DraftLayers.parse(await call(fetch, origin, '/api/v1/templates', { method: 'POST', token, body: target })))
    } catch {
      fail(true)
    } finally {
      wait(false)
    }
  }
  return (
    <Card>
      <Button label={t('draft.title')} onPress={() => toggle(!open)} />
      {open && (
        <>
          <Button
            busy={busy}
            label={t('draft.personal')}
            onPress={() => void load({ personal: true }, t('draft.personal'))}
          />
          {lists.hosts?.flatMap(
            (h) =>
              lists.trees[h.id]?.repos
                .filter((r) => !r.kind)
                .map((r) => {
                  const title = h.name + ' · ' + r.name
                  return (
                    <Button
                      key={JSON.stringify([h.id, r.id])}
                      busy={busy}
                      label={title}
                      onPress={() => void load({ host: h.id, project: r.id }, title)}
                    />
                  )
                }) ?? [],
          )}
          {error && (
            <Text kind="support" color="need">
              {t('draft.error')}
            </Text>
          )}
          {layers && <SectionTitle>{label}</SectionTitle>}
          {layers &&
            DraftName.options.map((n) => (
              <View key={n}>
                <SectionTitle>{t(`draft.${n}`)}</SectionTitle>
                <Text kind="support">{preview(layers, n)}</Text>
              </View>
            ))}
        </>
      )}
    </Card>
  )
}
