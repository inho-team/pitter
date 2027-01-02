// @vitest-environment jsdom
import { SKINS, SKIN_NAMES } from '@pitter/protocol'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { skin } from '../src/state/skin'
import { Rail } from '../src/ui/rail'
import { SkinCard } from '../src/ui/skin'
import { SKIN_PALETTES } from '../src/ui/tokens'

const scheme = vi.hoisted(() => vi.fn())
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options) => options.default },
  useColorScheme: scheme,
  View: ({ children, accessibilityRole, style }) => (
    <div role={accessibilityRole} data-bg={style?.backgroundColor}>
      {children}
    </div>
  ),
  Text: ({ children, style }) => <span data-color={Object.assign({}, ...style).color}>{children}</span>,
  Pressable: ({ children, accessibilityRole, accessibilityLabel, accessibilityState, onPress }) => (
    <button
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-selected={accessibilityState.selected}
      aria-checked={accessibilityState.checked}
      onClick={onPress}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
}))
vi.mock('../src/state/device-prefs', () => ({ savedSkin: () => 'pitter', saveSkin: vi.fn() }))
vi.mock('../src/i18n', async () => {
  const { translator } = await import('../src/i18n/text')
  return { lang: 'ko', t: translator('ko') }
})
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ lists: {} }) }))
vi.mock('../src/state/spaces', () => ({ needsOf: () => 0 }))
vi.mock('../src/ui/columns', () => ({
  useSide: () => false,
  usePlace: () => ({ tab: 'dms' }),
  useShowTab: () => vi.fn(),
  useWindowInsets: () => ({ left: 0 }),
}))
vi.mock('../src/ui/icons', () => ({ Icon: ({ color }) => <i data-color={color} /> }))
vi.mock('../src/ui/haptics', () => ({ haptics: { select: vi.fn() } }))
vi.mock('../src/ui/count-badge', () => ({ CountBadge: () => null }))
vi.mock('../src/ui/parts', () => ({ Card: 'div', SectionTitle: 'h2' }))
vi.mock('../src/ui/field', () => ({ Mark: () => null, Picked: () => null }))

let container
let root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  vi.unstubAllGlobals()
})

const rail = () => container.querySelector('[role="tablist"]')

test.each(SKINS.flatMap((id) => ['light', 'dark'].map((theme) => [id, theme])))(
  '레일은 %s 스킨의 %s 테마에서 화면 머리와 같은 색을 쓴다',
  async (id, theme) => {
    scheme.mockReturnValue(theme)
    skin.pick(id)
    await act(() => root.render(<Rail />))
    const colors = SKIN_PALETTES[id][theme]
    expect(rail().dataset.bg).toBe(colors.headBar)
    const selected = rail().querySelector('[aria-label="DM"][aria-selected="true"]')
    expect(selected.firstElementChild.dataset.bg).toBe(colors.headField)
    for (const tab of rail().querySelectorAll('[role="tab"]')) {
      expect(tab.querySelector('i').dataset.color).toBe(colors.headOn)
      expect(tab.querySelector('span').dataset.color).toBe(colors.headOn)
    }
    if (theme === 'light' && id !== 'navy') expect(['#111827', '#1f2a40']).not.toContain(rail().dataset.bg)
  },
)

test('설정에서 남색을 주황으로 바꾸면 열린 레일에 즉시 반영된다', async () => {
  scheme.mockReturnValue('light')
  skin.pick('navy')
  await act(() =>
    root.render(
      <>
        <Rail />
        <SkinCard />
      </>,
    ),
  )
  const mounted = rail()
  expect(mounted.dataset.bg).toBe('#111827')
  expect([...mounted.querySelectorAll('span')].map((label) => label.textContent)).toEqual([
    '홈',
    'DM',
    '활동',
    '더보기',
  ])
  const orange = container.querySelector(`[role="radio"][aria-label="${SKIN_NAMES.pitter.ko}"]`)
  await act(() => orange.click())
  expect(orange.getAttribute('aria-checked')).toBe('true')
  expect(rail()).toBe(mounted)
  expect(mounted.dataset.bg).toBe('#f07454')
})
