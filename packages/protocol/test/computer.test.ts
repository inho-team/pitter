import { expect, test } from 'vitest'
import { CliComputerAct, CliComputerView, ComputerAction, usesPoint } from '../src/index.js'

const ok = (a: unknown) => ComputerAction.safeParse(a).success

test('the place to click is one element number or coordinate', () => {
  expect(ok({ kind: 'click', element: 3 })).toBe(true)
  expect(ok({ kind: 'click', at: { x: 1, y: 2 }, button: 'right', with: 'Shift' })).toBe(true)
  expect(ok({ kind: 'click' })).toBe(false)
  expect(ok({ kind: 'click', element: 3, at: { x: 1, y: 2 } })).toBe(false)
  expect(ok({ kind: 'scroll', to: 'down' })).toBe(false)
})

test('a drag must use the same method for the start and the end', () => {
  const p = { x: 1, y: 2 }
  expect(ok({ kind: 'drag', from: 1, to: 2 })).toBe(true)
  expect(ok({ kind: 'drag', fromAt: p, toAt: p })).toBe(true)
  expect(ok({ kind: 'drag', from: 1, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1, to: 2, toAt: p })).toBe(false)
  expect(ok({ kind: 'drag', from: 1 })).toBe(false)
})

test('rejects empty text and unknown values', () => {
  expect(ok({ kind: 'type', text: '' })).toBe(false)
  expect(ok({ kind: 'key', key: 'A', allowSystemShortcut: true })).toBe(false)
})

test('a frame goes only with coordinates', () => {
  const p = { x: 1, y: 2 }
  const act = (action: unknown) => CliComputerAct.safeParse({ me: 's1', app: 'Numbers', action, frame: 'f1' }).success
  for (const action of [
    { kind: 'click', at: p },
    { kind: 'scroll', at: p, to: 'down' },
    { kind: 'drag', fromAt: p, toAt: p },
  ]) {
    expect(usesPoint(ComputerAction.parse(action))).toBe(true)
    expect(act(action)).toBe(true)
  }
  for (const action of [
    { kind: 'click', element: 3 },
    { kind: 'drag', from: 1, to: 2 },
    { kind: 'key', key: 'Tab' },
  ]) {
    expect(usesPoint(ComputerAction.parse(action))).toBe(false)
    expect(act(action)).toBe(false)
  }
})

test('a view from a server without layouts is still accepted', () => {
  const view = {
    hostId: 'h',
    host: 'mac',
    app: { id: 'a', name: 'A' },
    window: { id: 1, title: 'T', width: 1, height: 1 },
    tree: '',
    total: 0,
    shown: 0,
    cut: false,
    partial: false,
    shot: null,
  }
  expect(CliComputerView.safeParse(view).success).toBe(true)
  const layout = { id: 'f', at: 1, digest: 'a'.repeat(64), ttlMs: 60_000 }
  expect(CliComputerView.parse({ ...view, layout }).layout).toEqual(layout)
  expect(CliComputerView.safeParse({ ...view, layout: { ...layout, digest: 'text' } }).success).toBe(false)
})
