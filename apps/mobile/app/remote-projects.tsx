import { noControl, type AgentItem } from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { type ComponentRef, useCallback, useRef, useState } from 'react'
import { Alert, ScrollView, View } from 'react-native'
import type { Credentials } from '../src/connection/api'
import {
  agents,
  available,
  type Agent,
  type Grant,
  type Mutation,
  type Snapshot,
  type Target,
} from '../src/connection/execution'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Choice, Field } from '../src/ui/field'
import { agentName } from '../src/ui/names'
import { Button, Card, Note, Screen, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useExecution } from '../src/ui/use-execution'

const gap = SIZES['space.3']
type Controls = { sending: boolean; send: (action: Mutation) => void }

export default function Projects() {
  const { session } = useConnection()
  const [attempt, reload] = useState(0)
  const [target, choose] = useState<Target>()
  if (session.kind !== 'paired') return <Waiting />
  const c = session.credentials
  return target ? (
    <RemoteSession c={c} target={target} leave={() => choose(undefined)} />
  ) : (
    <ProjectList key={attempt} c={c} choose={choose} reload={() => reload((n) => n + 1)} />
  )
}

function ProjectList({ c, choose, reload }: { reload: () => void; c: Credentials; choose: (target: Target) => void }) {
  const [list, set] = useState<Grant[] | null>()
  useFocusEffect(
    useCallback(() => {
      let active = true
      set(undefined)
      available(c).then(
        (value) => {
          if (active) set(value)
        },
        () => {
          if (active) set(null)
        },
      )
      return () => {
        active = false
      }
    }, [c]),
  )
  return (
    <Screen back title={t('remote.projects')}>
      <View style={{ gap }}>
        {list === undefined ? (
          <Waiting />
        ) : list === null ? (
          <Note>{t('remote.listFailed')}</Note>
        ) : list.length === 0 ? (
          <Note>{t('remote.empty')}</Note>
        ) : (
          list.map((grant) => (
            <Card key={grant.id}>
              <View style={{ padding: gap, gap }}>
                <Text kind="row-title" color="strong">
                  {grant.project}
                </Text>
                <Text kind="support" color="muted">
                  {grant.name}
                </Text>
                {grant.capabilities.includes('terminal') && (
                  <Button label={t('floor.terminal')} onPress={() => choose({ grant, mode: 'terminal' })} />
                )}
                {grant.capabilities.includes('chat') && (
                  <Button label={t('floor.chat')} onPress={() => choose({ grant, mode: 'chat' })} />
                )}
              </View>
            </Card>
          ))
        )}
        {list !== undefined && <Button label={t('errors.reload')} onPress={reload} />}
      </View>
    </Screen>
  )
}

function RemoteSession({ c, target, leave }: { c: Credentials; target: Target; leave: () => void }) {
  const { state, send, reconnect } = useExecution(c, target)
  const { grant } = target
  return (
    <Screen back title={grant.project} subtitle={grant.name}>
      <View style={{ gap }}>
        <Button label={t('remote.choose')} onPress={leave} />
        {state === 'loading' ? (
          <Waiting />
        ) : state === 'offline' ? (
          <Note action={<Button label={t('remote.reconnect')} onPress={reconnect} />}>{t('remote.offline')}</Note>
        ) : (
          <SessionView snapshot={state.snapshot} sending={state.sending} send={send} />
        )}
      </View>
    </Screen>
  )
}

function SessionView({ snapshot, ...controls }: Controls & { snapshot: Snapshot }) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  return (
    <>
      {('output' in snapshot ? snapshot.output.length > 0 : snapshot.items.length > 0) && (
        <Card>
          <ScrollView
            ref={scroll}
            nestedScrollEnabled
            style={{ maxHeight: 340 }}
            contentContainerStyle={{ padding: gap, gap }}
            onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
          >
            {'output' in snapshot ? (
              <Text selectable kind="code">
                {plainOutput(snapshot.output)}
              </Text>
            ) : (
              snapshot.items.map((item) => <Message key={item.id} item={item} {...controls} />)
            )}
          </ScrollView>
        </Card>
      )}
      {'output' in snapshot ? (
        <Terminal open={snapshot.open} {...controls} />
      ) : (
        <Chat open={snapshot.open} working={snapshot.working} {...controls} />
      )}
    </>
  )
}

