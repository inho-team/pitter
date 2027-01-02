import { useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { cardEdges } from '../src/ui/screen-content'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { isOpen } from '../src/state/layout'
import { ticketsView } from '../src/state/views'
import { useGo, useOpened, useSide } from '../src/ui/columns'
import { MeButton } from '../src/ui/head'
import { Button, Card, Note, Row, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'

export default function Tickets() {
  const { lists } = useConnection()
  const go = useGo()
  const opened = useOpened()
  const side = useSide()
  const params = useLocalSearchParams<{ roomId?: string }>()
  const roomId = side ? undefined : params.roomId
  const [all, setAll] = useState(false)
  const groups = ticketsView(
    roomId && !all && lists.tickets ? { ...lists, tickets: lists.tickets.filter((k) => k.roomId === roomId) } : lists,
  )
  const create = () => go({ pathname: '/ticket/[id]', params: { id: 'new', ...(roomId ? { roomId } : {}) } })
  return (
    <Screen
      list={groups.flatMap((g) => [
        {
          key: 'title/' + g.status,
          render: () => <SectionTitle>{`${t(`tickets.${g.status}`)} ${g.rows.length}`}</SectionTitle>,
        },
        ...g.rows.map((r, i) => ({
          key: 'ticket/' + r.id,
          render: () => (
            <Card style={cardEdges(i, g.rows.length)}>
              <Row
                first={i === 0}
                on={isOpen(opened, 'ticket/[id]', { id: r.id })}
                onPress={() => go({ pathname: '/ticket/[id]', params: { id: r.id } })}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text color="strong">{r.title}</Text>
                  <Text kind="location" color="muted">
                    {`${r.key} · ${r.assignee ?? t('tickets.unassigned')}`}
                  </Text>
                </View>
              </Row>
            </Card>
          ),
        })),
      ])}
      {...(side ? { brand: true, action: <MeButton /> } : { back: true })}
      title={t('tab.tickets')}
      linked={!!lists.tickets}
    >
      {!lists.tickets ? (
        <Waiting />
      ) : (
        <>
          {!!roomId && <Button label={t(all ? 'ticket.thisRoom' : 'ticket.allRooms')} onPress={() => setAll(!all)} />}
          <Button label={t('ticket.new')} onPress={create} />
          {groups.length === 0 && <Note>{t('tickets.empty')}</Note>}
        </>
      )}
    </Screen>
  )
}
