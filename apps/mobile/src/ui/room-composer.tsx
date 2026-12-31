import { useEdge } from './columns'
import type { ChannelMessage, Room } from '@pitter/protocol'
import { useRef, useState, type ComponentRef } from 'react'
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection, useRooms } from '../connection/provider'
import { josa, t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { gate } from '../state/press'
import { newId, originalRecipient, roomTargets } from '../state/rooms'
import { haptics } from './haptics'
import { dmPlace } from '../state/dms'
import { Icon, type IconName } from './icons'
import { floatingRoom } from './room-surface'
import { why } from './room'
import { useSuggest } from './suggest'
import { Text, useColors } from './theme'
import { PRESS, ROUND_CONTROL, SIZES } from './tokens'

/** Who receives the draft. Empty when someone is called by name, because they receive it. */
function useReceiver(room: Room | undefined, root: ChannelMessage | undefined, text: string): string | undefined {
  const { teams = [], members = [] } = useConnection().lists.teams ?? {}
  if (!room || text.includes('@all') || [...teams, ...members].some((x) => text.includes(`@${x.name}`)))
    return undefined
  const takes = (name: string) => ({ name, s: josa(name, '이', '가') })
  const answerer = originalRecipient(room, root, members)
  if (answerer) return t('room.takes', takes(answerer))
  const lead = members.find((m) => m.id === room.leadId)?.name
  return lead && t('room.takesLead', takes(lead))
}

/** Composer for a channel or DM (DESIGN.md composer). Drafts are kept per channel and thread. */
export function RoomComposer({
  roomId,
  name,
  thread,
  dm,
}: {
  roomId: string
  name: string
  thread: string | undefined
  /** Bot id for a DM. */
  dm?: string | undefined
}) {
  const [focused, focus] = useState(false)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const edge = useEdge()
  const { rooms, lists, phase } = useConnection()
  const { data } = useRooms()
  const room = data.rooms.find((r) => r.id === roomId)
  const root = thread ? data.messages.find((m) => m.roomId === roomId && m.id === thread) : undefined
  const [text, setText] = useDraft(`room/${roomId}/${thread ?? ''}`)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  // One id per draft, so the server accepts a resent message only once.
  const [id, setId] = useState(newId)
  // Keeps the latest text to detect typing during a send.
  const latest = useRef(text)
  const ready = phase.kind === 'connected'
  const write = (next: string) => {
    // An edited draft is a new message.
    if (problem) setId(newId())
    setProblem(undefined)
    latest.current = next
    setText(next)
  }
  const { teams = [], members = [] } = lists.teams ?? {}
  const receiver = useReceiver(room, root, text)
  const [tools, setTools] = useState(false)
  const [tall, setTall] = useState(false)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const suggest = useSuggest({
    text,
    onText: write,
    people: dm
      ? []
      : [
          ...(room ? roomTargets(room, teams, members) : []),
          { kind: 'team', id: 'all', name: t('suggest.everyone'), detail: t('suggest.everyoneHelp') },
        ],
    disabled: !ready,
    load: { from: 'channel', read: () => rooms.skills() },
  })
  const hint = thread ? t('room.reply') : t(dm ? 'dm.placeholder' : 'room.placeholder', { name })
  const send = () => {
    const said = text.trim()
    if (!said || !ready || sending || !gate.tap()) return
    const at = dm ? dmPlace(lists, data, dm, thread) : undefined
    setTools(false)
    setSending(true)
    haptics.select()
    setProblem(undefined)
    rooms
      .act({
        kind: 'post',
        id,
        roomId,
        text: said,
        ...(thread ? { threadId: thread } : {}),
        ...(at ? { dmRef: { hostId: at.hostId, worktreeId: at.worktreeId } } : {}),
      })
      .then(
        () => {
          // Keep what was typed during the send.
          const rest = latest.current.trim() === said ? '' : latest.current.replace(said, '').trimStart()
          latest.current = rest
          setText(rest)
          haptics.success()
          setId(newId())
        },
        (e: unknown) => {
          setProblem(why(e))
          haptics.error()
        },
      )
      .finally(() => setSending(false))
  }
  return (
    <View
      style={{
        marginBottom: Math.max(insets.bottom, SIZES['space.2']),
        paddingLeft: edge + insets.left,
        paddingRight: edge + insets.right,
      }}
    >
      <View
        style={{
          ...floatingRoom(colors),
          borderColor: focused ? colors.accentText : colors.lineControl,
          padding: SIZES['space.1'],
          width: '100%',
          maxWidth: SIZES['size.column'],
          alignSelf: 'center',
          gap: SIZES['space.1'],
        }}
      >
        <ReplyPreview root={root} />
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {!ready && (
          <Text kind="support" color="muted">
            {t('room.offline')}
          </Text>
        )}
        {tools ? (
          <RoomTools
            dm={!!dm}
            ready={ready}
            tall={tall}
            pick={(key) => {
              setTools(false)
              if (key === 'resize') setTall(!tall)
              else suggest.insert(key)
              input.current?.focus()
            }}
          />
        ) : (
          suggest.list
        )}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
          <Tool
            icon={tools ? 'close' : 'plus'}
            label={t('room.tools')}
            expanded={tools}
            disabled={false}
            onPress={() => setTools(!tools)}
          />
          <TextInput
            onFocus={() => focus(true)}
            onBlur={() => focus(false)}
            cursorColor={colors.accentText}
            underlineColorAndroid="transparent"
            ref={input}
            accessibilityLabel={hint}
            placeholder={hint}
            placeholderTextColor={colors.muted}
            multiline
            textBreakStrategy="simple"
            value={text}
            // Do not lock the field while sending. Locking drops the keyboard and interrupts typing.
            onChangeText={(next) => {
              setTools(false)
              write(next)
            }}
            {...suggest.input}
            style={{
              flex: 1,
              minHeight: tall ? 180 : SIZES['size.touch'],
              maxHeight: tall ? 320 : 160,
              textAlignVertical: 'top',
              paddingHorizontal: SIZES['space.1'],
              paddingVertical: SIZES['space.3'],
              color: colors.strong,
              fontSize: 16,
            }}
          />
          <Tool
            icon="send"
            label={t('talk.send')}
            disabled={!ready || !text.trim() || sending}
            busy={sending}
            fill
            onPress={send}
          />
        </View>
        {!!receiver && (
          <Text
            kind="meta"
            color="muted"
            numberOfLines={2}
            style={{ paddingHorizontal: SIZES['size.touch'], paddingBottom: SIZES['space.1'] }}
          >
            {receiver}
          </Text>
        )}
      </View>
    </View>
  )
}

function RoomTools({
  dm,
  ready,
  tall,
  pick,
}: {
  dm: boolean
  ready: boolean
  tall: boolean
  pick(key: '@' | '/' | 'resize'): void
}) {
  const colors = useColors()
  const item = (key: '@' | '/' | 'resize', icon: IconName, label: string) => {
    const disabled = key !== 'resize' && !ready
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={() => pick(key)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          minHeight: SIZES['size.touch'],
          alignItems: 'center',
          gap: SIZES['space.2'],
          paddingHorizontal: SIZES['space.3'],
          borderRadius: SIZES['radius.card'],
          backgroundColor: pressed ? colors.control : undefined,
        })}
      >
        <Icon name={icon} color={disabled ? colors.muted : colors.accentText} size={20} />
        <Text color={disabled ? 'muted' : 'strong'} style={{ flexShrink: 1 }}>
          {label}
        </Text>
      </Pressable>
    )
  }
  return (
    <View>
      {!dm && item('@', 'at', t('room.call'))}
      {item('/', 'slash', t('room.skill'))}
      {item('resize', tall ? 'down' : 'compose', t(tall ? 'room.shrink' : 'room.grow'))}
    </View>
  )
}

