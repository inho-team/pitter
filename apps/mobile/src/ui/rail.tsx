import { CountBadge } from './count-badge'
import { haptics } from './haptics'
import { Platform, Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import type { Tab } from '../state/layout'
import { needsOf } from '../state/spaces'
import { usePlace, useShowTab, useWindowInsets } from './columns'
import { Icon, type IconName } from './icons'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export const TAB_ITEMS: { name: Tab; key: 'home' | 'dms' | 'activity' | 'more'; icon: IconName }[] = [
  { name: 'index', key: 'home', icon: 'home' },
  { name: 'dms', key: 'dms', icon: 'dm' },
  { name: 'activity', key: 'activity', icon: 'bell' },
  { name: 'more', key: 'more', icon: 'more' },
]

/** 넓은 화면의 왼쪽 레일. 대화나 채널을 열어도 그대로 남는다. */
export function Rail() {
  const colors = useColors()
  const insets = useWindowInsets()
  const needs = needsOf(useConnection().lists)
  const { tab } = usePlace()
  const show = useShowTab()
  return (
    <View
      accessibilityRole="tablist"
      style={{
        width: SIZES['size.rail'] + insets.left,
        paddingLeft: insets.left,
        paddingTop: SIZES['space.2'],
        gap: SIZES['space.2'],
        backgroundColor: colors.headBar,
      }}
    >
      {TAB_ITEMS.map(({ name, key, icon }) => {
        const on = tab === name
        const count = key === 'activity' ? needs : 0
        return (
          <Pressable
            key={name}
            // iOS는 tab 역할을 누르는 부품으로 알리지 않는다.
            accessibilityRole={Platform.OS === 'ios' ? 'button' : 'tab'}
            accessibilityState={{ selected: on }}
            accessibilityLabel={[t(`tab.${key}`), count > 0 && t('host.need', { n: count })].filter(Boolean).join(', ')}
            onPress={() => {
              show(name)
              if (!on) haptics.select()
            }}
            style={{ minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: SIZES['space.1'] }}
          >
            {({ pressed }) => (
              <>
                <View
                  style={{
                    paddingHorizontal: SIZES['space.3'],
                    paddingVertical: SIZES['space.1'],
                    borderRadius: SIZES['radius.control'],
                    backgroundColor: on || pressed ? colors.headField : undefined,
                  }}
                >
                  <View>
                    <Icon name={icon} color={colors.headOn} solid={on ? colors.headField : undefined} />
                    {count > 0 && <CountBadge overIcon count={count} />}
                  </View>
                </View>
                <Text kind="caption" color="headOn" numberOfLines={1} maxFontSizeMultiplier={1.3}>
                  {t(`tab.${key}`)}
                </Text>
              </>
            )}
          </Pressable>
        )
      })}
    </View>
  )
}
