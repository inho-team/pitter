import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { haptics } from '../src/ui/haptics'
import { observeAccessibility } from '../src/ui/accessibility'
const platform = vi.hoisted(() => ({ OS: 'ios', Version: 34 }))
let enabled = true
const events = new Map<string, (on: boolean) => void>()
const feedback = vi.fn()
vi.mock('react-native', () => ({
  Platform: platform,
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    isScreenReaderEnabled: async () => false,
    addEventListener: (event: string, fn: (on: boolean) => void) => {
      events.set(event, fn)
      return { remove: () => events.delete(event) }
    },
  },
}))
vi.mock('../src/state/device-prefs', () => ({ hapticsOn: () => enabled }))
vi.mock('expo-haptics', () => ({
  selectionAsync: () => feedback('selection'),
  impactAsync: (v: string) => feedback('impact', v),
  notificationAsync: (v: string) => feedback('notification', v),
  performAndroidHapticsAsync: (v: string) => feedback('android', v),
  AndroidHaptics: {
    Segment_Tick: 'segment',
    Clock_Tick: 'clock',
    Long_Press: 'long',
    Confirm: 'confirm',
    Reject: 'reject',
  },
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}))
let stop: () => void
beforeEach(async () => {
  platform.OS = 'ios'
  platform.Version = 34
  enabled = true
  feedback.mockReset()
  stop = observeAccessibility()
  await Promise.resolve()
})
afterEach(() => stop())
function all() {
  for (const cue of Object.values(haptics)) cue()
}
test('iOS cues match the semantic event', () => {
  all()
  expect(feedback.mock.calls).toEqual([
    ['selection'],
    ['impact', 'light'],
    ['notification', 'success'],
    ['notification', 'warning'],
    ['notification', 'error'],
  ])
})
test('Android uses segment ticks from 34', () => {
  platform.OS = 'android'
  all()
  platform.Version = 33
  haptics.select()
  expect(feedback.mock.calls).toEqual(
    ['segment', 'long', 'confirm', 'reject', 'reject', 'clock'].map((v) => ['android', v]),
  )
})
test('device preference and screen reader silence every cue, reduced motion keeps notifications', () => {
  enabled = false
  all()
  enabled = true
  events.get('screenReaderChanged')!(true)
  all()
  expect(feedback).not.toHaveBeenCalled()
  events.get('screenReaderChanged')!(false)
  events.get('reduceMotionChanged')!(true)
  all()
  expect(feedback.mock.calls).toEqual(['success', 'warning', 'error'].map((v) => ['notification', v]))
})
test('a missing native module does not interrupt the action', () => {
  feedback.mockRejectedValueOnce(new Error('unavailable'))
  haptics.select()
  expect(feedback).toHaveBeenCalledOnce()
})
