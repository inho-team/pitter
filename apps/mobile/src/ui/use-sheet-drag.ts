import { Gesture } from 'react-native-gesture-handler'
import { useAnimatedScrollHandler, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { haptics } from './haptics'
import { SIZES } from './tokens'
import { canDrag, releaseHeight, rubberBand } from './sheet-motion'

const grab = () => haptics.grab()
export const spring = { damping: 28, stiffness: 300, overshootClamping: true }
type Drag = {
  height: SharedValue<number>
  stops: number[]
  current: number
  large: boolean
  reduced: boolean
  enabled: boolean
  close: () => void
  snap: (target: number) => void
}
export function useSheetDrag({ height, stops, current, large, reduced, enabled, close, snap }: Drag) {
  const offset = useSharedValue(0)
  const start = useSharedValue(0)
  const origin = useSharedValue(0)
  const handle = useSharedValue(false)
  const scroll = useAnimatedScrollHandler((e) => {
    offset.set(e.contentOffset.y)
  })
  const native = Gesture.Native()
  const max = Math.max(...stops)
  const pan = Gesture.Pan()
    .enabled(enabled)
    .manualActivation(true)
    .simultaneousWithExternalGesture(native)
    .onTouchesDown((event, manager) => {
      if ((large && offset.get() > 0) || event.allTouches.length !== 1) return manager.fail()
      origin.set(event.allTouches[0]!.absoluteY)
      handle.set(event.allTouches[0]!.y <= SIZES['size.touch'])
    })
    .onTouchesMove((event, manager) => {
      const finger = event.allTouches[0]
      if (!finger) return
      const dy = finger.absoluteY - origin.get()
      if (Math.abs(dy) < 8) return
      if (canDrag(large ? offset.get() : 0, large, dy)) manager.activate()
      else manager.fail()
    })
    .onStart(() => {
      start.set(height.get())
      if (handle.get()) scheduleOnRN(grab)
    })
    .onUpdate((e) => {
      const next = start.get() - e.translationY
      height.set(next > max ? max + rubberBand(next - max) : Math.max(0, next))
    })
    .onEnd((e, success) => {
      if (!success) return
      const target = releaseHeight(start.get(), e.translationY, e.velocityY, stops)
      if (!target) return scheduleOnRN(close)
      height.set(reduced ? target : withSpring(target, spring))
      if (target !== current) scheduleOnRN(snap, target)
    })
    .onFinalize((_, success) => {
      if (!success) height.set(reduced ? current : withSpring(current, spring))
    })
  return { native, pan, scroll }
}
