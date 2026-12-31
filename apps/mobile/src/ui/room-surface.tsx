import { isPending, type ChannelSnapshot, type Member } from '@pitter/protocol'
import { Pressable, View } from 'react-native'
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

export function RoomFaces({ people }: { people: Member[] }) {
  const colors = useColors()
  if (!people.length) return null
  return (
    <View style={{ flexDirection: 'row' }}>
      {people.slice(0, 3).map((m, i) => (
        <View key={m.id} style={{ ...floatingRoom(colors), marginLeft: i ? -9 : 0, overflow: 'hidden' }}>
          <Face name={m.name} color={m.color} iconId={m.iconId} size={people.length === 1 ? 32 : 22} />
        </View>
      ))}
    </View>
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
