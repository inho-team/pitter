import * as Expo from 'expo-haptics'
import { Platform } from 'react-native'
import { hapticsOn } from '../state/device-prefs'
import { accessibility } from './accessibility'
import type { HAPTICS } from './tokens'

type Cue = keyof typeof HAPTICS
async function play(cue: Cue) {
  const { reader, reduced } = accessibility()
  if (reader || (reduced && (cue === 'select' || cue === 'grab')) || !hapticsOn()) return
  try {
    if (Platform.OS === 'android') {
      const android = Expo.AndroidHaptics
      await Expo.performAndroidHapticsAsync(
        {
          select: Number(Platform.Version) >= 34 ? android.Segment_Tick : android.Clock_Tick,
          grab: android.Long_Press,
          success: android.Confirm,
          warning: android.Reject,
          error: android.Reject,
        }[cue],
      )
    } else if (Platform.OS === 'ios') {
      if (cue === 'select') await Expo.selectionAsync()
      else if (cue === 'grab') await Expo.impactAsync(Expo.ImpactFeedbackStyle.Light)
      else
        await Expo.notificationAsync(
          {
            success: Expo.NotificationFeedbackType.Success,
            warning: Expo.NotificationFeedbackType.Warning,
            error: Expo.NotificationFeedbackType.Error,
          }[cue],
        )
    }
  } catch {
    // The visible result already communicates the outcome, including on older binaries without ExpoHaptics.
  }
}
export const haptics = {
  select: () => void play('select'),
  grab: () => void play('grab'),
  success: () => void play('success'),
  warning: () => void play('warning'),
  error: () => void play('error'),
} satisfies Record<Cue, () => void>
