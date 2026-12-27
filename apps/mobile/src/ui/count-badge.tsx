import { useEffect, useState } from 'react'
import { Animated } from 'react-native'
import { useAccessibility } from './accessibility'
import { Text, useColors } from './theme'
import { BADGE, SIZES } from './tokens'

export function CountBadge({ count, overIcon = false }: { count: number; overIcon?: boolean }) {
  const colors = useColors()
  const { reduced } = useAccessibility()
  const [value] = useState(() => new Animated.Value(reduced ? 1 : 0))
  useEffect(() => {
    if (reduced) return value.setValue(1)
    const enter = Animated.timing(value, { toValue: 1, duration: BADGE.enterMs, useNativeDriver: true })
    enter.start()
    return () => enter.stop()
  }, [value, reduced])
  const scale = value.interpolate({ inputRange: [0, 1], outputRange: [BADGE.from, 1] })
  return (
    <Animated.View
      style={[
        {
          minWidth: BADGE.size,
          minHeight: BADGE.size,
          justifyContent: 'center',
          paddingHorizontal: SIZES['space.1'],
          borderRadius: SIZES['radius.pill'],
          backgroundColor: colors.badgeFill,
          opacity: value,
          transform: [{ scale }],
        },
        overIcon && { position: 'absolute', left: 16, top: -6, borderWidth: BADGE.ring, borderColor: colors.headBar },
      ]}
    >
      <Text kind="badge" color="badgeOn" center maxFontSizeMultiplier={1.5}>
        {count > 99 ? '99+' : count}
      </Text>
    </Animated.View>
  )
}
