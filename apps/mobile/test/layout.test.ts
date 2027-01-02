import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SIZES, TALK_GRID, ROUND_CONTROL } from '../src/ui/tokens'
import { expect, test } from 'vitest'
import { columnsOf, isOpen, listWidth, placeOf } from '../src/state/layout'

test.each([
  [320, 640, 'one'],
  [640, 360, 'one'],
  [844, 390, 'one'],
  [699, 600, 'one'],
  [900, 599, 'one'],
  [699, 1024, 'one'],
  [700, 600, 'split'],
  [768, 1024, 'split'],
  [794, 715, 'split'],
  [899, 700, 'split'],
  [900, 700, 'split'],
  [1024, 768, 'split'],
  [1366, 1024, 'split'],
] as const)('chooses columns at %i × %i', (width, height, expected) => {
  expect(columnsOf(width, height)).toBe(expected)
})

test('the list narrows below 900', () => {
  expect([700, 768, 899, 900, 1024].map(listWidth)).toEqual([280, 280, 280, 320, 320])
})

const tabs = (index: number) => ({
  name: '(tabs)',
  state: { key: 'tabs-1', index, routes: ['index', 'dms', 'activity', 'more'].map((name) => ({ name })) },
})
const root = (...routes: object[]) => ({
  index: 0,
  routes: [{ name: '__root', state: { index: routes.length - 1, routes: routes as { name: string }[] } }],
})

test('finds the chosen tab and the first screen opened', () => {
  expect(placeOf(undefined)).toEqual({ tab: 'index' })
  expect(placeOf(root(tabs(1)))).toEqual({ tab: 'dms', tabsKey: 'tabs-1', open: undefined })
  const wt = { name: 'worktree/[host]/[id]', params: { host: 'h', id: 'w' } }
  const place = placeOf(root(tabs(0), wt, { name: 'session/[host]/[id]', params: { host: 'h', id: 's' } }))
  // Even after going from a worktree into a chat, the worktree is the selected row in the list.
  expect(isOpen(place.open, 'worktree/[host]/[id]', { host: 'h', id: 'w' })).toBe(true)
  expect(isOpen(place.open, 'worktree/[host]/[id]', { host: 'h2', id: 'w' })).toBe(false)
  expect(isOpen(place.open, 'session/[host]/[id]', { host: 'h', id: 's' })).toBe(false)
  expect(isOpen(undefined, 'settings')).toBe(false)
})

test('conversation dimensions follow DESIGN.md and share the same text column', () => {
  const doc = readFileSync(fileURLToPath(import.meta.resolve('../../../DESIGN.md')), 'utf8')
  expect(SIZES).toMatchObject({ 'size.column': 720, 'size.sheet': 480, 'radius.floating': 24, 'radius.sheet': 16 })
  expect(ROUND_CONTROL.shape).toMatchObject({ width: 38, height: 38, borderRadius: 19 })
  for (const [name, size] of Object.entries(SIZES)) expect(doc).toContain('**' + name + '**: `' + size + 'px`')
  expect(TALK_GRID).toEqual({ glyph: 16, indent: 24, chevron: 14, turnLine: 32, turnTarget: 44 })
})
