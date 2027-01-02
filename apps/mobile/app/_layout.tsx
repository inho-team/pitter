import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { observeAccessibility, useAccessibility } from '../src/ui/accessibility'
import { GitHubControls } from '../src/ui/github-context'
import { renderGitHub } from '../src/ui/github-account'
import { ReportHosts } from '../src/ui/bug-report'
import { NativeRecovery } from '../src/ui/error-boundary'
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Animated, Text, Image, useColorScheme, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ConnectionProvider, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { useHinge, splitAtHinge } from '../src/state/fold'
import { columnsOf, listWidth } from '../src/state/layout'
import { LISTS, type List } from '../src/state/menu'
import { AppLockGate, appLock } from '../src/ui/app-lock'
import { ColumnsProvider, SidePane, StripProvider, usePlace, WindowInsetsProvider, WorkPane } from '../src/ui/columns'
import { PushListener } from '../src/ui/push'
import { Rail } from '../src/ui/rail'
import { useColors } from '../src/ui/theme'
import { useFade } from '../src/ui/conversation-motion'
import { bodyStatusBar, headStatusBar, MOTION } from '../src/ui/tokens'
import { UpdateBanner } from '../src/ui/update-banner'
import { UpdateRequired } from '../src/ui/update-required'
import { useForegroundUpdate, useUpdatePrompt } from '../src/updates'
import Activity from './(tabs)/activity'
import Dms from './(tabs)/dms'
import Home from './(tabs)/index'
import More from './(tabs)/more'
import Tickets from './tickets'

export default function Layout() {
  const colors = useColors()
  const light = useColorScheme() === 'light'
  useForegroundUpdate()
  useEffect(observeAccessibility, [])
  const theme = useMemo(() => {
    const base = light ? DefaultTheme : DarkTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accentText,
        background: colors.canvas,
        card: colors.raised,
        text: colors.strong,
        border: colors.lineSubtle,
      },
    }
  }, [light, colors])
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={theme}>
        <NativeRecovery root>
          <ConnectionProvider>
            <AppLockGate>
              <Pages />
            </AppLockGate>
          </ConnectionProvider>
        </NativeRecovery>
      </ThemeProvider>
    </GestureHandlerRootView>
  )
}

function LiveNotice() {
  const {
    lists: { liveChange },
  } = useConnection()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [dismissed, dismiss] = useState<typeof liveChange>()
  useEffect(() => {
    if (!liveChange) return
    const timer = setTimeout(() => dismiss(liveChange), 4500)
    return () => clearTimeout(timer)
  }, [liveChange])
  if (!liveChange || dismissed === liveChange) return null
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        bottom: insets.bottom + 64,
        left: 20,
        right: 20,
        backgroundColor: colors.raised,
        padding: 12,
        borderRadius: 10,
      }}
    >
      <Text accessibilityLiveRegion="polite" style={{ color: colors.strong }}>
        {t(`live.${liveChange.kind}`, { name: liveChange.name })}
      </Text>
    </View>
  )
}

function sessionColumns(paired: boolean, width: number, height: number, hinge: ReturnType<typeof useHinge>) {
  if (!paired || (hinge?.halfOpened && !hinge.vertical)) return 'one'
  return columnsOf(width, height)
}

