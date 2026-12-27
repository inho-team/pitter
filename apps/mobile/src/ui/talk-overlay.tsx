import { Animated, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { t } from '../i18n'
import { useFade } from './conversation-motion'
import { ELEVATION, MOTION, ROUND_CONTROL } from './tokens'
import { Surface } from './press'
import { haptics } from './haptics'
import { Icon } from './icons'
import { useColors } from './theme'

export function TalkOverlay({ away, right, jump }: { away: boolean; right: number; jump(animated: boolean): void }) {
  const colors = useColors()
  const { opacity, reduced } = useFade(away, MOTION.enter, MOTION.press)
  const scale = opacity.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] })
  return (
    <>
      {(['top', 'bottom'] as const).map((side) => (
        <View
          key={side}
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, [side]: 0, height: 16 }}
        >
          <Svg width="100%" height={16}>
            <Defs>
              <LinearGradient
                id={side}
                x1="0%"
                x2="0%"
                y1={side === 'top' ? '0%' : '100%'}
                y2={side === 'top' ? '100%' : '0%'}
              >
                <Stop offset="0%" stopColor={colors.canvas} />
                <Stop offset="100%" stopColor={colors.canvas} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${side})`} />
          </Svg>
        </View>
      ))}
      <Animated.View
        pointerEvents={away ? 'auto' : 'none'}
        accessibilityElementsHidden={!away}
        importantForAccessibility={away ? 'auto' : 'no-hide-descendants'}
        style={{
          position: 'absolute',
          bottom: 12,
          right,
          padding: ROUND_CONTROL.inset,
          opacity,
          transform: reduced ? [] : [{ scale }],
        }}
      >
        <Surface
          accessibilityRole="button"
          accessibilityLabel={away ? t('talk.latest') : undefined}
          disabled={!away}
          hitSlop={ROUND_CONTROL.inset}
          onPress={() => {
            jump(!reduced)
            haptics.select()
          }}
          style={{
            ...ROUND_CONTROL.shape,
            backgroundColor: colors.raised,
            boxShadow: ELEVATION.floating,
          }}
        >
          <Icon name="down" size={18} color={colors.strong} />
        </Surface>
      </Animated.View>
    </>
  )
}
