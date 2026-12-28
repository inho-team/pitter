import { ASSISTANT_ID, memberLabel } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useAsks, useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { dmSections } from '../../src/state/dms'
import { askTitle } from '../../src/state/talk'
import { botsView, type BotRow } from '../../src/state/views'
import { useBotDoor } from '../../src/ui/dm'
import { FilterButton, FilterNote } from '../../src/ui/filter'
import { FloatButton, FloatSpace, HeadSearch, MeButton } from '../../src/ui/head'
import { CountBadge, Divider, GroupTitle } from '../../src/ui/list-row'
import { AddPeople, RowActions } from '../../src/ui/row-actions'
import { assistantName } from '../../src/ui/names'
import { EDGE, Face, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text, useColors, useLargeText } from '../../src/ui/theme'
import { PRESS, SIZES } from '../../src/ui/tokens'
import { useNow } from '../../src/ui/use-now'
import { stamp } from '../../src/ui/when'

const SHOWS = ['all', 'need', 'work'] as const
type Show = (typeof SHOWS)[number]
type Person = { row: BotRow; assistant: boolean }

/** Conversations with Bots: faces on top, last messages below. */
export default function Dms() {
  const { lists, phase } = useConnection()
  const rooms = useRooms()
  const now = useNow()
  const [show, setShow] = useState<Show>('all')
  const view = botsView(lists)
  const sections = dmSections(view.sections, rooms.data)
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  // Assign shared Bots before filtering or folding. Folding their first team hides them in every team.
  const seen = new Set<string>()
  const fits = (r: BotRow) => show === 'all' || r.status === show
  const assistant = view.assistant && { ...view.assistant, name: assistantName(lists) }
  const people: Person[] = assistant ? [{ row: assistant, assistant: true }] : []
  const groups = sections
    .map((section) => {
      const rows = section.rows.filter((row) => {
        if (section.kind === 'loose') return fits(row)
        const id = row.memberId ?? row.key
        if (seen.has(id)) return false
        seen.add(id)
        people.push({ row, assistant: false })
        return fits(row)
      })
      return { ...section, rows, emptyTeam: section.kind === 'team' && !section.rows.length }
    })
    .filter((section) => section.rows.length || (show === 'all' && section.emptyTeam))
  const shownAssistant = assistant && fits(assistant) ? assistant : undefined
  const names: Record<Show, string> = { all: t('filter.all'), need: t('status.need'), work: t('status.work') }
  return (
    <Screen
      brand
      title={t('tab.dms')}
      linked={!!lists.teams}
      action={
        <View style={{ flexDirection: 'row' }}>
          <AddPeople disabled={!lists.teams || phase.kind !== 'connected'} />
          <MeButton />
        </View>
      }
      below={
        <HeadSearch>
          <FilterButton ids={SHOWS} names={names} value={show} onChange={setShow} />
        </HeadSearch>
      }
      floating={
        lists.teams && <FloatButton icon="compose" label={t('bots.compose')} onPress={() => router.push('/new')} />
      }
    >
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {phase.kind !== 'connected' && <Waiting />}
          {show !== 'all' && <FilterNote name={names[show]} onClear={() => setShow('all')} />}
          {show === 'all' && people.length > 0 && (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -EDGE, flexGrow: 0 }}
                contentContainerStyle={{ gap: EDGE, paddingHorizontal: EDGE, paddingBottom: SIZES['space.1'] }}
              >
                {people.map((p) => (
                  <Bust key={p.row.key} {...p} />
                ))}
              </ScrollView>
              <Divider />
            </>
          )}
          {show === 'all' && !people.length && !groups.length && (
            <Note title={t('bots.emptyTitle')}>{t('bots.emptyHelp')}</Note>
          )}
          {shownAssistant && <Chat row={shownAssistant} assistant now={now} />}
          {groups.map(({ key, kind, name, rows }) => {
            const title = name ?? t(kind === 'loose' ? 'bots.loose' : 'team.noTeam')
            const count = t('team.count', { n: rows.length })
            const open = !folded[key]
            return (
              <View key={key}>
                <RowActions target={kind === 'team' ? { kind, id: key, name: title } : undefined}>
                  {(hold) => (
                    <GroupTitle
                      {...hold}
                      title={kind === 'team' ? title + ' · ' + count : title}
                      say={kind === 'team' ? title + ', ' + count : title}
                      open={open}
                      toggle={() => setFolded((prev) => ({ ...prev, [key]: open }))}
                    />
                  )}
                </RowActions>
                {open && rows.map((row) => <Chat key={row.key} row={row} assistant={false} now={now} />)}
              </View>
            )
          })}
          {show !== 'all' && !shownAssistant && !groups.length && (
            <Text kind="support" color="muted">
              {t('home.none')}
            </Text>
          )}
          <FloatSpace />
        </>
      )}
    </Screen>
  )
}

