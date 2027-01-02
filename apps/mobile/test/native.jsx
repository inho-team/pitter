import React, { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, afterEach, vi, expect } from 'vitest'

// Keep native events under test control. In particular, currentState must change before subscribers run.
const listeners = new Set()
export const appState = {
  currentState: 'active',
  addEventListener: (_, fn) => {
    listeners.add(fn)
    return { remove: () => listeners.delete(fn) }
  },
}
export const transition = (state) =>
  act(async () => {
    appState.currentState = state
    for (const notify of listeners) notify(state)
  })
const focused = new Set()
function useFocusEffect(effect) {
  useEffect(() => {
    const leave = effect()
    focused.add(effect)
    return () => {
      focused.delete(effect)
      leave?.()
    }
  }, [effect])
}
/** The person comes back to the screen from another one. */
export const focusScreen = () =>
  act(async () => {
    for (const effect of focused) effect()
  })
export const alert = vi.fn()
export const settings = vi.fn()
export const openURL = vi.fn()
export const router = {
  canGoBack: vi.fn(() => true),
  navigate: vi.fn(),
  back: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
}
export const openTerminal = vi.fn()
export const scrollToIndex = vi.fn()
export const route = { params: {}, path: '/', width: 390 }
export const dispatch = vi.fn()
export const insets = { top: 0, left: 0, bottom: 0, right: 0 }

