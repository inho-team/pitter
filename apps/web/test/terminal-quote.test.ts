import { expect, test } from 'vitest'
import { terminalQuote } from '../src/terminal/terminal-quote.js'
test('quotes every line of the selected text, including backticks, under the terminal title', () => {
  expect(terminalQuote('shell', '  text\r\n\r\n```\u2028next\u2029end  ')).toEqual({
    quote: '> shell\n> ````\n>   text\n>\n> ```\n> next\n> end\n> ````\n\n',
    removed: 0,
  })
})
test('code stays inside the quote after hidden characters are removed, and emoji and Hangul are preserved', () => {
  expect(terminalQuote('shell\u202e', '`\u200b``\u{E0061} 👩‍💻 한글')).toEqual({
    quote: '> shell\n> ````\n> ``` 👩‍💻 한글\n> ````\n\n',
    removed: 3,
  })
  expect(terminalQuote('', '\u200b\u2066')).toEqual({ quote: '', removed: 2 })
})

test('quotes keep script shaping and emoji joiners while removing unrelated selectors and tags', () => {
  const text = 'ب‌ت 👩🏽‍💻 漢\u{e0100} a\u{e0100} b\u{e0062}'
  expect(terminalQuote('shell', text)).toEqual({
    quote: '> shell\n> ```\n> ب‌ت 👩🏽‍💻 漢\u{e0100} a b\n> ```\n\n',
    removed: 2,
  })
})
