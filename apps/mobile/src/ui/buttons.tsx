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
  const touch = SIZES['size.touch']
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
      style={({ pressed }) => [
        { width: touch, height: touch, borderRadius: SIZES['radius.control'] },
        { alignItems: 'center', justifyContent: 'center' },
        pressed && { backgroundColor: colors.control, ...PRESS.button },
        style,
      ]}
    >
      <Icon name={name} color={color ?? colors.muted} />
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
  kind?: 'primary' | 'secondary' | 'danger'
  busy?: boolean
  disabled?: boolean
  /** 여럿 가운데 하나를 고르는 단추에서만 준다. */
  selected?: boolean
  onPress(): void
}) {
  const colors = useColors()
  const [fill, on] = {
    primary: [colors.accentFill, 'accentOn' as const],
    secondary: [colors.control, 'strong' as const],
    danger: [colors.dangerFill, 'dangerOn' as const],
  }[kind] as [string, 'accentOn' | 'strong' | 'dangerOn']
  const off = disabled || busy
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
        paddingVertical: SIZES['space.3'],
        paddingHorizontal: SIZES['space.4'],
        borderRadius: SIZES['radius.control'],
        backgroundColor: fill,
        opacity: disabled ? 0.45 : pressed ? PRESS.button.opacity : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.2'],
      })}
    >
      {busy && <ActivityIndicator size="small" color={colors[on]} />}
      <Text kind="row-title" color={on} center>
        {label}
      </Text>
    </Pressable>
  )
}
