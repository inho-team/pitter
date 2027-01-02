import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { contrastOf, mixColor, DEFAULT_SETTINGS, SKINS } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { firstSettings, rememberLook } from '../src/settings/look.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { SkinPicker } from '../src/settings/SkinPicker.js'
import { skinsCss, skinTokens } from '../src/theme/skin-tokens.js'
import { fakeClient } from './fake-client.js'

const web = join(import.meta.dirname, '..')
const tokens = readFileSync(join(web, 'src/theme/tokens.css'), 'utf8')
const THEMES = ['dark', 'light'] as const
beforeEach(() => localStorage.clear())
afterEach(cleanup)

test('skins.css는 팔레트에서 만든 그대로다', () => {
  expect(readFileSync(join(web, 'src/theme/skins.css'), 'utf8').replaceAll('\r\n', '\n')).toBe(skinsCss())
})

test('스킨 6개의 두 테마에서 글자는 4.5:1, 상태 점은 3:1을 넘는다', () => {
  const channels = readFileSync(join(web, 'src/chrome/channels.css'), 'utf8')
  const sidebar = channels.split(".ch-mode [data-region='left'] {")[1]!.split('}')[0]!
  const preferences = readFileSync(join(web, 'src/settings/styles/preferences.css'), 'utf8')
  // The control border on the colored sidebars is a share of their text color.
  const barLines = [sidebar, preferences.split('.ch-mode .settings-sidebar {')[1]!.split('}')[0]!].map(
    (css) => Number(/--ui-line: color-mix\(in srgb, var\(--ch-ink\) (\d+)%, transparent\)/.exec(css)?.[1]) / 100,
  )
  const alias = (name: string, fallback: string) => sidebar.split(name + ': var(')[1]?.split(')')[0] ?? fallback
  const short: string[] = []
  const check = (where: string, colors: Record<string, string>, inks: string[], grounds: string[], least: number) => {
    for (const ink of inks)
      for (const ground of grounds) {
        const got = contrastOf(colors[ink]!, colors[ground]!)
        if (!(got >= least)) short.push(`${where} ${ink} on ${ground}: ${got.toFixed(2)}`)
      }
  }
  for (const skin of SKINS)
    for (const theme of THEMES) {
      const colors: Record<string, string> = skinTokens(skin, theme)
      const at = (inks: string[], grounds: string[], least = 4.5) =>
        check(`${skin} ${theme}`, colors, inks, grounds, least)
      const grounds = ['--deep', '--bg', '--panel', '--surface', '--menu']
      at(['--skin-accent-on'], ['--skin-accent-fill'])
      at(['--btn-disabled-fg'], ['--btn-disabled-bg'])
      at(['--brand-ink', '--brand-muted'], ['--brand-bar'])
      at(
        ['--ui-line'],
        [
          '--bg',
          '--panel',
          '--menu',
          '--surface',
          '--hover',
          '--active',
          '--redbg',
          '--redrow',
          '--amberbg',
          '--amberrow',
        ],
        3,
      )
      at(['--brand-on'], ['--brand-bar', '--brand-selected'])
      for (const share of barLines) {
        colors['--bar-line'] = mixColor(colors['--brand-side']!, colors['--brand-ink']!, share)
        at(['--bar-line'], ['--brand-side'], 3)
      }
      at([alias('--bot-tag-ink', '--brand-muted')], [alias('--bot-tag-bg', '--taggray')])
      at([alias('--bot-warning', '--redtext')], ['--brand-side'])
      const all = [
        ...grounds,
        '--active',
        '--hover',
        '--deep-raised',
        '--deep-active',
        '--taggray',
        '--pick',
        '--redrow',
        '--amberrow',
        '--tagblue',
        '--tagpurple',
        '--taggreen',
        '--tagamber',
        '--amberbg',
        '--redbg',
      ]
      at(
        [
          '--text',
          '--text2',
          '--text3',
          '--text4',
          '--muted',
          '--muted2',
          '--muted3',
          '--skin-accent',
          '--redtext',
          '--green',
          '--blue',
          '--purple',
          '--hash',
          '--ref',
          '--engc',
        ],
        all,
      )
      at(['--need', '--idle-dot', '--hash', '--blue', '--purple', '--muted2'], all, 3)
      const warnings = all.map((key) => {
        const name = key + '-warning'
        colors[name] = mixColor(colors[key]!, colors['--pane-warning']!, 0.1)
        return name
      })
      at(['--pane-warning-text'], warnings)
      at(['--pane-warning-dot'], warnings, 3)
      const side = [
        '--brand-side',
        alias('--hover', '--hover'),
        alias('--active', '--active'),
        alias('--taggray', '--taggray'),
      ]
      colors['--field'] = mixColor(colors['--brand-bar']!, colors['--brand-on']!, 0.12)
      at(['--brand-placeholder', '--brand-on'], ['--field'])
      at(['--brand-ink', '--brand-muted'], side)
      at(
        [
          alias('--need', '--need'),
          alias('--work-dot', '--hash'),
          alias('--done-dot', '--green'),
          alias('--idle-dot', '--idle-dot'),
        ],
        side,
        3,
      )
    }
  expect(short).toEqual([])
})

