// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { alert, click, openURL, render } from './native'

const source = { title: 'Guide', kind: 'url', url: 'https://guide.invalid', status: 'ready', addedAt: 1 }
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ phase: { kind: 'connected' } }) }))
vi.mock('../src/ui/share-file', () => ({ shareDownload: vi.fn() }))
vi.mock('../src/ui/knowledge-parts', () => ({ Problem: () => null }))
vi.mock('../src/ui/use-knowledge', () => ({
  useKnowledge: () => ({ data: { found: { source } } }),
  useKnowledgeApi: vi.fn(),
  useAct: () => ({}),
}))

test('a rejected knowledge source URL shows the link failure message', async () => {
  const { default: Source } = await import('../app/knowledge-source')
  openURL.mockRejectedValueOnce(new Error('offline'))
  await render(<Source />)
  await click('knowledge.source.url')
  expect(openURL).toHaveBeenCalledExactlyOnceWith(source.url)
  expect(alert).toHaveBeenCalledExactlyOnceWith('link.openFailed')
})
