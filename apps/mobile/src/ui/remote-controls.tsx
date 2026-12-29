import type { ReactNode } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useColors } from './theme'
import { FIXED, SIZES } from './tokens'
export function RemoteFooter({ keyboard, children }: { keyboard: boolean; children: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        backgroundColor: colors.raised,
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        paddingBottom: keyboard ? 0 : insets.bottom,
      }}
    >
      {children}
    </View>
  )
}
export function RemoteCover({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'center',
        gap: SIZES['space.3'],
        padding: SIZES['space.6'],
        backgroundColor: FIXED.screenCover,
      }}
    >
      {children}
    </View>
  )
}
