import { useAccessibility } from './accessibility'
import { haptics } from './haptics'
import { useEdge } from './columns'
import { End, Run } from './turn'
import { TalkOverlay } from './talk-overlay'
import { TalkDiff } from './talk-diff'
import { useNow } from './use-now'
import { MessageContext, MessageActions } from './message-actions'
import { UsageLimit } from './usage-limit'
import { messageCalendar, isPendingAsk, visibleRequest, type AgentItem } from '@pitter/protocol'
import { memo, useMemo, useState, useRef, useEffect } from 'react'
import { FlatList, Platform, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { lang, t } from '../i18n'
import type { Talk } from '../state/live'
import { awayFromLatest, talkGap, talkRows, type TalkRow } from '../state/talk'
import type { SessionRef } from '../state/views'
import { AskCard, RevealAnswer } from './ask'
import { Markdown } from './markdown'
import { SentImage } from './sent-image'
import { Note, openSession } from './parts'
import { Text, useColors } from './theme'
import { BUBBLE, SIZES, TALK_GRID } from './tokens'
import { Visual } from './visual'

const EDGE = SIZES['space.4']

/** A chat. The last message sticks to the bottom, and while reading above, the position holds even when new messages arrive. */
export function TalkList({
  session,
  talk,
  turnId,
  quote,
}: {
  session: SessionRef
  talk: Talk
  turnId?: string | undefined
  quote?: ((text: string) => void) | undefined
}) {
  const insets = useSafeAreaInsets()
  const edge = useEdge()
  const rows = useMemo(() => talkRows(talk.items).reverse(), [talk.items])
  const list = useRef<FlatList<TalkRow>>(null)
  const [away, setAway] = useState(false)
  const previous = useRef(false)
  const { reduced } = useAccessibility()
  const now = useNow()
  const calendar = useMemo(() => messageCalendar(lang, now, Intl.DateTimeFormat().resolvedOptions().timeZone), [now])
  const actions = useMemo(
    () => ({
      calendar,
      quote,
      reveal(id: string) {
        const index = rows.findIndex((row) => row.key === id)
        // Inverted list: the far edge is the visual top, including for a row taller than the viewport.
        if (index < 0 || !list.current) return
        haptics.select()
        list.current.scrollToIndex({ index, viewPosition: 1, animated: !reduced })
      },
    }),
    [calendar, quote, rows, reduced],
  )
  // Android scrolls a focused field in non-inverted coordinates. Keep the end of
  // its question (including Submit) visible after the keyboard and caret move.
  const revealAnswer = useMemo(() => {
    if (Platform.OS !== 'android') return undefined
    return (id: string) => {
      const index = rows.findIndex((row) => row.key === id)
      if (index < 0) return
      requestAnimationFrame(() => list.current?.scrollToIndex({ index, viewPosition: 0, animated: false }))
    }
  }, [rows])
  const target = turnId
    ? rows.findIndex(
        (r) => 'item' in r && (r.item.id === turnId || (r.item.kind === 'assistant' && r.item.turnId === turnId)),
      )
    : -1
  const [retry, setRetry] = useState(0)
  const focused = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!turnId) focused.current = undefined
    if (target < 0 || talk.phase !== 'live' || focused.current === turnId) return
    const timer = setTimeout(
      () => {
        focused.current = turnId
        list.current?.scrollToIndex({ index: target, animated: false, viewPosition: 0.5 })
      },
      retry ? 120 : 0,
    )
    return () => clearTimeout(timer)
  }, [target, turnId, talk.phase, retry])
  if (!rows.length && !talk.working)
    return (
      <View style={{ paddingHorizontal: edge }}>
        <Note>
          {t(
            talk.phase === 'loading'
              ? 'talk.connecting'
              : talk.phase === 'live'
                ? 'talk.empty'
                : talk.reason === 'end'
                  ? 'talk.closed'
                  : 'talk.ended',
          )}
        </Note>
      </View>
    )
  return (
    <MessageContext.Provider value={actions}>
      <View style={{ flex: 1 }}>
        <FlatList
          scrollEventThrottle={16}
          onScroll={({ nativeEvent }) => {
            const next = awayFromLatest(nativeEvent.contentOffset.y)
            if (next !== previous.current) {
              previous.current = next
              setAway(next)
            }
          }}
          ref={list}
          onScrollToIndexFailed={({ averageItemLength, index }) => {
            list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false })
            if (retry < 3) {
              focused.current = undefined
              setRetry(retry + 1)
            }
          }}
          inverted
          // Keep visible rows attached while the inverted viewport and streaming text resize together.
          removeClippedSubviews={false}
          data={rows}
          keyExtractor={(r) => r.key}
          renderItem={({ item, index }) => (
            <View style={{ marginTop: talkGap(rows[index + 1], item) }}>
              <RevealAnswer.Provider value={revealAnswer}>
                <Row row={item} session={session} live={talk.working && index === 0} />
              </RevealAnswer.Provider>
            </View>
          )}
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          ListHeaderComponentStyle={{ paddingTop: rows.length ? EDGE : 0 }}
          ListHeaderComponent={<End talk={talk} />}
          contentContainerStyle={{
            paddingVertical: EDGE,
            paddingLeft: edge + insets.left,
            paddingRight: edge + insets.right,
            width: '100%',
            maxWidth: SIZES['size.column'],
            alignSelf: 'center',
          }}
        />
        <TalkOverlay
          away={away}
          right={edge + insets.right}
          jump={(animated) => list.current?.scrollToOffset({ offset: 0, animated })}
        />
      </View>
    </MessageContext.Provider>
  )
}