/** Round button under the field. `fill` uses the accent color while it can be pressed. */
function Tool({
  icon,
  label,
  disabled,
  expanded,
  busy = false,
  fill = false,
  onPress,
}: {
  icon: IconName
  label: string
  disabled: boolean
  expanded?: boolean
  busy?: boolean
  fill?: boolean
  onPress(): void
}) {
  const colors = useColors()
  const lit = fill && (!disabled || busy)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy, ...(expanded === undefined ? {} : { expanded }) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: SIZES['size.touch'],
        height: SIZES['size.touch'],
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? PRESS.button.opacity : 1,
      })}
    >
      <View
        style={{
          ...ROUND_CONTROL.shape,
          backgroundColor: lit ? colors.accentFill : colors.control,
        }}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.accentOn} />
        ) : (
          <Icon name={icon} size={21} color={lit ? colors.accentOn : disabled ? colors.muted : colors.body} />
        )}
      </View>
    </Pressable>
  )
}

function ReplyPreview({ root }: { root: ChannelMessage | undefined }) {
  const colors = useColors()
  if (!root) return null
  return (
    <View style={{ borderRadius: SIZES['radius.card'], backgroundColor: colors.control, padding: SIZES['space.2'] }}>
      <Text kind="support" color="strong" numberOfLines={1}>
        {root.name || t('room.me')} · {root.text.slice(0, 160)}
      </Text>
    </View>
  )
}
