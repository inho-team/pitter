import { expect, test } from 'vitest'
import { Screen } from '../src/screen.js'

const alt = '\x1b[?1049h\x1b[H'
const normal = '\x1b[?1049l'
const clear = '\x1b[2J\x1b[H'

test('pages lost by serialization survive clear, scrolling, reflow and returning to normal', async () => {
  const s = new Screen(12, 3)
  const fixture =
    'shell\r\n' + alt + '\x1b[31mone\x1b[m\r\ntwo\r\nthree' + clear + 'three\r\n界面\r\nfive\x1b[S\x1b[3;1Hsix'
  for (const byte of Buffer.from(fixture)) s.write(Buffer.from([byte]))
  expect((await s.snapshot()).serialized).not.toContain('one')
  s.resize(18, 4)
  s.write(Buffer.from(clear + 'six\r\nseven' + normal + 'after'))
  expect((await s.history(100)).lines).toEqual([
    'shell',
    'one',
    'two',
    'three',
    '界面',
    'five',
    'six',
    'seven',
    'after',
  ])
  expect(await s.history(2)).toEqual({ limited: true, lines: ['seven', 'after'] })
  s.dispose()
})

test('repeated pages and wrapped wide text are read once without consuming the screen', async () => {
  const s = new Screen(6, 4)
  const page = '界面12ab\r\nend'
  s.write(Buffer.from('a\r\nb\r\nc\r\nd\r\n' + alt + page + clear + page))
  const before = await s.snapshot()
  expect((await s.history(50)).lines).toEqual(['a', 'b', 'c', 'd', '界面12ab', 'end'])
  expect(await s.snapshot()).toEqual(before)
  s.dispose()
})

test('scrolling down to earlier lines merges the reverse overlap', async () => {
  const s = new Screen(12, 3)
  s.write(Buffer.from(alt + 'two\r\nthree\r\nfour\x1b[T\x1b[Hone' + normal))
  expect((await s.history(50)).lines).toEqual(['one', 'two', 'three', 'four'])
  s.dispose()
})

test('line feed capture follows the alternate buffer across multiple switches', async () => {
  const s = new Screen(20, 3)
  for (const name of ['first', 'second']) {
    s.write(Buffer.from(alt + [1, 2, 3, 4].map((n) => name + n).join('\r\n') + normal))
  }
  expect((await s.history(20)).lines.filter(Boolean)).toEqual([
    'first1',
    'first2',
    'first3',
    'first4',
    'second1',
    'second2',
    'second3',
    'second4',
  ])
  s.dispose()
})