test('레일의 확인 필요 배지 글자 대비가 4.5:1 이상이다', () => {
  const badge = tokens.split('.rail-badge {')[1]!.split('}')[0]!
  const variable = (property: string) => badge.split(property + ': var(')[1]!.split(')')[0]!
  for (const skin of SKINS)
    for (const theme of THEMES) {
      const colors: Record<string, string> = skinTokens(skin, theme)
      expect(contrastOf(colors[variable('color')]!, colors[variable('background')]!)).toBeGreaterThanOrEqual(4.5)
    }
})

test('마지막으로 본 스킨과 테마로 켜고 깨진 값이면 기본값으로 켠다', () => {
  expect(firstSettings()).toEqual(DEFAULT_SETTINGS)
  rememberLook({ ...DEFAULT_SETTINGS, skin: 'blue', theme: 'light', terminalSize: 20 })
  expect(firstSettings()).toEqual({ ...DEFAULT_SETTINGS, skin: 'blue', theme: 'light' })
  localStorage.setItem('pitter.look', '{')
  expect(firstSettings()).toEqual(DEFAULT_SETTINGS)
})

test('index.html의 첫 스크립트가 화면을 그리기 전에 남긴 색을 건다', () => {
  const html = readFileSync(join(web, 'index.html'), 'utf8')
  const script = new DOMParser().parseFromString(html, 'text/html').querySelector('script:not([src])')!
  const run = new Function('document', 'matchMedia', script.textContent!)
  const page = () => {
    const doc = document.implementation.createHTMLDocument()
    doc.head.innerHTML = '<meta name="theme-color" content="#111827">'
    return doc
  }
  rememberLook({ ...DEFAULT_SETTINGS, skin: 'purple', theme: 'system' })
  const doc = page()
  run(doc, () => ({ matches: true }))
  expect(doc.documentElement.dataset.skin).toBe('purple')
  expect(doc.documentElement.classList.contains('light')).toBe(true)
  expect(doc.querySelector('meta')!.content).toBe(skinTokens('purple', 'light')['--bg'])
  localStorage.clear()
  const first = page()
  run(first, () => ({ matches: true }))
  expect(first.documentElement.classList.contains('light')).toBe(true)
  expect(first.querySelector('meta')!.content).toBe(skinTokens('pitter', 'light')['--bg'])
  const dark = page()
  run(dark, () => ({ matches: false }))
  expect(dark.documentElement.classList.contains('light')).toBe(false)
  expect(dark.querySelector('meta')!.content).toBe(skinTokens('pitter', 'dark')['--bg'])
  for (const theme of ['light', 'dark'] as const) {
    rememberLook({ ...DEFAULT_SETTINGS, theme })
    const saved = page()
    run(saved, () => ({ matches: theme === 'dark' }))
    expect(saved.documentElement.classList.contains('light')).toBe(theme === 'light')
    expect(saved.querySelector('meta')!.content).toBe(skinTokens('pitter', theme)['--bg'])
  }
})

test('설정에서 스킨 6개를 보고 고르면 화면과 저장된 값이 바뀐다', async () => {
  const fake = fakeClient({})
  render(
    <I18nProvider lang="ko">
      <SettingsProvider client={fake.client} hosts={[]} notify={() => undefined}>
        <SkinPicker />
      </SettingsProvider>
    </I18nProvider>,
  )
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const names = screen.getAllByRole('button').map((b) => b.textContent)
  expect(names).toEqual(['주황', '남색', '보라색', '흰색', '검정색', '파랑색'])
  expect(screen.getByRole('button', { name: '주황' }).getAttribute('aria-pressed')).toBe('true')
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: '파랑색' })))
  expect(document.documentElement.dataset.skin).toBe('blue')
  expect((await fake.client.settings.get()).skin).toBe('blue')
  expect(firstSettings().skin).toBe('blue')
})

test('스킨은 탐색 색과 강조색만 바꾸고 테마는 본문 색과 강조색만 바꾼다', () => {
  const pick = (id: (typeof SKINS)[number], theme: (typeof THEMES)[number], keep: RegExp) =>
    Object.fromEntries(Object.entries(skinTokens(id, theme)).filter(([k]) => keep.test(k)))
  for (const id of SKINS) {
    // The default skin is the only one whose navigation follows the theme.
    const same = JSON.stringify(pick(id, 'light', /^--brand-/)) === JSON.stringify(pick(id, 'dark', /^--brand-/))
    expect([id, same]).toEqual([id, id !== 'pitter'])
    for (const theme of THEMES) {
      const content = /^--(?!brand-|skin-accent)/
      expect(pick(id, theme, content)).toEqual(pick('pitter', theme, content))
      const own = id === 'purple' || id === 'blue'
      const same =
        JSON.stringify(pick(id, theme, /^--skin-accent/)) === JSON.stringify(pick('pitter', theme, /^--skin-accent/))
      expect([id, theme, same]).toEqual([id, theme, !own])
    }
  }
})
