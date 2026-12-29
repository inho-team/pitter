import { expect, test } from 'vitest'
import { readQuote, replyExcerpt, replyText } from '../src/agent/reply.js'

test('does not repeat quotes, and preserves bullets and line breaks inside code', () => {
  const text = replyText('# Answer\n~~~\n- x\n~~~', { id: 'a', author: 'agent', excerpt: 'before\n\nafter' }, 'Claude')
  expect(readQuote(text)).toEqual({
    author: 'agent',
    label: 'Claude',
    excerpt: 'before\n\nafter',
    rest: '# Answer\n~~~\n- x\n~~~',
  })
  expect(replyExcerpt(text)).toBe('Answer\n- x')
  expect(readQuote('> Replying to my earlier message:\nbody')).toBeNull()
  expect(replyExcerpt('𠮷'.repeat(501))).toBe('𠮷'.repeat(499) + '…')
})

test('preserves CRLF in the reply body and indentation inside quoted code', () => {
  const excerpt = replyExcerpt('# 제목\r\n\r\n```\r\n  - 본문\r\n```')
  expect(excerpt).toBe('제목\n\n  - 본문')
  const rest = ' 안녕\r\n  여보세요'
  const reply = replyText(rest, { id: 'a', author: 'agent', excerpt }, '에이\n전트')
  expect(readQuote(reply)).toEqual({ author: 'agent', label: '에이 전트', excerpt, rest })
  expect(replyExcerpt(reply)).toBe('안녕\n  여보세요')
})
