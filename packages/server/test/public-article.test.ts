import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import { publicArticle } from '../src/knowledge/public-article.js'
import * as web from '../src/knowledge/web-fetch.js'
import { nodeReader } from './node-reader.js'

const read = publicArticle({
  file: fileURLToPath(new URL('../src/knowledge/reader/main.ts', import.meta.url)),
  spawn: nodeReader,
})
const url = 'https://example.org/article'
async function html(content: string) {
  const mock = vi.spyOn(web, 'fetchPage').mockResolvedValue({
    kind: 'web',
    url,
    bytes: Buffer.from('<html><head><title>Example</title></head><body>' + content + '</body></html>'),
  })
  try {
    return await read(url, new AbortController().signal, 500)
  } finally {
    mock.mockRestore()
  }
}
test('does not mistake a navigation shell with long link URLs for an article', async () => {
  expect(
    await html('<div>Main Navigation ' + ('<a href="/' + 'a'.repeat(140) + '">Menu</a> ').repeat(3) + '</div>'),
  ).toBeUndefined()
})
test('isolated reader extracts and bounds public article text', async () => {
  const text = await html('<article><p>' + 'Testing a public article. '.repeat(50) + '</p></article>')
  expect(text).toContain(url)
  expect(text).toContain('Testing a public article')
  expect(text?.length).toBeLessThanOrEqual(500)
  expect(text).toMatch(/truncated\]$/)
})
test('private targets never become browser fallbacks', async () => {
  await expect(read('http://127.0.0.1/', new AbortController().signal, 500)).rejects.toMatchObject({
    reason: 'blocked',
  })
})