export function Box({
  children,
  accessibilityElementsHidden,
  importantForAccessibility,
  accessibilityLabel,
  accessibilityRole,
}) {
  return (
    <div
      aria-hidden={accessibilityElementsHidden}
      data-importance={importantForAccessibility}
      aria-label={accessibilityLabel}
      role={accessibilityRole}
    >
      {children}
    </div>
  )
}
export function Button({
  label,
  children,
  onPress,
  onLongPress,
  hitSlop,
  style,
  disabled,
  busy,
  accessibilityLabel,
  on,
  selected,
  accessibilityState,
}) {
  const raw = typeof style === 'function' ? style({ pressed: false }) : style
  const size = Array.isArray(raw) ? Object.assign({}, ...raw.flat().filter(Boolean)) : raw
  return (
    <button
      data-target={typeof hitSlop === 'number' && size?.width ? size.width + hitSlop * 2 : undefined}
      disabled={disabled || busy || accessibilityState?.disabled}
      aria-label={accessibilityLabel ?? label}
      aria-pressed={on ?? selected ?? accessibilityState?.selected ?? accessibilityState?.checked}
      aria-expanded={accessibilityState?.expanded}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {label ?? (typeof children === 'function' ? children({ pressed: false }) : children)}
    </button>
  )
}
/** Keeps the help line, which the button name alone would hide. */
const CheckRow = ({ help, ...props }) => (
  <>
    <Button {...props} />
    {help ? <span>{help}</span> : null}
  </>
)
export function Field({
  label,
  accessibilityLabel,
  value,
  onChangeText,
  editable,
  secureTextEntry,
  placeholder,
  multiline,
  textBreakStrategy,
  defaultValue,
  style,
}) {
  if (multiline && !secureTextEntry)
    return (
      <textarea
        data-break={textBreakStrategy}
        data-align={style?.textAlignVertical}
        data-padding={style?.paddingVertical}
        data-max-height={style?.maxHeight}
        data-line-height={style?.lineHeight}
        aria-label={accessibilityLabel ?? label}
        value={value}
        defaultValue={defaultValue}
        placeholder={placeholder}
        disabled={editable === false}
        onInput={(e) => onChangeText(e.target.value)}
      />
    )
  return (
    <input
      type={secureTextEntry ? 'password' : 'text'}
      aria-label={accessibilityLabel ?? label}
      value={value ?? ''}
      placeholder={placeholder}
      disabled={editable === false}
      onInput={(e) => onChangeText(e.target.value)}
    />
  )
}
export function Modal({ visible = true, children, animationType }) {
  return (
    <section data-animation={animationType} hidden={!visible}>
      {visible && children}
    </section>
  )
}
export function Panel({ title, subtitle, children, action, footer, right, below, floating }) {
  return (
    <div>
      {title}
      {subtitle}
      {right}
      {below}
      {floating}
      {children}
      {action}
      {footer}
    </div>
  )
}
export function Text({ children, onPress, accessibilityRole, style, numberOfLines, color }) {
  return onPress ? (
    <button onClick={onPress}>{children}</button>
  ) : (
    <span data-color={color} data-lines={numberOfLines} role={accessibilityRole} data-weight={style?.fontWeight}>
      {children}
    </span>
  )
}
export function Picker({ options, onPick, value, label }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value)}>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
export const Empty = () => null
vi.mock('react-native-svg', () => ({
  default: Empty,
  Path: Empty,
  Circle: Empty,
  Defs: Empty,
  LinearGradient: Empty,
  Stop: Empty,
  Rect: Empty,
}))
export const scrollToOffset = vi.fn()
const animation = () => ({ start: vi.fn(), stop: vi.fn() })
vi.mock('react-native', () => ({
  AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: vi.fn() }) },
  Animated: {
    createAnimatedComponent: (Component) => Component,
    View: Box,
    Value: class {
      interpolate() {
        return 0
      }
      setValue() {}
    },
    subtract: vi.fn(),
    timing: vi.fn(animation),
    sequence: animation,
    loop: animation,
  },
  Easing: { linear: vi.fn() },

  FlatList: ({
    ref,
    onScroll,
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }) => (
    <div
      ref={(el) => {
        if (ref) ref.current = el ? { scrollToOffset, scrollToIndex } : null
      }}
      onScroll={(e) => onScroll?.({ nativeEvent: { contentOffset: { y: e.currentTarget.scrollTop } } })}
    >
      {ListHeaderComponent}
      {data.length === 0 && ListEmptyComponent}
      {data.map((item, index) => (
        <div data-row={index} key={keyExtractor?.(item, index) ?? index}>
          {renderItem({ item, index })}
        </div>
      ))}
      {ListFooterComponent}
    </div>
  ),
  ActivityIndicator: Empty,
  useColorScheme: () => 'light',
  View: Box,
  Keyboard: { dismiss: vi.fn(), addListener: () => ({ remove: () => {} }) },
  KeyboardAvoidingView: Box,
  Text,
  ScrollView: Box,
  Pressable: Button,
  TextInput: Field,
  Modal,
  Image: ({ source, resizeMode, accessibilityLabel }) => (
    <img aria-label={accessibilityLabel} src={source.uri} data-mode={resizeMode} />
  ),
  AppState: appState,
  Alert: { alert },
  Linking: { openSettings: settings, openURL },
  Platform: { OS: 'android', select: (options) => options.android ?? options.default },
  StyleSheet: { absoluteFill: {}, create: (x) => x, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: route.width, height: route.height ?? 840 }),
}))
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: React.createContext(null),
  useSafeAreaInsets: () => insets,
  SafeAreaView: Box,
  SafeAreaProvider: Box,
}))
vi.mock('expo-router', () => ({
  router,
  Redirect: ({ href }) => <span>{href}</span>,
  Stack: Object.assign(
    ({ children, screenLayout, screenOptions }) => (
      <nav data-status-bar={screenOptions?.statusBarStyle}>{route.screens?.(screenLayout) ?? children}</nav>
    ),
    {
      Protected: ({ guard, children }) => (guard ? children : null),
      Screen: ({ name, options }) => (
        <span data-route={name} data-presentation={options?.presentation}>
          {name}
        </span>
      ),
    },
  ),
  Tabs: Object.assign(({ children, tabBar }) => <div data-bar={tabBar ? 'hidden' : 'shown'}>{children}</div>, {
    Screen: ({ name, options }) => <span data-tab={name}>{options.title}</span>,
  }),
  DefaultTheme: { colors: {} },
  DarkTheme: { colors: {} },
  ThemeProvider: Box,
  usePathname: () => route.path,
  useRootNavigationState: () => route.nav ?? { key: route.ready === false ? undefined : 'root' },
  useNavigationContainerRef: () => ({ current: { dispatch } }),
  useNavigation: () => ({ isFocused: () => true }),
  useLocalSearchParams: () => route.params,
  useFocusEffect,
}))
vi.mock('../src/ui/theme', async () => {
  const { SKIN_PALETTES } = await import('../src/ui/tokens')
  return { Text, mono: 'monospace', useColors: () => SKIN_PALETTES.navy.light, useLargeText: () => false }
})
vi.mock('../src/ui/field', () => ({
  Mark: Empty,
  Picked: Empty,
  Check: CheckRow,
  Toggle: Button,
  Choice: Button,
  Field,
  Picker,
  Swatches: Empty,
}))
vi.mock('../src/ui/parts', async () => {
  const { ScreenContent } = await import('../src/ui/screen-content')
  return {
    Button,
    IconButton: ({ label, ...props }) => <Button {...props} accessibilityLabel={label} />,
    StatusLabel: ({ text }) => <span>{text}</span>,
    SectionTitle: Text,
    Face: Empty,
    clock: (at) => String(at),
    Row: ({ label, children, ...rest }) => (
      <Button accessibilityLabel={label} {...rest}>
        {children}
      </Button>
    ),
    openSession: vi.fn(),
    useSessionOpen: () => false,
    sessionHref: ({ hostId, sessionId }) => ({
      pathname: '/session/[host]/[id]',
      params: { host: hostId, id: sessionId },
    }),
    openOptions: vi.fn(),
    Fact: ({ name, value }) => (
      <div>
        {name}
        {value}
      </div>
    ),
    Card: Box,
    Screen: ({ list, listFooter, children, ...props }) => (
      <Panel {...props}>
        <ScreenContent rows={list} tail={listFooter}>
          {children}
        </ScreenContent>
      </Panel>
    ),
    Note: Panel,
    Waiting: () => <span>waiting</span>,
    openTerminal,
    openChanges: vi.fn(),
    EDGE: 16,
  }
})
// Preserve interpolated values so the tests can distinguish e.g. remove actions for two different files.
vi.mock('../src/i18n', () => ({
  serverText: (text) => text,
  reviewReply: (text) => text,
  lang: 'en',
  asking: (_, names) => names.join(', '),
  ago: () => 'earlier',
  josa: () => '',
  t: (key, values) => [key, ...Object.values(values ?? {})].join(' '),
}))
let root
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('React', React)
  vi.stubGlobal('__DEV__', false)
  appState.currentState = 'active'
  Object.assign(route, { params: {}, path: '/', width: 390, height: 840, ready: true, nav: null, screens: null })
  root = createRoot(document.body)
})
afterEach(() => {
  act(() => root.unmount())
  listeners.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
export const render = (node) => act(async () => root.render(node))
export const advance = (ms) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
export const content = () => document.body.textContent
export const findButton = (label, scope = document) =>
  Array.from(scope.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === label)
export function button(label, scope) {
  const b = findButton(label, scope)
  expect(b, 'Missing button ' + label + ' in ' + content()).toBeDefined()
  return b
}
export const click = (label, scope) => act(async () => button(label, scope).click())
export function input(label) {
  const el = document.querySelector(':is(input,textarea)[aria-label="' + label + '"]')
  expect(el, 'Missing field ' + label).not.toBeNull()
  return el
}
export const type = (label, value) =>
  act(async () => {
    const el = input(label)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
export const select = (label, value) =>
  act(async () => {
    const el = document.querySelector('select[aria-label="' + label + '"]')
    el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
export function pending() {
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

vi.mock('../src/ui/haptics', () => ({
  haptics: { select: vi.fn(), grab: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))
vi.mock('../src/ui/accessibility', () => ({
  observeAccessibility: () => () => {},
  useAccessibility: () => ({ reader: false, reduced: true }),
}))
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: Box,
  GestureDetector: Box,
  Gesture: {
    Native: () => ({}),
    Pan: () => {
      const pan = new Proxy({}, { get: () => () => pan })
      return pan
    },
  },
}))
vi.mock('react-native-worklets', () => ({ scheduleOnRN: (fn, ...args) => fn(...args) }))
vi.mock('react-native-reanimated', () => ({
  default: { View: Box, ScrollView: Box },
  Easing: { bezier: vi.fn() },
  ReduceMotion: { Never: 'never' },
  useSharedValue: (value) =>
    React.useRef({
      get: () => value,
      set: (next) => {
        value = next
      },
    }).current,
  useAnimatedStyle: (fn) => fn(),
  useAnimatedScrollHandler: (fn) => fn,
  withTiming: (value, _, done) => {
    done?.(true)
    return value
  },
  withSpring: (value, _, done) => {
    done?.(true)
    return value
  },
  cancelAnimation: vi.fn(),
}))