function plainOutput(raw: string) {
  // oxlint-disable-next-line no-control-regex -- Strip CSI and OSC sequences while keeping terminal line breaks.
  const ansi = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\))/g
  return raw.replace(ansi, '').split(/\r?\n/).map(noControl).join('\n')
}

function Terminal({ open, sending, send }: Controls & { open: boolean }) {
  const [line, setLine] = useState('')
  if (!open)
    return (
      <Button
        label={t('remote.startTerminal')}
        kind="primary"
        busy={sending}
        onPress={() => send({ op: 'terminal.open', cols: 80, rows: 24 })}
      />
    )
  return (
    <>
      <Field
        label={t('remote.command')}
        autoCapitalize="none"
        editable={!sending}
        value={line}
        onChangeText={setLine}
      />
      <Button
        label={t('remote.run')}
        kind="primary"
        disabled={sending || !line}
        onPress={() => {
          send({ op: 'terminal.input', data: line + '\r' })
          setLine('')
        }}
      />
      <Button
        label={t('remote.interrupt')}
        disabled={sending}
        onPress={() => send({ op: 'terminal.input', data: '\x03' })}
      />
      <Button
        label={t('term.end')}
        disabled={sending}
        onPress={() =>
          Alert.alert(t('term.endTitle'), t('term.endHelp'), [
            { text: t('settings.cancel'), style: 'cancel' },
            { text: t('term.end'), style: 'destructive', onPress: () => send({ op: 'terminal.close' }) },
          ])
        }
      />
    </>
  )
}

function Chat({ open, working, sending, send }: Controls & { open: boolean; working: boolean }) {
  const [agent, pick] = useState<Agent>('codex')
  const [text, setText] = useState('')
  return (
    <>
      {!open && (
        <>
          <Text kind="section">{t('remote.agent')}</Text>
          <Card>
            {agents.map((id, i) => (
              <Choice
                key={id}
                first={i === 0}
                label={agentName(id)}
                disabled={sending}
                on={agent === id}
                onPress={() => pick(id)}
              />
            ))}
          </Card>
        </>
      )}
      <Field label={t('remote.message')} multiline editable={!sending} value={text} onChangeText={setText} />
      {working ? (
        <Button label={t('talk.stop')} disabled={sending} onPress={() => send({ op: 'chat.stop' })} />
      ) : (
        <Button
          kind="primary"
          label={t('talk.send')}
          disabled={sending || !text.trim()}
          onPress={() => {
            send(open ? { op: 'chat.send', text } : { op: 'chat.start', text, agent })
            setText('')
          }}
        />
      )}
    </>
  )
}

function Message({ item, sending, send }: Controls & { item: AgentItem }) {
  const { approval } = item
  if (approval?.state === 'pending' && !item.historical) {
    const options = approval.options.filter((x) => x.intent === 'allow_once' || x.intent === 'reject_once')
    return (
      <View style={{ gap }}>
        <Text kind="row-title">{approval.title}</Text>
        {[approval.description, approval.detail, approval.reason, approval.requiredPath].map((line, i) =>
          line ? (
            <Text key={i} selectable>
              {line}
            </Text>
          ) : null,
        )}
        {options.length === 0 && <Text>{t('remote.review')}</Text>}
        {options.map((option) => (
          <Button
            key={option.id}
            disabled={sending}
            label={t(option.intent === 'allow_once' ? 'remote.allowOnce' : 'remote.rejectOnce')}
            onPress={() => send({ op: 'chat.approve', itemId: item.id, revision: item.revision, optionId: option.id })}
          />
        ))}
      </View>
    )
  }
  if (item.ask?.state === 'pending' && !item.historical) return <Text>{t('remote.review')}</Text>
  if (!item.text || !['user', 'assistant'].includes(item.kind)) return null
  return (
    <View>
      <Text kind="caption" color="muted">
        {t(item.kind === 'user' ? 'remote.you' : 'remote.reply')}
      </Text>
      <Text selectable>{item.text}</Text>
    </View>
  )
}
