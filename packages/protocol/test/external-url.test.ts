import { expect, test } from 'vitest'
import { externalUrl } from '../src/external-url.js'

test('keeps ordinary web addresses', () => {
  expect(externalUrl('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c')
  expect(externalUrl('http://example.com')).toBe('http://example.com/')
  // A host written in another script keeps the form the browser opens.
  expect(externalUrl('https://한글.example/길')).toBe('https://xn--bj0bj06e.example/%EA%B8%B8')
  expect(externalUrl('https://example.com/my file')).toBe('https://example.com/my%20file')
})

test('accepts a scheme written in any case', () => {
  expect(externalUrl('HTTPS://example.com/a')).toBe('https://example.com/a')
  expect(externalUrl('HtTp://example.com/a')).toBe('http://example.com/a')
})

test('rejects anything that is not a web address', () => {
  for (const value of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/plain,a',
    'file:///etc/passwd',
    'FILE:///etc/passwd',
    'ftp://example.com/a',
    'mailto:me@example.com',
    'about:blank',
    'example.com/a',
    '//example.com/a',
    '',
  ])
    expect(externalUrl(value), value).toBeUndefined()
})

test('rejects space and control characters around the address', () => {
  for (const value of [
    ' https://example.com',
    'https://example.com ',
    '\thttps://example.com',
    '\njavascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    'https://example.com/\u0000',
    'https://example.com/\u007f',
    'https://example.com/\u001f',
  ])
    expect(externalUrl(value), JSON.stringify(value)).toBeUndefined()
})

test('rejects an address that carries a name or a password', () => {
  expect(externalUrl('https://me@example.com/a')).toBeUndefined()
  expect(externalUrl('https://me:secret@example.com/a')).toBeUndefined()
  expect(externalUrl('https://:secret@example.com/a')).toBeUndefined()
  // The part before @ has to be read as a name, not as a path.
  expect(externalUrl('https://example.com/me@example.com')).toBe('https://example.com/me@example.com')
})

test('rejects a value that is not text', () => {
  for (const value of [undefined, null, 0, {}, ['https://example.com']]) expect(externalUrl(value)).toBeUndefined()
})

test('opens a listed scheme only where the caller allows it', () => {
  expect(externalUrl('ms-settings:privacy-microphone', ['ms-settings:'])).toBe('ms-settings:privacy-microphone')
  expect(externalUrl('MS-Settings:privacy-microphone', ['ms-settings:'])).toBe('ms-settings:privacy-microphone')
  expect(
    externalUrl('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', [
      'x-apple.systempreferences:',
    ]),
  ).toBe('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone')
  expect(externalUrl('ms-windows-store://downloadsandupdates', ['ms-windows-store:'])).toBe(
    'ms-windows-store://downloadsandupdates',
  )
  // Allowing one scheme does not allow another, and web addresses still work.
  expect(externalUrl('ms-settings:privacy-microphone', ['ms-windows-store:'])).toBeUndefined()
  expect(externalUrl('javascript:alert(1)', ['ms-settings:'])).toBeUndefined()
  expect(externalUrl('https://example.com/a', ['ms-settings:'])).toBe('https://example.com/a')
})

test('a listed scheme still has to be clean', () => {
  expect(externalUrl(' ms-settings:privacy-microphone', ['ms-settings:'])).toBeUndefined()
  expect(externalUrl('ms-windows-store://me@downloadsandupdates', ['ms-windows-store:'])).toBeUndefined()
})
