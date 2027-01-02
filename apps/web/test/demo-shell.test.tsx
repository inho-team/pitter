import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DemoShell } from '../src/demo/DemoShell.js'

vi.mock('../src/demo/scenarios.js', () => ({
  scenarios: ['tour', 'questions', 'review'].map((key, i) => ({
    key,
    group: { en: 'Chats', ko: '대화' },
    title: { en: key, ko: key },
    description: { en: i ? 'Read the changes' : 'Send a message', ko: key },
    viewport: i ? 'mobile' : 'desktop',
    query: { chat: key, mock: '0', demo: '1', device: '1' },
  })),
}))

const frame = () => screen.getByTestId('demo-frame') as HTMLIFrameElement
const params = () => Object.fromEntries(new URL(frame().src).searchParams)
const click = (id: string) => fireEvent.click(screen.getByTestId('demo-' + id))
const original = location.href
const root = document.documentElement
const lang = root.lang
const light = root.classList.contains('light')
const skin = root.dataset.skin
afterEach(() => {
  history.replaceState(null, '', original)
  root.lang = lang
  root.classList.toggle('light', light)
  if (skin) root.dataset.skin = skin
  else Reflect.deleteProperty(root.dataset, 'skin')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test('only sends catalog and display settings to the embedded mock', () => {
  history.replaceState(null, '', '?demo=1&lang=en&scenario=review&viewport=desktop&skin=blue&theme=light&extra=x')
  render(<DemoShell />)
  expect(params()).toEqual({
    mock: '1',
    demoFrame: '1',
    scenario: 'review',
    chat: 'review',
    skin: 'blue',
    theme: 'light',
    lang: 'en',
  })
  expect(frame().width).toBe('1440')
  expect(frame().height).toBe('900')
  click('mobile')
  expect(frame().width).toBe('390')
  expect(frame().height).toBe('844')
  expect(params().device).toBe('1')
  click('theme')
  expect(params().theme).toBe('dark')
  fireEvent.change(screen.getByTestId('demo-skin'), { target: { value: 'navy' } })
  expect(params().skin).toBe('navy')
  fireEvent.change(screen.getByTestId('demo-lang'), { target: { value: 'ko' } })
  expect(document.documentElement.lang).toBe('ko')
  expect(params().lang).toBe('ko')
})

test('wraps, restores history and keeps the frame mounted when collapsing', () => {
  history.replaceState(null, '', '?demo=1&lang=en&scenario=unknown&skin=nope')
  render(<DemoShell />)
  expect(params()).toMatchObject({ scenario: 'tour', skin: 'navy' })
  click('prev')
  expect(params()).toMatchObject({ scenario: 'review', device: '1' })
  const before = frame()
  click('collapse')
  expect(frame()).toBe(before)
  click('collapse')
  click('next')
  expect(params().scenario).toBe('tour')
  act(() => {
    history.replaceState(null, '', '?demo=1&scenario=review&viewport=desktop')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(params().scenario).toBe('review')
  expect(frame().width).toBe('1440')
})

test('searches descriptions, selects a scenario and copies a clean share link', async () => {
  history.replaceState(null, '', '?demo=1&lang=en&extra=private#fragment')
  const proto = HTMLDialogElement.prototype
  proto.showModal = function () {
    this.open = true
  }
  proto.close = function () {
    this.open = false
  }
  const writeText = vi.fn().mockResolvedValue(undefined)
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  try {
    render(<DemoShell />)
    click('picker')
    expect(document.activeElement).toBe(screen.getByTestId('demo-search'))
    fireEvent.change(screen.getByTestId('demo-search'), { target: { value: 'changes' } })
    expect(screen.queryByText('Send a message', { selector: 'button small' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /review/i }))
    click('copy')
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(location.href))
    expect(location.href).not.toMatch(/private|fragment|mock=/)
    expect(location.search).toContain('scenario=review')
  } finally {
    Reflect.deleteProperty(proto, 'showModal')
    Reflect.deleteProperty(proto, 'close')
    if (old) Object.defineProperty(navigator, 'clipboard', old)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test.each([true, false])('guest tour follows the frame decision (%s) and resets on reload', (approved) => {
  history.replaceState(null, '', '?demo=1&lang=en')
  render(<DemoShell />)
  expect(screen.getByText(/No sign-in/)).toBeTruthy()
  const steps = screen.getByRole('status', { name: 'Tour progress' })
  expect(steps.textContent).toContain('0 / 2')
  fireEvent.load(frame())
  expect(steps.textContent).toContain('1 / 2')
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  act(() => {
    frame().contentWindow!.dispatchEvent(new CustomEvent('demo-decision', { detail: approved }))
  })
  expect(steps.textContent).toContain('2 / 2')
  expect(steps.textContent).toMatch(approved ? /saved as a draft/ : /skipped saving/)
  fireEvent.load(frame())
  expect(steps.textContent).toContain('1 / 2')
  expect(screen.queryByRole('button', { name: /answer questions/ })).toBeNull()
})

test.each(['desktop', 'mobile'] as const)('the next tour step stays on the %s screen', (viewport) => {
  history.replaceState(null, '', '?demo=1&lang=en&viewport=' + viewport)
  render(<DemoShell />)
  const size = frame().width
  fireEvent.load(frame())
  act(() => {
    frame().contentWindow!.dispatchEvent(new CustomEvent('demo-decision', { detail: true }))
  })
  fireEvent.click(screen.getByRole('button', { name: /answer questions/ }))
  expect(params().scenario).toBe('questions')
  expect(frame().width).toBe(size)
  expect(location.search).toContain('viewport=' + viewport)
})

test('keeps the demo and embedded frame inside the Pages project path', () => {
  vi.stubEnv('BASE_URL', '/pitter/')
  vi.stubEnv('VITE_PITTER_DEMO', '1')
  history.replaceState(null, '', '/pitter/index.html?demo=1&lang=en')
  render(<DemoShell />)
  expect(location.pathname).toBe('/pitter/')
  expect(new URL(frame().src).pathname).toBe('/pitter/frame.html')
  click('next')
  expect(location.pathname).toBe('/pitter/')
  expect(new URL(frame().src).pathname).toBe('/pitter/frame.html')
})
