import { isPending, type ChannelSnapshot, type Member } from '@pitter/protocol'
import { Pressable, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { t } from '../i18n'
import { Face } from './parts'
import type { RoomLine } from '../state/rooms'
import { Text, useColors } from './theme'
import { ELEVATION, SIZES, type Palette } from './tokens'

export const floatingRoom = (colors: Palette) => ({
  borderRadius: SIZES['radius.floating'],
  borderWidth: 1,
  borderColor: colors.lineSubtle,
  backgroundColor: colors.raised,
  boxShadow: ELEVATION.floating,
})

export function ownBubble(dark: boolean) {
  const backgroundColor = dark ? '#484395' : '#ffb6a6'
  return { backgroundColor, ink: dark ? '#ffffff' : '#41201d' }
}

function RoomFaces({ people }: { people: Member[] }) {
  const colors = useColors()
  if (!people.length) return null
  return (
    <View style={{ flexDirection: 'row' }}>
      {people.slice(0, 3).map((m, i) => (
        <View
          key={m.id}
          style={{
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.raised,
            marginLeft: i ? -9 : 0,
            overflow: 'hidden',
          }}
        >
          <Face name={m.name} color={m.color} iconId={m.iconId} size={people.length === 1 ? 32 : 22} />
        </View>
      ))}
    </View>
  )
}

export function RoomTitle({
  people,
  title,
  subtitle,
  onTitle,
}: {
  people: Member[]
  title: string
  subtitle?: string | undefined
  onTitle?: () => void
}) {
  const colors = useColors()
  const style = {
    ...floatingRoom(colors),
    flex: 1,
    minHeight: SIZES['size.touch'],
    marginVertical: SIZES['space.1'],
    paddingHorizontal: SIZES['space.2'],
    paddingVertical: SIZES['space.1'],
    flexDirection: 'row',
    alignItems: 'center',
    gap: SIZES['space.2'],
  } as const
  const content = (
    <>
      <RoomFaces people={people} />
      <View style={{ flex: 1 }}>
        <Text accessibilityRole="header" kind="name" color="strong" numberOfLines={1}>
          {title}
        </Text>
        {!!subtitle && (
          <Text kind="meta" color="muted" numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>
    </>
  )
  if (!onTitle) return <View style={style}>{content}</View>
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
      onPress={onTitle}
      style={({ pressed }) => [style, pressed && { backgroundColor: colors.control }]}
    >
      {content}
    </Pressable>
  )
}

export function roomActivity(data: ChannelSnapshot, id: string) {
  const ids = new Set(data.messages.filter((m) => m.roomId === id).map((m) => m.id))
  const pending = data.runs.filter((r) => ids.has(r.messageId) && isPending(r))
  const run = pending.find((r) => r.state === 'waiting') ?? pending[0]
  if (!run) return
  const status = run.phase && run.state === 'running' ? t(`room.phase.${run.phase}`) : t(`room.${run.state}`)
  return [status, pending.length > 1 ? pending.length : run.flow?.name].filter(Boolean).join(' · ')
}

export function RoomJump({ line, jump }: { line: RoomLine; jump(): void }) {
  const colors = useColors()
  const { author, message } = line
  const name = line.mine ? t('room.me') : (author?.name ?? message.name)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('talk.latest')}
      accessibilityHint={name + ' · ' + message.text.slice(0, 120)}
      onPress={jump}
      style={{
        ...floatingRoom(colors),
        position: 'absolute',
        bottom: SIZES['space.3'],
        alignSelf: 'center',
        maxWidth: '85%',
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: SIZES['size.touch'],
        gap: SIZES['space.2'],
        paddingHorizontal: SIZES['space.3'],
      }}
    >
      <Face name={name} iconId={author?.iconId} color={author?.color} size={24} />
      <Text kind="support" color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
        {message.text.slice(0, 120)}
      </Text>
      <Text color="accentText">↓</Text>
    </Pressable>
  )
}

/** Keep the fade inside the list so it never covers a DM notice, a reply or the jump button. */
export function RoomEdges() {
  const colors = useColors()
  const height = SIZES['space.4']
  return (
    <>
      {(['top', 'bottom'] as const).map((side) => (
        <View
          key={side}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: 'absolute', left: 0, right: 0, [side]: 0, height }}
        >
          <Svg width="100%" height={height}>
            <Defs>
              <LinearGradient id={side} x1="0%" x2="0%" y1="0%" y2="100%">
                <Stop offset="0%" stopColor={colors.canvas} stopOpacity={side === 'top' ? 1 : 0} />
                <Stop offset="100%" stopColor={colors.canvas} stopOpacity={side === 'bottom' ? 1 : 0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${side})`} />
          </Svg>
        </View>
      ))}
    </>
  )
}
