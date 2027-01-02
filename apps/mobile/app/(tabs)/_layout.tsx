import { haptics } from '../../src/ui/haptics'
import { Tabs } from 'expo-router'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { TABS } from '../../src/state/menu'
import { needsOf } from '../../src/state/spaces'
import { Blank } from '../../src/ui/blank'
import { useColumns } from '../../src/ui/columns'
import { Icon } from '../../src/ui/icons'
import { Text, useColors } from '../../src/ui/theme'
import { useAccessibility } from '../../src/ui/accessibility'
import { MOTION, SIZES } from '../../src/ui/tokens'

export default function TabsLayout() {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { lists } = useConnection()
  const needs = needsOf(lists)
  // On a wide screen the rail outside switches tabs.
  const columns = useColumns()
  const { reduced } = useAccessibility()
  return (
    <Tabs
      {...(columns === 'one' ? {} : { tabBar: () => null })}
      // 세 칸이면 목록은 왼쪽 칸에 있다. 고른 탭은 여기에 그대로 두어 폭이 바뀌어도 이어진다.
      screenLayout={({ children }) => (columns === 'split' ? <Blank /> : children)}
      screenOptions={{
        headerShown: false,
        animation: columns === 'split' ? 'none' : 'fade',
        transitionSpec: {
          animation: 'timing',
          config: { duration: reduced ? MOTION.reduced : MOTION.change },
        },
        tabBarLabelPosition: 'below-icon',
        tabBarActiveTintColor: colors.strong,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.canvas,
          borderColor: colors.lineSubtle,
          height: SIZES['size.tabbar'] + insets.bottom,
        },
      }}
    >
      {TABS.map(({ name, title, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          listeners={({ navigation }) => ({
            tabPress: () => {
              if (!navigation.isFocused()) haptics.select()
            },
          })}
          options={{
            title: t(title),
            tabBarIcon: ({ focused, color }) => (
              <View>
                <Icon name={icon} size={25} color={String(color)} solid={focused ? colors.canvas : undefined} />
                {/* The tab label reads out the count. Details are on the Activity screen. */}
                {name === 'activity' && needs > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: -3,
                      right: -4,
                      width: 13,
                      height: 13,
                      borderRadius: 7,
                      borderWidth: 2,
                      borderColor: colors.canvas,
                      backgroundColor: colors.badgeFill,
                    }}
                  />
                )}
              </View>
            ),
            // 탭 이름은 줄바꿈하지 않는다. 큰 글자에서도 한 줄에 들어갈 만큼만 키운다.
            tabBarLabel: ({ focused }) => (
              <Text
                kind="caption"
                color={focused ? 'strong' : 'muted'}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                {...(focused ? { style: { fontWeight: '700' } } : {})}
              >
                {t(title)}
              </Text>
            ),
            ...(name === 'activity' && needs > 0
              ? { tabBarAccessibilityLabel: `${t('tab.activity')}, ${t('host.need', { n: needs })}` }
              : {}),
          }}
        />
      ))}
    </Tabs>
  )
}
