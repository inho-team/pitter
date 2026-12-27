import { useState } from 'react'
import { ActivityIndicator, Animated, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { t } from '../i18n'
import { gate } from '../state/press'
import { haptics } from './haptics'
import { Surface } from './press'
import { Sheet } from './sheet'
import { MOTION, ROUND_CONTROL, SIZES } from './tokens'
import { Icon, type IconName } from './icons'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { useFade } from './conversation-motion'

const { shape: round, inset } = ROUND_CONTROL
type Action = { label: string; disabled: boolean; onPress(): void; busy?: boolean }

export function RoundButton({
  icon,
  label,
  selected,
  disabled,
  onPress,
}: Action & { icon: IconName; selected?: boolean }) {
  const colors = useColors()
  return (
    <Surface
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: !!selected }}
      disabled={disabled}
      hitSlop={inset}
      onPress={onPress}
      style={{
        ...round,
        backgroundColor: selected ? colors.accentFill : colors.control,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Icon name={icon} size={20} color={selected ? colors.accentOn : colors.strong} />
    </Surface>
  )
}

export function Delivery({
  stops,
  stop,
  send,
  working,
}: {
  stops: boolean
  stop: Action
  send: Action
  working: boolean
}) {
  const colors = useColors()
  const [queue, setQueue] = useState(false)
  const { opacity, reduced } = useFade(stops, MOTION.swap)
  const action = stops ? stop : send
  const disabled = action.disabled || !!action.busy
  const canQueue = working && !stops && !disabled
  if (queue && !canQueue) setQueue(false)
  const close = () => setQueue(false)
  const ink = send.disabled ? colors.lineControl : colors.accentOn
  return (
    <View
      style={{
        width: SIZES['size.touch'],
        height: SIZES['size.touch'],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Surface
        key={stops ? 'stop' : 'send'}
        hitSlop={inset}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ disabled, busy: !!action.busy }}
        disabled={disabled}
        onPress={action.onPress}
        onLongPress={
          canQueue
            ? () => {
                if (!gate.open()) return
                setQueue(true)
                haptics.grab()
              }
            : undefined
        }
        style={round}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            ...round,
            position: 'absolute',
            opacity: Animated.subtract(1, opacity),
            transform: reduced ? [] : [{ scale: opacity.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }) }],
            backgroundColor: send.disabled ? 'transparent' : colors.accentFill,
          }}
        >
          {send.busy ? (
            <ActivityIndicator color={ink} />
          ) : (
            <Svg width={19} height={19} viewBox="0 0 19 19">
              <Path
                d="M9.5 16V3M3 9.5L9.5 3L16 9.5"
                fill="none"
                stroke={ink}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          )}
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={{
            ...round,
            position: 'absolute',
            opacity,
            transform: reduced ? [] : [{ scale: opacity.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }],
            backgroundColor: colors.control,
          }}
        >
          {stop.busy ? (
            <ActivityIndicator color={colors.strong} />
          ) : (
            <View style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: colors.strong }} />
          )}
        </Animated.View>
      </Surface>
      {queue && canQueue && (
        <Sheet
          visible
          detents={['content-fit', 'large']}
          title={t('talk.send')}
          onClose={close}
          actions={
            <>
              <Button label={t('talk.cancel')} onPress={close} />
              <Button
                kind="primary"
                label={t('talk.enqueue')}
                onPress={() => {
                  close()
                  send.onPress()
                }}
              />
            </>
          }
        >
          <Text>{t('talk.queueHint')}</Text>
        </Sheet>
      )}
    </View>
  )
}