function Pages() {
  const { session, lists, phase } = useConnection()
  const prompt = useUpdatePrompt(phase)
  const [bannerHeight, setBannerHeight] = useState(0)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const hinge = useHinge()
  const band = splitAtHinge(width, hinge)
  if (session.kind === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        <Image
          source={require('../assets/icon-foreground.png')}
          style={{ width: 168, height: 168 }}
          fadeDuration={0}
          accessibilityLabel={`Pitter. ${t('common.loading')}`}
        />
      </View>
    )
  }
  const paired = session.kind === 'paired'
  const columns = sessionColumns(paired, width, height, hinge)
  const wide = columns !== 'one'
  const banner = paired && prompt.visible
  return (
    <ReportHosts.Provider value={lists.hosts}>
      <GitHubControls.Provider value={paired ? renderGitHub : null}>
        <WindowInsetsProvider key={session.kind === 'paired' ? session.credentials.origin : 'unpaired'} value={insets}>
          {paired && (
            <NativeRecovery quiet>
              <PushListener locked={appLock.locked} />
            </NativeRecovery>
          )}
          <ColumnsProvider value={columns}>
            {paired && prompt.required && (
              <NativeRecovery quiet>
                <UpdateRequired update={prompt.update} />
              </NativeRecovery>
            )}
            <StripProvider value={banner ? bannerHeight : 0}>
              <View
                style={
                  wide || banner ? { flex: 1, paddingTop: insets.top, backgroundColor: colors.headBar } : { flex: 1 }
                }
              >
                {banner && (
                  <NativeRecovery quiet>
                    <UpdateBanner update={prompt.update} later={prompt.later} onHeight={setBannerHeight} />
                  </NativeRecovery>
                )}
                <View
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    ...(band && !wide && { width: band.right, alignSelf: 'flex-end' }),
                  }}
                >
                  {wide && (
                    <View style={{ flexDirection: 'row', ...(band && { width: band.left, marginRight: band.gap }) }}>
                      <NativeRecovery quiet>
                        <Rail />
                      </NativeRecovery>
                      <ListPane width={band ? undefined : listWidth(width)} />
                    </View>
                  )}

                  {/* 접고 펼 때 열어 둔 화면이 사라지지 않게 늘 같은 자리에 둔다. */}
                  <View style={{ flex: 1 }}>
                    <Screens paired={paired} underHead={wide || banner} />
                  </View>
                </View>
              </View>
            </StripProvider>
          </ColumnsProvider>
          {paired && (
            <NativeRecovery quiet>
              <LiveNotice />
            </NativeRecovery>
          )}
        </WindowInsetsProvider>
      </GitHubControls.Provider>
    </ReportHosts.Provider>
  )
}

const PAGES: Record<List, () => React.JSX.Element> = {
  index: Home,
  dms: Dms,
  activity: Activity,
  tickets: Tickets,
  more: More,
}

function PaneList({ name, active }: { name: List; active: boolean }) {
  const Page = PAGES[name]
  const { opacity } = useFade(active, MOTION.change, 0, false)
  return (
    <Animated.View style={{ flex: 1, display: active ? 'flex' : 'none', opacity }}>
      <NativeRecovery>
        <Page />
      </NativeRecovery>
    </Animated.View>
  )
}

/** The list column. Lists stay mounted once opened, so they keep their scroll position and search text. */
function ListPane({ width }: { width: number | undefined }) {
  const colors = useColors()
  const { list } = usePlace()
  const [seen, setSeen] = useState<List[]>([list])
  if (!seen.includes(list)) setSeen([...seen, list])
  return (
    <View
      style={{
        ...(width ? { width } : { flex: 1 }),
        borderRightWidth: 1,
        borderRightColor: colors.lineSubtle,
      }}
    >
      <SidePane>
        {LISTS.filter((x) => seen.includes(x.name)).map(({ name }) => (
          <PaneList key={name} name={name} active={name === list} />
        ))}
      </SidePane>
    </View>
  )
}

