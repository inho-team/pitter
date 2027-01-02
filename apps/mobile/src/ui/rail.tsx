import { router } from 'expo-router'
import { CountBadge } from './count-badge'
import { haptics } from './haptics'
import { Platform, Pressable, ScrollView, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { FOOT, LISTS } from '../state/menu'
import { needsOf } from '../state/spaces'
import { usePlace, useShowTab, useWindowInsets } from './columns'
import { Icon, type IconName } from './icons'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

function RailButton({
  icon,
  title,
  on,
  count = 0,
  onPress,
}: {
  icon: IconName
  title: string
  /** Only set on buttons that choose a list. The others open a screen. */
  on?: boolean
  count?: number
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      // iOS does not announce the tab role as something to press.
      accessibilityRole={Platform.OS === 'ios' || on === undefined ? 'button' : 'tab'}
      {...(on === undefined ? {} : { accessibilityState: { selected: on } })}
      accessibilityLabel={[title, count > 0 && t('host.need', { n: count })].filter(Boolean).join(', ')}
      onPress={onPress}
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
            {title}
          </Text>
        </>
      )}
    </Pressable>
  )
}

/** The left rail on a wide screen. It stays when a chat or a channel opens. */
export function Rail() {
  const colors = useColors()
  const insets = useWindowInsets()
  const needs = needsOf(useConnection().lists)
  const { list } = usePlace()
  const show = useShowTab()
  return (
    <View
      style={{
        width: SIZES['size.rail'] + insets.left,
        paddingLeft: insets.left,
        backgroundColor: colors.headBar,
      }}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        // Otherwise the first tap while typing only closes the keyboard.
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'space-between',
          paddingTop: SIZES['space.2'],
          paddingBottom: SIZES['space.2'] + insets.bottom,
          gap: SIZES['space.2'],
        }}
      >
        <View accessibilityRole="tablist" style={{ gap: SIZES['space.2'] }}>
          {LISTS.map(({ name, title, icon }) => (
            <RailButton
              key={name}
              icon={icon}
              title={t(title)}
              on={list === name}
              count={name === 'activity' ? needs : 0}
              onPress={() => {
                show(name)
                if (list !== name) haptics.select()
              }}
            />
          ))}
        </View>
        <View style={{ gap: SIZES['space.2'] }}>
          {FOOT.map(({ name, title, icon }) => (
            <RailButton key={name} icon={icon} title={t(title)} onPress={() => router.navigate(`/${name}`)} />
          ))}
        </View>
      </ScrollView>
    </View>
  )
}
