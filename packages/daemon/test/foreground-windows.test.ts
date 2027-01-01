import { expect, test } from 'vitest'
import { parseConsoleRecord } from '../src/foreground-windows.js'

const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString('base64')

test('keeps console names and argument boundaries without trusting a supplied directory', () => {
  const process = { pid: 101, name: 'pwsh.exe', argv: ['pwsh.exe', '-Command', 'echo "한 줄"'] }
  expect(parseConsoleRecord(encode({ ...process, cwd: 'wrong' }))).toEqual({ ...process, cwd: null })
})

test('unavailable or malformed Windows observations do not identify a shell', () => {
  for (const line of [
    'null',
    '',
    'invalid',
    encode(null),
    encode({ pid: 0, name: 'cmd', argv: ['cmd'] }),
    encode({ pid: 1, name: 'cmd', argv: [] }),
    encode({ pid: 1, name: 'cmd', argv: [42] }),
  ]) {
    expect(parseConsoleRecord(line)).toBeNull()
  }
})
