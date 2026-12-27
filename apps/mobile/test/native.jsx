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
export const alert = vi.fn()
export const settings = vi.fn()
export const openURL = vi.fn()
export const router = { navigate: vi.fn(), back: vi.fn(), replace: vi.fn(), push: vi.fn() }
export const openTerminal = vi.fn()
export const route = { params: {}, path: '/', width: 390 }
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
  disabled,
  busy,
  accessibilityLabel,
  on,
  selected,
  accessibilityState,
}) {
  return (
    <button
      disabled={disabled || busy || accessibilityState?.disabled}
      aria-label={accessibilityLabel ?? label}
      aria-pressed={on ?? selected ?? accessibilityState?.selected ?? accessibilityState?.checked}
      onClick={onPress}
    >
      {label ?? children}
    </button>
  )
}
export function Field({
  label,
  accessibilityLabel,
  value,
  onChangeText,
  editable,
  secureTextEntry,
  placeholder,
  multiline,
  defaultValue,
}) {
  if (multiline && !secureTextEntry)
    return (
      <textarea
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
export function Text({ children, onPress, accessibilityRole, style }) {
  return onPress ? (
    <button onClick={onPress}>{children}</button>
  ) : (
    <span role={accessibilityRole} data-weight={style?.fontWeight}>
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
vi.mock('react-native', () => ({
  FlatList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListEmptyComponent, ListFooterComponent }) => (
    <div>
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
  Keyboard: { dismiss: vi.fn() },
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
  useWindowDimensions: () => ({ width: route.width, height: 840 }),
}))
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => insets,
  SafeAreaView: Box,
  SafeAreaProvider: Box,
}))
vi.mock('expo-router', () => ({
  router,
  Stack: Object.assign(({ children }) => <nav>{children}</nav>, {
    Protected: ({ guard, children }) => (guard ? children : null),
    Screen: ({ name, options }) => (
      <span data-route={name} data-presentation={options?.presentation}>
        {name}
      </span>
    ),
  }),
  DefaultTheme: { colors: {} },
  DarkTheme: { colors: {} },
  ThemeProvider: Box,
  usePathname: () => route.path,
  useLocalSearchParams: () => route.params,
  useFocusEffect: (cb) => useEffect(cb, [cb]),
}))
vi.mock('../src/ui/theme', () => ({ Text, mono: 'monospace', useColors: () => ({}), useLargeText: () => false }))
vi.mock('../src/ui/field', () => ({ Mark: Empty, Check: Button, Choice: Button, Field, Picker, Swatches: Empty }))
vi.mock('../src/ui/parts', async () => {
  const { ScreenContent } = await import('../src/ui/screen-content')
  return {
    Button,
    IconButton: Button,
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
    headStatusBar: () => 'dark',
    UpdateNotice: () => <span>pending update</span>,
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
    EDGE: 16,
  }
})
// Preserve interpolated values so the tests can distinguish e.g. remove actions for two different files.
vi.mock('../src/i18n', () => ({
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
  Object.assign(route, { params: {}, path: '/', width: 390 })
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
export const findButton = (label) =>
  Array.from(document.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === label)
export function button(label) {
  const b = findButton(label)
  expect(b, 'Missing button ' + label + ' in ' + content()).toBeDefined()
  return b
}
export const click = (label) => act(async () => button(label).click())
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
