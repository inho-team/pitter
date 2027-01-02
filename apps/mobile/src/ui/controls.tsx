import { useState, type ComponentProps } from 'react'
import { Platform, TextInput, type ViewStyle } from 'react-native'
import { useColors } from './theme'
import { PRESS, SIZES, type Palette } from './tokens'

/** Keep focus inside the control bounds so adjacent rows and clipped sheets do not move. */
export function fieldSurface(colors: Palette, active: boolean, invalid = false): ViewStyle {
  // iOS fields are a filled shape. The line appears only for focus and a wrong value.
  const filled = Platform.OS === 'ios'
  const rest = filled ? colors.control : colors.lineControl
  const borderColor = invalid ? colors.need : active ? colors.accentText : rest
  return {
    borderRadius: filled ? 10 : SIZES['radius.control'],
    backgroundColor: filled ? colors.control : colors.card,
    borderColor,
    borderWidth: 1,
    ...(active ? { boxShadow: [{ inset: true, offsetX: 0, offsetY: 0, spreadDistance: 1, color: borderColor }] } : {}),
  }
}

export function Input({
  style,
  onFocus,
  onBlur,
  invalid,
  ...props
}: ComponentProps<typeof TextInput> & { invalid?: boolean }) {
  const colors = useColors()
  const [focused, focus] = useState(false)
  return (
    <TextInput
      placeholderTextColor={colors.muted}
      cursorColor={colors.accentText}
      underlineColorAndroid="transparent"
      {...props}
      onFocus={(event) => {
        focus(true)
        onFocus?.(event)
      }}
      onBlur={(event) => {
        focus(false)
        onBlur?.(event)
      }}
      style={[
        fieldSurface(colors, focused && props.editable !== false, invalid),
        {
          minHeight: SIZES['size.touch'],
          paddingHorizontal: SIZES['space.3'],
          paddingVertical: SIZES['space.2'],
          color: props.editable === false || props.readOnly ? colors.muted : colors.strong,
          fontSize: 16,
        },
        props.multiline && { textAlignVertical: 'top' },
        style,
      ]}
    />
  )
}

/** Shared touch and selection feedback. Parents choose the layout and the icon. */
export function toolSurface(colors: Palette, pressed: boolean, disabled = false, selected = false): ViewStyle {
  return {
    minWidth: SIZES['size.touch'],
    minHeight: SIZES['size.touch'],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: SIZES['radius.control'],
    backgroundColor: selected || pressed ? colors.control : 'transparent',
    opacity: disabled ? 0.45 : pressed ? PRESS.button.opacity : 1,
  }
}
