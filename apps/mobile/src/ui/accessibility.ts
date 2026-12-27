import { useSyncExternalStore } from 'react'
import { AccessibilityInfo } from 'react-native'

// Until both native queries resolve, avoid unsolicited feedback.
let state = { reader: true, reduced: true }
const listeners = new Set<() => void>()
export const accessibility = () => state
export function observeAccessibility() {
  let active = true
  function watch(
    key: 'reader' | 'reduced',
    event: 'screenReaderChanged' | 'reduceMotionChanged',
    initial: Promise<boolean>,
  ) {
    let changed = false
    function apply(value: boolean) {
      if (!active) return
      changed = true
      state = { ...state, [key]: value }
      for (const listener of listeners) listener()
    }
    const sub = AccessibilityInfo.addEventListener(event, apply)
    void initial.then(
      (value) => {
        if (!changed) apply(value)
      },
      () => {},
    )
    return sub
  }
  const reader = watch('reader', 'screenReaderChanged', AccessibilityInfo.isScreenReaderEnabled())
  const motion = watch('reduced', 'reduceMotionChanged', AccessibilityInfo.isReduceMotionEnabled())
  return () => {
    active = false
    reader.remove()
    motion.remove()
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const useAccessibility = () => useSyncExternalStore(subscribe, accessibility)
