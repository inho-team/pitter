import { expect, test } from 'vitest'
import { splitAnswer } from '../src/answer-parts.js'

const syntax = {
  parse: (line: string) => (line === '!img' ? { file: 'a.png', title: '사진' } : null),
  pending: (line: string) => line.startsWith('!'),
  limit: 1,
}
const image = { kind: 'visual', file: 'a.png', title: '사진' }

test('keeps raw line endings and separates only an incomplete final directive', () => {
  expect(splitAnswer('설명\r\n!i\r\n!img\r\n!img\n끝\n!i\r', syntax)).toEqual([
    { kind: 'text', text: '설명\r\n!i\r\n' },
    image,
    { ...image, over: true },
    { kind: 'text', text: '끝\n' },
    { kind: 'text', text: '!i\r', pending: true },
  ])
  expect(splitAnswer('!img', syntax)).toEqual([image])
  expect(splitAnswer('!i\n', syntax)).toBeUndefined()
})

test('a fence closes only with the same marker, sufficient width and no info string', () => {
  const code = '   ~~~~md\r\n````\n!img\n~~~\n!img\n~~~~ info\n!img\n  ~~~~~ \t\r\n'
  expect(splitAnswer(code + '!img', syntax)).toEqual([{ kind: 'text', text: code }, image])
  expect(splitAnswer('```ts\n!img\n!i', syntax)).toBeUndefined()
})

test.each(['    ~~~', '```lang`', '~~', '`'.repeat(10000) + 'md`'])(
  'a malformed opener leaves the following image visible',
  (line) => {
    const text = line + '\n'
    expect(splitAnswer(text + '!img', syntax)).toEqual([{ kind: 'text', text }, image])
  },
)
