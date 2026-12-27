import { expect, test } from 'vitest'
import { handoffContext, quickPromptFits, type AgentItem } from '../src/index.js'

const items: AgentItem[] = [
  { id: 'old', revision: 1, kind: 'user', text: 'before' },
  { id: 'clear', revision: 1, kind: 'user', text: '/clear' },
  { id: 'u', revision: 1, kind: 'user', text: 'original', files: ['hidden.png'] },
  { id: 'r', revision: 1, kind: 'reasoning', text: 'private' },
  {
    id: 't',
    revision: 1,
    kind: 'tool',
    tool: { name: 'Read', input: 'src/index.ts', output: 'private', state: 'completed' },
  },
  {
    id: 'c',
    revision: 1,
    kind: 'tool',
    tool: { name: 'Bash', input: 'pnpm test', output: '2 failures', state: 'failed' },
  },
  { id: 'a', revision: 1, kind: 'assistant', text: 'latest' },
]
test('handoff after clear keeps commands and paths without copying read contents or private fields', () => {
  const { text } = handoffContext(items)
  expect(text).toMatch(/original[\s\S]*latest/)
  expect(text).toMatch(/Bash.*failed.*pnpm test[\s\S]*2 failures/)
  expect(text).toContain('src/index.ts')
  expect(text).not.toMatch(/private|hidden|before/)
  expect(handoffContext(items, 2000, 'request-only').text).not.toMatch(/latest|Bash/)
  expect(handoffContext(items, 2000, 'none').text).toBe('')
})
test('wire budget includes JSON escaping, UTF8 and fences', () => {
  const huge = [...items, { ...items[6]!, text: '가😀"\n'.repeat(70000) }]
  const result = handoffContext(huge, 999999, 'full')
  expect(quickPromptFits(result.text)).toBe(true)
  expect(result.text).toContain('original')
  expect(result.omitted.bytes).toBeGreaterThan(0)
  expect(result.text).toContain('Omitted')
  expect(handoffContext(huge, 1200).text.length).toBeLessThanOrEqual(1200)
})

test('a handoff never forwards tool credentials, base64 attachments or hidden team routing', async () => {
  const { appendCalls } = await import('../src/index.js')
  const result = handoffContext(
    [
      { id: 'u', revision: 1, kind: 'user', text: appendCalls('task', [{ id: 'private-id' }]) },
      {
        id: 'i',
        revision: 1,
        kind: 'tool',
        tool: { name: 'view_image', state: 'completed', input: 'img', output: 'private-image' },
      },
      {
        id: 'b',
        revision: 1,
        kind: 'tool',
        tool: {
          name: 'Bash',
          state: 'completed',
          input: 'echo TOKEN=private-token',
          output: 'data:image/png;base64,YWJjZA==',
        },
      },
      {
        id: 'p',
        revision: 1,
        kind: 'tool',
        tool: { name: 'Read', state: 'completed', input: 'README', output: 'private.env' },
      },
    ],
    36000,
    'full',
  )
  expect(result.text).toContain('README')
  expect(result.text).not.toMatch(/private-|private.env|YWJjZA|호출 대상/)
  expect(handoffContext(items, 36000, 'summary').text).toContain('latest')
  expect(handoffContext(items, 36000, 'summary').text).not.toMatch(/original|Bash/)
})