const Row = memo(
  function Row({ row, session, live }: { row: TalkRow; session: SessionRef; live: boolean }) {
    if ('run' in row) return <Run items={row.run} live={live} />
    if (row.item.kind === 'turn' && row.item.reason === 'usage_limit')
      return <UsageLimit item={row.item} session={session} />
    if (row.item.kind === 'handoff') return <Handoff item={row.item} session={session} />
    return <Item item={row.item} session={session} live={live} />
  },
  (a, b) =>
    a.live === b.live &&
    ('run' in a.row && 'run' in b.row
      ? a.row.run.length === b.row.run.length && a.row.run.every((x, i) => x === (b.row as typeof a.row).run[i])
      : 'item' in a.row && 'item' in b.row && a.row.item === b.row.item),
)

function Handoff({ item, session }: { item: AgentItem; session: SessionRef }) {
  const link = item.handoff
  if (!link) return null
  const target = link.from.sessionId === session.sessionId ? link.to : link.from
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={() => openSession({ hostId: session.hostId, sessionId: target.sessionId })}
    >
      <Text>
        {t('control.record', { from: link.from.agent, to: link.to.agent, turns: link.turns, tools: link.tools })}
      </Text>
      <Text>
        {t(`control.${link.strategy}`)} · {t('control.omitted', link.omitted)} {link.edited && t('control.edited')} ·{' '}
        {t('control.link')}
      </Text>
    </Pressable>
  )
}
function UserMessage({ item, session }: { item: AgentItem; session: SessionRef }) {
  const colors = useColors()
  return (
    <View>
      <View style={{ ...BUBBLE, alignSelf: 'flex-end', gap: SIZES['space.1'], backgroundColor: colors.control }}>
        {!!item.images && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
            {(item.files ?? []).slice(0, item.images).map((name, i) => (
              <SentImage key={`${i}/${name}`} session={session} itemId={item.id} index={i} name={name} />
            ))}
          </View>
        )}
        {(item.files?.length ?? 0) > (item.images ?? 0) && (
          <Text kind="location" color="muted">
            {item.files!.slice(item.images ?? 0).join(', ')}
          </Text>
        )}
        {!!item.text && (
          <Text selectable color="strong" textBreakStrategy="simple">
            {visibleRequest(item.text)}
          </Text>
        )}
      </View>
      <MessageActions item={item} session={session} />
    </View>
  )
}

function Item({ item, session, live }: { item: AgentItem; session: SessionRef; live: boolean }) {
  const colors = useColors()
  switch (item.kind) {
    case 'user':
      return <UserMessage item={item} session={session} />
    case 'assistant':
      return (
        <View style={{ paddingLeft: TALK_GRID.indent }}>
          <View style={{ gap: SIZES['space.3'] }}>
            {(item.parts ?? [{ kind: 'text' as const, text: item.text ?? '' }]).map((p, i) =>
              p.kind === 'text' ? (
                <Markdown key={i} text={p.text} />
              ) : (
                <Visual key={`${i}/${p.file}`} session={session} file={p.file} title={p.title} over={p.over} />
              ),
            )}
          </View>
          <MessageActions item={item} live={live} />
        </View>
      )
    case 'approval':
    case 'question':
      return (
        <View
          style={{
            padding: SIZES['space.3'],
            borderRadius: SIZES['radius.card'],
            borderWidth: 1,
            borderColor: colors.lineSubtle,
            backgroundColor: item.kind === 'approval' && isPendingAsk(item) ? colors.needBg : colors.card,
          }}
        >
          <AskCard session={session} item={item} />
        </View>
      )
    case 'diff':
      return <TalkDiff item={item} />
    case 'status':
      return <Quiet>{item.text ?? item.label ?? ''}</Quiet>
    case 'turn':
      return <Quiet>{t('talk.turn', { state: item.label ?? '' })}</Quiet>
    default:
      return <Quiet>{t('talk.unknownItem', { kind: item.label ?? item.kind })}</Quiet>
  }
}

const Quiet = ({ children }: { children: string }) => (
  <Text kind="support" color="muted" style={{ paddingLeft: TALK_GRID.indent }} selectable>
    {children}
  </Text>
)
