import { useEffect, useState } from 'react'
import { Animated } from 'react-native'
import { useAccessibility } from './accessibility'
import { MOTION } from './tokens'

/** Retarget the same value when scrolling or typing reverses an unfinished transition. */
export function useFade(on: boolean, enter: number, exit = enter, initial = on) {
  const { reduced } = useAccessibility()
  const [opacity] = useState(() => new Animated.Value(initial ? 1 : 0))
  useEffect(() => {
    const animation = Animated.timing(opacity, {
      toValue: on ? 1 : 0,
      duration: reduced ? MOTION.reduced : on ? enter : exit,
      useNativeDriver: true,
      isInteraction: false,
    })
    animation.start()
    return () => animation.stop()
  }, [on, enter, exit, reduced, opacity])
  return { opacity, reduced }
}
