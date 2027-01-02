import type { ComputerAsk } from '@pitter/protocol'
import { View } from 'react-native'
import { t } from '../i18n'
import { controlId, type ControlItem } from '../state/control'
import { isOpen } from '../state/layout'
import { useGo, useOpened } from './columns'
import { Button, Card, Row, SectionTitle, StatusLabel } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

const controlHref = (id: string) => ({ pathname: '/control/[id]' as const, params: { id } })

const reads = (ask: ComputerAsk) => ask.kind === 'use' && ask.access === 'computer:read'

export function controlTitle(c: ControlItem): string {
  if (c.kind === 'denied')
    return t(c.use.access === 'computer:read' ? 'computer.deniedRead' : 'computer.denied', {
      app: c.use.app.name,
      host: c.use.host,
    })
  const { ask } = c
  return t(reads(ask) ? 'computer.ask.read' : ask.kind === 'use' ? 'computer.ask.use' : 'computer.ask.front', {
    app: ask.app.name,
    host: ask.host,
  })
}

/** What allowing this request means, one line each. */
export function controlFacts(ask: ComputerAsk): string[] {
  if (ask.kind === 'front')
    return [
      [
        `${t(`computer.act.${ask.action}`)}${ask.on ? `: ${ask.on}` : ''}`,
        ask.chars !== undefined && t('computer.ask.chars', { n: ask.chars }),
      ]
        .filter(Boolean)
        .join(' '),
      t('computer.ask.frontMeaning'),
    ]
  const read = reads(ask)
  return [
    !read && !ask.running && t('computer.ask.closed', { launch: ask.launch ?? ask.app.id }),
    !read && ask.running && ask.launch && t('computer.ask.launch', { launch: ask.launch }),
    ask.browser && t(read ? 'computer.ask.readBrowser' : 'computer.ask.browser'),
    t(read ? 'computer.ask.readMeaning' : 'computer.ask.useMeaning'),
  ].filter((line): line is string => !!line)
}

/** Waiting requests as rows. The answer is given on the request's own screen, after unlocking. */
export function ControlSection({ asks }: { asks: ComputerAsk[] }) {
  const go = useGo()
  const opened = useOpened()
  if (!asks.length) return null
  return (
    <>
      <SectionTitle>{t('activity.computer')}</SectionTitle>
      <Card>
        {asks.map((ask, i) => {
          const title = controlTitle({ kind: 'ask', ask })
          return (
            <Row
              key={ask.id}
              first={i === 0}
              on={isOpen(opened, 'control/[id]', { id: ask.id })}
              label={title}
              onPress={() => go(controlHref(ask.id))}
            >
              <Text kind="row-title" color="strong" numberOfLines={3} style={{ flex: 1 }}>
                {title}
              </Text>
              <StatusLabel status="need" />
            </Row>
          )
        })}
      </Card>
    </>
  )
}

/** Above the chat input: what this chat's bot asked for or was denied. */
export function ControlStrip({ items }: { items: ControlItem[] }) {
  const go = useGo()
  return (
    <View style={{ gap: SIZES['space.2'], paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}>
      {items.map((c) => (
        <Button
          key={controlId(c)}
          kind={c.kind === 'ask' ? 'primary' : 'secondary'}
          label={controlTitle(c)}
          onPress={() => go(controlHref(controlId(c)))}
        />
      ))}
    </View>
  )
}
