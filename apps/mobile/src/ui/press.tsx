import { useState, type ReactNode } from 'react'
import { Animated, Pressable, StyleSheet, type PressableProps, type ViewStyle, type StyleProp } from 'react-native'
import { useAccessibility } from './accessibility'
import { PRESS } from './tokens'

type Props = Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; children: ReactNode }
const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

export function Surface({ style, onPressIn, onPressOut, ...rest }: Props) {
  const { reduced } = useAccessibility()
  const [scale] = useState(() => new Animated.Value(1))
  const animate = (toValue: number, duration: number) => {
    if (!reduced) Animated.timing(scale, { toValue, duration, useNativeDriver: true }).start()
    else scale.setValue(1)
  }
  const { scale: small, inMs, outMs } = PRESS.surface
  return (
    <AnimatedPressable
      {...rest}
      style={[style, !reduced && { transform: [{ scale }] }]}
      onPressIn={(e) => {
        animate(small, inMs)
        onPressIn?.(e)
      }}
      onPressOut={(e) => {
        animate(1, outMs)
        onPressOut?.(e)
      }}
    />
  )
}

export function RowPress({ children, fill, ...props }: Props & { fill: string }) {
  const { reduced } = useAccessibility()
  const [opacity] = useState(() => new Animated.Value(0))
  const selected = props.accessibilityState?.selected
  return (
    <Pressable
      {...props}
      onPressIn={() => opacity.setValue(1)}
      onPressOut={() => {
        if (reduced) opacity.setValue(0)
        else Animated.timing(opacity, { toValue: 0, duration: PRESS.row.releaseMs, useNativeDriver: true }).start()
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: fill, opacity: selected ? 1 : opacity }]}
      />
      {children}
    </Pressable>
  )
}