/** One face in the top row. */
function Bust({ row, assistant }: Person) {
  const { open } = useBotDoor(row)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, ${t(`status.${row.status}`)}`}
      disabled={!open}
      onPress={open}
      style={({ pressed }) => ({
        width: 64,
        alignItems: 'center',
        gap: SIZES['space.2'],
        opacity: pressed ? PRESS.button.opacity : 1,
      })}
    >
      <Face iconId={row.iconId} name={row.name} color={row.color} assistant={assistant} size={56} status={row.status} />
      <Text kind="meta" numberOfLines={1} maxFontSizeMultiplier={1.5}>
        {row.name}
      </Text>
    </Pressable>
  )
}

/** One conversation. Shows up to two lines of the last message. */
function Chat({ row, assistant, now }: Person & { now: number }) {
  const colors = useColors()
  const large = useLargeText()
  const { open, on } = useBotDoor(row)
  const asks = (useAsks() ?? []).filter(
    (a) => a.hostId === row.session?.hostId && a.sessionId === row.session.sessionId,
  )
  const need = row.status === 'need'
  const said = need && asks[0] ? askTitle(asks[0].item) : (row.text ?? t(`bots.line.${row.status}`))
  const text = need && row.terminal ? `${said} ${t('bots.answerInTerminal')}` : said
  const when = row.at === undefined ? undefined : stamp(row.at, now)
  const tag = assistant ? t('bots.assistant') : row.lead ? t('bots.lead') : undefined
  const id = assistant ? ASSISTANT_ID : row.memberId
  return (
    <RowActions target={id ? { kind: 'bot', id, name: row.name } : undefined}>
      {(hold) => (
        <Pressable
          {...hold}
          accessibilityRole={open ? 'button' : 'text'}
          accessibilityLabel={[memberLabel(row), tag, t(`status.${row.status}`), when, text].filter(Boolean).join(', ')}
          accessibilityState={{ selected: on }}
          disabled={!open}
          onPress={open}
          style={({ pressed }) => ({
            marginHorizontal: -EDGE,
            paddingHorizontal: EDGE,
            paddingVertical: SIZES['space.3'],
            flexDirection: 'row',
            gap: SIZES['radius.tile'],
            backgroundColor: pressed || on ? colors.control : undefined,
          })}
        >
          <Face
            iconId={row.iconId}
            name={row.name}
            color={row.color}
            assistant={assistant}
            size={42}
            status={row.status}
          />
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: large ? 'column' : 'row', gap: large ? 0 : SIZES['space.2'] }}>
              <View style={{ flex: large ? undefined : 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text kind={need ? 'name' : 'row-title'} color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {memberLabel(row)}
                </Text>
                {tag && (
                  <View style={{ paddingHorizontal: 6, borderRadius: 5, backgroundColor: colors.control }}>
                    <Text kind="caption" color="muted">
                      {tag}
                    </Text>
                  </View>
                )}
              </View>
              {when && (
                <Text kind="meta" color="muted">
                  {when}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SIZES['space.3'] }}>
              <Text kind="preview" color={need ? 'strong' : 'muted'} numberOfLines={2} style={{ flex: 1 }}>
                {text.replace(/\s+/g, ' ')}
              </Text>
              {need && <CountBadge count={Math.max(1, asks.length)} />}
            </View>
          </View>
        </Pressable>
      )}
    </RowActions>
  )
}
