// @vitest-environment jsdom
import { StackRouter } from 'expo-router/build/react-navigation/routers/StackRouter.js'
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { Box, Empty, Modal, button, click, content, dispatch, findButton, render, route, router } from './native'
import { tickets } from './fixture'

// Runs the real rail, columns, Tickets and More over the router's own stack rules. Only the other screens are stand-ins.
vi.mock('../src/ui/bug-report', () => ({ ReportHosts: React.createContext(undefined) }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('expo-updates', () => ({}))
const prompt = vi.hoisted(() => ({}))
vi.mock('../src/updates', () => ({ useForegroundUpdate: () => {}, useUpdatePrompt: () => prompt }))
vi.mock('../src/ui/update-banner', () => ({ UpdateBanner: Empty }))
vi.mock('../src/connection/provider', () => ({
  ConnectionProvider: Box,
  useConnection: () => ({
    session: { kind: 'paired', credentials: { origin: 'https://host.invalid' } },
    phase: { kind: 'connected' },
    lists: { hosts: [], sessions: {}, trees: {}, tickets },
  }),
}))
vi.mock('../src/ui/app-lock', () => ({ appLock: { locked: false }, AppLockGate: Box, CoveredModal: Modal }))
vi.mock('../src/ui/push', () => ({ PushListener: Empty }))
vi.mock('../src/ui/error-boundary', () => ({ NativeRecovery: Box }))
vi.mock('../app/(tabs)/index', () => ({ default: () => <span>home list</span> }))
vi.mock('../app/(tabs)/activity', () => ({ default: () => <span>activity list</span> }))
vi.mock('../app/(tabs)/dms', () => ({ default: () => <span>dm list</span> }))

const TABS = ['index', 'dms', 'activity', 'more']
const names = ['(tabs)', 'tickets', 'ticket/[id]', 'session/[host]/[id]', 'settings', 'jump', 'spaces']
const stackRouter = StackRouter({ routeNames: names })
const options = { routeNames: names, routeParamList: {}, routeGetIdList: {} }
let Layout, Tickets, More, stack

const tabsRoute = (index = 0) => ({
  key: 'tabs',
  name: '(tabs)',
  state: { key: 'tabs-state', index, routes: TABS.map((name) => ({ name })) },
})
const open = (...routes) => {
  stack = {
    stale: false,
    type: 'stack',
    key: 'stack',
    routeNames: names,
    routeKeySeq: 0,
    index: routes.length - 1,
    routes: routes.map((r, i) => ({ key: r.name + i, ...r })),
  }
}
const apply = (action) => {
  if (action.type === 'JUMP_TO') {
    expect(action.target).toBe('tabs-state')
    const index = TABS.indexOf(action.payload.name)
    const routes = stack.routes.map((r) => (r.name === '(tabs)' ? { ...r, state: { ...r.state, index } } : r))
    stack = { ...stack, routes }
    return
  }
  const next = stackRouter.getStateForAction(stack, action, options)
  expect(next?.state, 'The stack refused ' + action.type).toBeDefined()
  stack = next.state
}
const go = (type) => (href) => {
  const { pathname, params } = typeof href === 'string' ? { pathname: href } : href
  apply({ type, payload: { name: pathname.slice(1), params } })
}

const chat = { name: 'session/[host]/[id]', params: { host: 'h', id: 's' } }
const SCREENS = {
  '(tabs)': () => <span>tabs</span>,
  tickets: () => <Tickets />,
  'ticket/[id]': () => <span>ticket form</span>,
  'session/[host]/[id]': () => <input aria-label="chat draft" />,
  settings: () => <span>settings screen</span>,
  jump: () => <span>search screen</span>,
  spaces: () => <span>spaces screen</span>,
}
const sync = () => (route.nav = { index: 0, routes: [{ name: '__root', state: stack }] })
const show = async (width, height) => {
  if (width) Object.assign(route, { width, height })
  sync()
  await render(<Layout />)
}
const press = async (label) => {
  await click(label)
  await show()
}
const opened = () => stack.routes.map((r) => r.name)
const work = () => document.querySelector('nav')
const selected = () =>
  [...document.querySelectorAll('[role=tablist] button[aria-pressed=true]')].map((b) => b.getAttribute('aria-label'))

beforeEach(async () => {
  prompt.visible = false
  route.screens = (layout) =>
    stack.routes.map((r) => {
      const Screen = SCREENS[r.name]
      return <div key={r.key}>{layout({ route: r, options: {}, children: <Screen /> })}</div>
    })
  dispatch.mockImplementation((action) => act(() => apply(action)))
  router.push.mockImplementation(go('PUSH'))
  router.navigate.mockImplementation(go('NAVIGATE'))
  router.canDismiss = () => stack.index > 0
  router.dismiss = (count) => apply({ type: 'POP', payload: { count } })
  router.dismissAll = () => apply({ type: 'POP_TO_TOP' })
  ;({ default: Layout } = await import('../app/_layout'))
  ;({ default: Tickets } = await import('../app/tickets'))
  ;({ default: More } = await import('../app/(tabs)/more'))
  open(tabsRoute())
  sync()
})

test.each([
  [700, 600],
  [768, 1024],
  [899, 700],
  [900, 700],
  [1024, 768],
])('at %i × %i the rail, the list and the work area are side by side', async (width, height) => {
  open(tabsRoute(), chat)
  await show(width, height)
  expect(selected()).toEqual(['tab.home'])
  expect(content()).toContain('home list')
  expect(work().querySelector('[aria-label="chat draft"]')).not.toBeNull()
})

test.each([
  ['a phone', 390, false, 'dark'],
  ['a phone with the update notice on top', 390, true, 'light'],
  ['an open fold', 768, false, 'light'],
])('the clock can be read on every screen of %s', async (_, width, visible, icons) => {
  prompt.visible = visible
  open(tabsRoute(), { name: 'tickets' })
  await show(width, 840)
  // The test palette has a dark head over a light screen.
  expect(work().dataset.statusBar).toBe(icons)
})

test('Tickets fills the list column, and a ticket opens in the work area with its list still shown', async () => {
  await show(768, 1024)
  await press('tab.tickets')
  expect(selected()).toEqual(['tab.tickets'])
  expect(content()).toContain(tickets[0].title)
  expect(work().textContent).not.toContain(tickets[0].title)
  expect(work().textContent).toContain('split.empty')
  const row = [...document.querySelectorAll('[data-row] button')].find((b) => b.textContent.includes(tickets[0].title))
  await act(async () => row.click())
  await show()
  expect(opened()).toEqual(['(tabs)', 'tickets', 'ticket/[id]'])
  expect(work().textContent).toContain('ticket form')
  expect(selected()).toEqual(['tab.tickets'])
  await press('ticket.new')
  // A second choice replaces the open ticket and leaves the list in place.
  expect(opened()).toEqual(['(tabs)', 'tickets', 'ticket/[id]'])
  expect(stack.routes[2].params).toEqual({ id: 'new' })
})

test('changing lists and opening Settings keeps the open chat and its unsent text', async () => {
  open(tabsRoute(), chat)
  await show(1024, 768)
  const draft = document.querySelector('[aria-label="chat draft"]')
  draft.value = 'unsent'
  for (const list of ['tab.tickets', 'tab.activity', 'tab.tickets', 'tab.home']) {
    await press(list)
    expect(selected()).toEqual([list])
    expect(document.querySelector('[aria-label="chat draft"]')).toBe(draft)
  }
  expect(opened()).toEqual(['(tabs)', 'session/[host]/[id]'])
  await press('common.settings')
  await press('common.settings')
  expect(opened()).toEqual(['(tabs)', 'session/[host]/[id]', 'settings'])
  expect(document.querySelector('[aria-label="chat draft"]')).toBe(draft)
  expect(draft.value).toBe('unsent')
})

test('folding and unfolding keeps the open screen, its unsent text and the chosen list', async () => {
  open(tabsRoute(), { name: 'tickets' }, chat)
  await show(1024, 768)
  const draft = document.querySelector('[aria-label="chat draft"]')
  draft.value = 'unsent'
  await show(412, 915)
  expect(document.querySelector('[role=tablist]')).toBeNull()
  // The phone can go back from the chat to the ticket list.
  expect(work().textContent).toContain(tickets[0].title)
  for (const size of [
    [768, 1024],
    [1024, 768],
  ]) {
    await show(...size)
    expect(document.querySelector('[aria-label="chat draft"]')).toBe(draft)
    expect(draft.value).toBe('unsent')
    expect(selected()).toEqual(['tab.tickets'])
  }
})

test('a link straight to Tickets works before any tab exists', async () => {
  open({ name: 'tickets' })
  await show(1024, 768)
  expect(selected()).toEqual(['tab.tickets'])
  expect(content()).toContain(tickets[0].title)
  open({ name: 'ticket/[id]', params: { id: 't' } })
  await show()
  expect(work().textContent).toContain('ticket form')
  await press('tab.tickets')
  expect(opened()).toEqual(['tickets', 'ticket/[id]'])
  expect(work().textContent).toContain('ticket form')
})

const listed = () =>
  [...document.querySelectorAll('button')]
    .map((b) => b.getAttribute('aria-label'))
    .filter((label) => label?.includes(', '))
    .map((label) => label.split(',')[0])
const EVERYDAY = ['tab.computers', 'browser.title', 'studio.title', 'flow.title', 'cal.title', 'knowledge.title']
const ADVANCED = ['floor.title', 'tab.spaces', 'remote.projects', 'ssh.title']

test('More on a phone keeps Tickets and Settings and ends with a collapsed Advanced group', async () => {
  await render(<More />)
  const phone = [...EVERYDAY.slice(0, 3), 'tab.tickets', ...EVERYDAY.slice(3), 'common.settings']
  expect(listed()).toEqual(phone)
  expect(button('more.advanced').getAttribute('aria-expanded')).toBe('false')
  await click('more.advanced')
  expect(button('more.advanced').getAttribute('aria-expanded')).toBe('true')
  expect(listed()).toEqual([...phone, ...ADVANCED])
  await click('tab.spaces, more.spaces')
  expect(router.push).toHaveBeenLastCalledWith('/spaces')
  await click('tab.tickets, more.tickets')
  expect(router.push).toHaveBeenLastCalledWith('/tickets')
})

test('More on a wide screen leaves out what the rail already shows', async () => {
  open(tabsRoute(3))
  await show(1024, 768)
  await click('more.advanced')
  expect(listed()).toEqual([...EVERYDAY, ...ADVANCED])
  expect(findButton('tab.tickets, more.tickets')).toBeUndefined()
  await press('tab.spaces, more.spaces')
  expect(work().textContent).toContain('spaces screen')
  expect(selected()).toEqual(['tab.more'])
})

test('the phone keeps its four bottom tabs', async () => {
  const { default: TabsLayout } = await import('../app/(tabs)/_layout')
  await render(<TabsLayout />)
  expect(document.querySelector('[data-bar]').dataset.bar).toBe('shown')
  const shown = [...document.querySelectorAll('[data-tab]')].map((x) => [x.dataset.tab, x.textContent])
  expect(shown).toEqual([
    ['index', 'tab.home'],
    ['dms', 'tab.dms'],
    ['activity', 'tab.activity'],
    ['more', 'tab.more'],
  ])
})
