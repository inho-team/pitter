import { toolSurface } from './controls'
import { ActivityIndicator, Pressable, type PressableProps, type ViewProps } from 'react-native'
import { Icon, type IconName } from './icons'
import { Text, useColors } from './theme'
import { PRESS, SIZES } from './tokens'

export function IconButton({
  name,
  label,
  color,
  style,
  ...rest
}: PressableProps & { name: IconName; label: string; color?: string; style?: ViewProps['style'] }) {
  const colors = useColors()
  const selected = !!rest.accessibilityState?.selected
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
      style={({ pressed }) => [toolSurface(colors, pressed, !!rest.disabled, selected), style]}
    >
      <Icon name={name} color={color ?? (selected ? colors.accentText : colors.muted)} />
    </Pressable>
  )
}

export function Button({
  label,
  kind = 'secondary',
  busy = false,
  disabled = false,
  selected,
  accessibilityLabel,
  onPress,
}: {
  label: string
  /** 같은 이름의 단추가 여럿일 때 화면 낭독기가 구분해 읽을 말. */
  accessibilityLabel?: string
  /** text has no fill or line. It is for the actions beside the one main button. */
  kind?: 'primary' | 'secondary' | 'danger' | 'text' | 'text-danger'
  busy?: boolean
  disabled?: boolean
  /** 여럿 가운데 하나를 고르는 단추에서만 준다. */
  selected?: boolean
  onPress(): void
}) {
  const colors = useColors()
  const [fill, on] = {
    primary: [colors.accentFill, 'accentOn' as const],
    secondary: [selected ? colors.control : colors.card, 'strong' as const],
    danger: [colors.dangerFill, 'dangerOn' as const],
    text: ['transparent', 'accentText' as const],
    'text-danger': ['transparent', 'need' as const],
  }[kind] as [string, 'accentOn' | 'strong' | 'dangerOn' | 'accentText' | 'need']
  const off = disabled || busy
  const bare = kind === 'text' || kind === 'text-danger'
  return (
    <Pressable
      accessibilityRole="button"
      {...(accessibilityLabel ? { accessibilityLabel } : {})}
      accessibilityState={{ disabled: off, busy, ...(selected === undefined ? {} : { selected }) }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: SIZES['size.touch'],
        minWidth: SIZES['size.touch'],
        paddingVertical: SIZES['space.2'],
        paddingHorizontal: SIZES['space.4'],
        borderRadius: SIZES['radius.control'],
        backgroundColor: !bare && (disabled || (pressed && kind === 'secondary')) ? colors.control : fill,
        borderWidth: 1,
        borderColor:
          kind === 'secondary' && !disabled ? (selected ? colors.accentText : colors.lineControl) : 'transparent',
        maxWidth: '100%',
        opacity: pressed ? PRESS.button.opacity : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.2'],
      })}
    >
      {busy && <ActivityIndicator size="small" color={colors[on]} />}
      <Text kind="row-title" color={disabled ? 'muted' : on} style={{ flexShrink: 1 }} center>
        {label}
      </Text>
    </Pressable>
  )
}
