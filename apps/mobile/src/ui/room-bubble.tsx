import { roomReference } from '@pitter/app-core/github'
import { openLink } from './open-link'
import { Pressable, useColorScheme, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { reviewReply, t } from '../i18n'
import { splitCalls, type RoomLine } from '../state/rooms'
import { Markdown } from './markdown'
import { clock } from './parts'
import { ownBubble } from './room-surface'
import { Text, useColors } from './theme'
import { BUBBLE, SIZES } from './tokens'
import { Visual } from './visual'

export function RoomBubble({ line, name, grouped }: { line: RoomLine; name: string; grouped: boolean }) {
  const { teams = [], members = [] } = useConnection().lists.teams ?? {}
  const { author, message, mine } = line
  const colors = useColors()
  const { backgroundColor, ink } = ownBubble(useColorScheme() === 'dark')
  const wide =
    !!message.parts?.some((p) => p.kind !== 'text') ||
    /^(?: {0,3}(?:```|~~~)|.*\|.*\n *\|? *:?-{3})/m.test(message.text)
  return (
    <>
      {!grouped && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: mine ? 'flex-end' : 'flex-start',
            gap: SIZES['space.2'],
          }}
        >
          <Text kind="name" color="strong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {name}
          </Text>
          {!!author?.role && (
            <Text kind="meta" color="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
              {author.role}
            </Text>
          )}
          <Text kind="meta" color="muted">
            {clock(message.at)}
          </Text>
        </View>
      )}
      <View
        style={{
          ...BUBBLE,
          maxWidth: wide ? '100%' : BUBBLE.maxWidth,
          alignSelf: mine ? 'flex-end' : wide ? 'stretch' : 'flex-start',
          backgroundColor: mine ? backgroundColor : colors.control,
          ...(mine ? { borderBottomRightRadius: 5 } : { borderBottomLeftRadius: 5 }),
        }}
      >
        {line.mine ? (
          <Said
            ink={ink}
            text={message.text}
            names={['all', ...teams.map((x) => x.name), ...members.map((x) => x.name)]}
          />
        ) : (
          (message.parts ?? [{ kind: 'text' as const, text: message.text }]).map((p, i) =>
            p.kind === 'text' ? (
              <Markdown key={i} text={i ? p.text : reviewReply(p.text)} />
            ) : line.session ? (
              <Visual key={`${i}/${p.file}`} session={line.session} file={p.file} title={p.title} over={p.over} />
            ) : (
              <Text key={i} color="muted">
                {p.title ?? p.file}
              </Text>
            ),
          )
        )}
      </View>
      <RoomReference text={message.text} />
    </>
  )
}

/** My message. Highlights the names it calls. */
function Said({ text, names, ink }: { text: string; names: string[]; ink: string }) {
  const colors = useColors()
  return (
    <Text selectable style={{ color: ink }}>
      {splitCalls(text, names).map((p, i) =>
        p.call ? (
          <Text key={i} color="accentText" style={{ fontWeight: '600', backgroundColor: colors.needSoft }}>
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </Text>
  )
}

function RoomReference({ text }: { text: string }) {
  const colors = useColors()
  const ref = roomReference(text)
  if (!ref) return null
  const url = ref.pull ? ref.url + '/files' : ref.url
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void openLink(url)}
      style={{
        backgroundColor: colors.card,
        padding: SIZES['space.3'],
        borderRadius: SIZES['radius.card'],
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        gap: SIZES['space.1'],
      }}
    >
      <Text kind="meta" color="muted">
        github.com
      </Text>
      <Text kind="section" color="strong">
        {ref.label}
      </Text>
      <Text color="accentText">{ref.pull ? t('changes.open') : ref.url}</Text>
    </Pressable>
  )
}
