import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { cardEdges } from '../src/ui/screen-content'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { ticketsView } from '../src/state/views'
import { Button, Card, Note, openTicket, Row, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Text } from '../src/ui/theme'

export default function Tickets() {
  const { lists } = useConnection()
  const { roomId } = useLocalSearchParams<{ roomId?: string }>()
  const [all, setAll] = useState(false)
  const groups = ticketsView(
    roomId && !all && lists.tickets ? { ...lists, tickets: lists.tickets.filter((k) => k.roomId === roomId) } : lists,
  )
  const create = () => router.push({ pathname: '/ticket/[id]', params: { id: 'new', ...(roomId ? { roomId } : {}) } })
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
              <Row first={i === 0} onPress={() => openTicket(r.id)}>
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
      back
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
