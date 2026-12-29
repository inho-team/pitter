import { expect, test } from 'vitest'
import { fileName, fileReference, splitReferences } from '../src/agent-files.js'

const dir = '/tmp/agent-session-attachments/s/'

test('references quote names with spaces, leading quotes or mentions', () => {
  expect(fileReference('가.txt')).toBe('@가.txt')
  expect(fileReference("'가")).toBe('@"\'가"')
  expect(fileReference('a@b')).toBe('@"a@b"')
  expect(fileReference('say "hi"')).toBe(`@'say "hi"'`)
  expect(fileName('a/b/')).toBe('a/b/')
})

test('only consecutive trailing attachments become file names', () => {
  const body = `@${dir}a\n확인해 주세요.`
  const refs = [`@'${dir}문서 "초안".md'`, String.raw`@"C:\agent-session-attachments\s\a b.png"`]
  expect(splitReferences([body, '', ...refs].join('\n'))).toEqual({
    text: body,
    files: ['문서 "초안".md', 'a b.png'],
  })
})

test.each([
  '@/src/a',
  '@ /tmp/agent-session-attachments/a',
  '@"/tmp/agent-session-attachments/a',
  '@/agent-session-attachments/a',
  '@/tmp/agent-session-attachments/',
  `@${dir}a\n`,
])('leaves a non-attachment suffix unchanged: %s', (text) => expect(splitReferences(text)).toEqual({ text, files: [] }))

test('preserves order in a long list with no message body', () => {
  const files = Array.from({ length: 10000 }, (_, i) => `${i}.txt`)
  expect(splitReferences(files.map((name) => `@${dir}${name}`).join('\n'))).toEqual({ text: '', files })
})
