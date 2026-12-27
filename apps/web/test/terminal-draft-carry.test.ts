import { act, renderHook } from '@testing-library/react'
import { expect, test } from 'vitest'
import { useComposerDraft } from '../src/agent/composer-draft.js'
import { readComposerLine, useDraftCarry, useLineReader } from '../src/terminal/composer-draft-read.js'

function grid(before: string, tail = '', type = 'normal', isWrapped = false) {
  const cursorX = 22
  return {
    type,
    baseY: 10,
    cursorY: 3,
    cursorX,
    getLine: (row: number) =>
      row !== 13
        ? undefined
        : {
            isWrapped,
            getCell: () => undefined,
            translateToString: (_trim?: boolean, from?: number, to?: number) =>
              from === cursorX ? tail : to === cursorX ? before : '',
          },
  }
}
test('uses the live cursor row and strips only the outer prompt and border', () => {
  expect(readComposerLine(grid('│ ❯ 이거 고쳐 줘', '   │'))).toBe('이거 고쳐 줘')
  expect(readComposerLine(grid('› a > b'))).toBe('a > b')
  expect(readComposerLine(grid('> fix'))).toBe('fix')
})
test('refuses ambiguous, masked and non-input rows', () => {
  for (const g of [
    undefined,
    grid('> text', '', 'alternate'),
    grid('> text', 'suffix'),
    grid('> text', '', 'normal', true),
    grid('Password: secret'),
    grid('❯ 비밀번호: 123'),
    grid('❯ •••'),
    grid('╭────╮'),
    grid('plain output'),
    grid('›    '),
  ])
    expect(readComposerLine(g)).toBeUndefined()
})
test('one undo restores the previous prompt and edits invalidate the transfer', () => {
  const { result } = renderHook(() => {
    const draft = useComposerDraft()
    return { ...draft, ...useDraftCarry(draft) }
  })
  act(() => result.current.setText('original'))
  act(() => result.current.carry('new'))
  act(() => result.current.carry('new'))
  expect(result.current.text).toBe('original\nnew')
  act(() => expect(result.current.undoCarry()).toBe(true))
  expect(result.current.text).toBe('original')
  act(() => result.current.carry('new'))
  act(() => result.current.setText('edited'))
  expect(result.current.undoCarry()).toBe(false)
  expect(result.current.text).toBe('edited')
})

test('only a local unfinished edit arms a one-shot read, with no change to the bytes sent', () => {
  const term = { current: { buffer: { active: grid('› 이거 고쳐 줘') } } }
  const { result, rerender } = renderHook(() => useLineReader(term))
  const sent: string[] = []
  const input = result.current.track((d) => sent.push(d))
  expect(result.current.read()).toBeUndefined()
  input('이거 고쳐 줘')
  rerender()
  expect(result.current.read()).toBe('이거 고쳐 줘')
  expect(result.current.read()).toBeUndefined()
  for (const key of ['\r', '\n', '\x03', '\x15', '\x1b[0n']) {
    input('draft')
    input(key)
    expect(result.current.read()).toBeUndefined()
  }
  expect(sent).toEqual([
    '이거 고쳐 줘',
    'draft',
    '\r',
    'draft',
    '\n',
    'draft',
    '\x03',
    'draft',
    '\x15',
    'draft',
    '\x1b[0n',
  ])
})
