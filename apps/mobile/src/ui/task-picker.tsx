import { useState, type ReactNode } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { Card } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** A row showing the chosen value. Tapping it expands the list below. */
export function Picker({
  label,
  value,
  chosen,
  children,
}: {
  label: string
  value: string
  chosen: boolean
  children(close: () => void): ReactNode
}) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      <Card>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${value}`}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            // Keep the options from being covered by the keyboard.
            Keyboard.dismiss()
            setOpen(!open)
          }}
          style={({ pressed }) => ({
            minHeight: SIZES['size.touch'],
            flexDirection: 'row',
            alignItems: 'center',
            gap: SIZES['space.3'],
            paddingHorizontal: SIZES['space.4'],
            paddingVertical: SIZES['space.3'],
            backgroundColor: pressed ? colors.control : undefined,
          })}
        >
          <Text color={chosen ? 'strong' : 'muted'} style={{ flex: 1 }}>
            {value}
          </Text>
          <Text color="muted" allowFontScaling={false}>
            {open ? '▴' : '▾'}
          </Text>
        </Pressable>
        {open && children(() => setOpen(false))}
      </Card>
    </View>
  )
}