/** underHead means the head color is behind the clock on every screen, not only on the tabs. */
function Screens({ paired, underHead }: { paired: boolean; underHead: boolean }) {
  const colors = useColors()
  const statusBarStyle = headStatusBar(colors)
  const { reduced } = useAccessibility()
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        ...(reduced ? { animation: 'fade' as const, animationDuration: MOTION.reduced } : {}),
        contentStyle: { backgroundColor: colors.canvas },
        // Android turns the icons white on a screen without its own style once any other screen has one.
        statusBarStyle: underHead ? statusBarStyle : bodyStatusBar(colors),
      }}
      screenLayout={({ route, options, children }) => (
        <WorkPane id={route.key} modal={options.presentation === 'modal'}>
          <NativeRecovery key={route.key}>{children}</NativeRecovery>
        </WorkPane>
      )}
    >
      <Stack.Protected guard={paired}>
        <Stack.Screen name="(tabs)" options={{ statusBarStyle }} />
        <Stack.Screen name="settings" />
        <Stack.Screen name="add-computer" options={{ presentation: 'modal' }} />
        <Stack.Screen name="admin" />
        <Stack.Screen name="logs" />
        <Stack.Screen name="bots" />
        <Stack.Screen name="bot/[id]" />
        <Stack.Screen name="team/[id]" />
        <Stack.Screen name="spaces" />
        <Stack.Screen name="computers" />
        <Stack.Screen name="floor" />
        <Stack.Screen name="tickets" />
        <Stack.Screen name="workflows" />
        <Stack.Screen name="schedule" />
        <Stack.Screen name="event/[id]" />
        <Stack.Screen name="knowledge" />
        <Stack.Screen name="knowledge/[topic]" />
        <Stack.Screen name="source/[id]" />
        <Stack.Screen name="remote-projects" />
        <Stack.Screen name="connections" />
        <Stack.Screen name="server-files/[id]" />
        <Stack.Screen name="server-edit/[id]" />
        <Stack.Screen name="transfers/[id]" />
        <Stack.Screen name="workflow/[id]" />
        <Stack.Screen name="workflow-edit/[id]" />
        <Stack.Screen name="new-workflow" />
        <Stack.Screen name="run/[id]" />
        <Stack.Screen name="room/[id]" />
        <Stack.Screen name="room-info/[id]" />
        <Stack.Screen name="session/[host]/[id]" />
        <Stack.Screen name="approval/[id]" />
        <Stack.Screen name="control/[id]" />
        <Stack.Screen name="reply/[host]/[id]" />
        <Stack.Screen name="checks/[target]" />
        <Stack.Screen name="usage" />
        <Stack.Screen name="worktree/[host]/[id]" />
        <Stack.Screen name="terminal/[host]/[id]" />
        <Stack.Screen name="screen/[host]" />
        <Stack.Screen name="devices/[host]" />
        <Stack.Screen name="device/[host]/[id]" />
        <Stack.Screen name="browsers" />
        <Stack.Screen name="studio" />
        <Stack.Screen name="browser/[id]" />
        <Stack.Screen name="tab/[id]" />
        <Stack.Screen name="files/[host]/[id]" />
        <Stack.Screen name="file/[host]/[id]" />
        <Stack.Screen name="changes/[host]/[id]" />
        <Stack.Screen name="diff/[host]/[id]" />
        <Stack.Screen name="edit/[host]/[id]" />
        <Stack.Screen name="history/[host]/[id]" />
        <Stack.Screen name="branches/[host]/[id]" />
        <Stack.Screen name="ticket/[id]" />
        <Stack.Screen name="answer" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new-room" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="jump" options={{ presentation: 'modal' }} />
        <Stack.Screen name="new-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="remove-worktree" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-add" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-topic" options={{ presentation: 'modal' }} />
        <Stack.Screen name="knowledge-source" options={{ presentation: 'modal' }} />
        <Stack.Screen name="connection" options={{ presentation: 'modal' }} />
        <Stack.Screen name="connect-server" options={{ presentation: 'modal' }} />
        <Stack.Screen name="options/[host]/[id]" options={{ presentation: 'modal' }} />
      </Stack.Protected>
      <Stack.Protected guard={!paired}>
        <Stack.Screen name="connect" />
        <Stack.Screen name="pair" />
        <Stack.Screen name="tour" />
      </Stack.Protected>
      <Stack.Screen name="privacy" />
    </Stack>
  )
}
