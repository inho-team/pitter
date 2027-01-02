import { RowPress } from './press'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Icon, type IconName } from './icons'
import { EDGE } from './parts'
import { useSide } from './columns'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

/** Divider across the full screen width. */
export const Divider = () => (
  <View
    style={{
      height: StyleSheet.hairlineWidth,
      marginHorizontal: -EDGE,
      marginVertical: SIZES['space.2'],
      backgroundColor: useColors().lineSubtle,
    }}
  />
)

export { CountBadge } from './count-badge'
/** Collapsible group. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <View>
      <GroupTitle title={title} open={open} toggle={() => setOpen(!open)} />
      {open && children}
    </View>
  )
}

export function GroupTitle({
  title,
  open,
  toggle,
  say,
  ...hold
}: {
  say?: string
  onLongPress?: () => void
  delayLongPress?: number
  title: string
  open: boolean
  toggle(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={say ?? title}
      {...hold}
      onPress={toggle}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: pressed ? colors.control : undefined,
      })}
    >
      <Text kind="group" color="strong" style={{ flex: 1 }}>
        {title}
      </Text>
      <Icon name={open ? 'down' : 'next'} size={20} color={colors.muted} />
    </Pressable>
  )
}

/** One row of the Home list (DESIGN.md channel-row). The background changes while pressed or open in the next column. */
export function ListRow({
  icon,
  lead,
  label,
  sub,
  tail,
  say,
  strong = false,
  on = false,
  onPress,
  ...hold
}: {
  icon?: IconName
  lead?: ReactNode
  label: string
  /** Muted text next to the name. */
  sub?: string | undefined
  tail?: ReactNode
  /** Screen reader label. */
  say?: string
  /** The row needs an answer. */
  strong?: boolean
  /** The row is open in the next column. */
  on?: boolean
  onLongPress?: () => void
  delayLongPress?: number
  onPress?: (() => void) | undefined
}) {
  const colors = useColors()
  // The list column of an unfolded phone is narrow, so the name and the last message each get their own lines.
  const side = useSide()
  const large = useLargeText() || side
  return (
    <RowPress
      {...hold}
      fill={colors.control}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={say ?? label}
      accessibilityState={{ selected: on }}
      disabled={!onPress}
      onPress={onPress}
      style={{
        minHeight: SIZES['size.touch'],
        marginHorizontal: -EDGE,
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.1'],
        flexDirection: 'row',
        alignItems: 'center',
        gap: SIZES['space.3'],
      }}
    >
      <View style={{ width: 34, alignItems: 'center' }}>
        {icon ? <Icon name={icon} size={21} color={strong ? colors.strong : colors.muted} /> : lead}
      </View>
      <View
        style={{
          flex: 1,
          flexDirection: large ? 'column' : 'row',
          alignItems: large ? 'stretch' : 'baseline',
          gap: large ? 0 : SIZES['space.2'],
        }}
      >
        <Text
          kind={strong ? 'list-strong' : 'list'}
          color={strong ? 'strong' : 'body'}
          numberOfLines={large ? 2 : 1}
          style={sub && !large ? { flexShrink: 0, maxWidth: '62%' } : { flexShrink: 1 }}
        >
          {label}
        </Text>
        {!!sub && (
          <Text kind="support" color="muted" numberOfLines={side ? 2 : 1} style={large ? undefined : { flex: 1 }}>
            {sub.replace(/\s+/g, ' ')}
          </Text>
        )}
      </View>
      {tail}
    </RowPress>
  )
}
