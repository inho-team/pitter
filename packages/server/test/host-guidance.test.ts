import { koreanText } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { startTestServer } from './helpers.js'

vi.mock(import('node:os'), async (original) => ({ ...(await original()), hostname: () => '' }))

test('automatic local registration without a name uses a platform-neutral default', async () => {
  const { server, auth } = await startTestServer()
  try {
    const response = await fetch(server.url + '/api/v1/hosts', { headers: auth })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject([{ name: 'This computer', isLocal: true }])
  } finally {
    await server.close()
  }
})

// korean-text.test.ts also checks that each English source still occurs in the product.
test.each([
  'You will be disconnected. You can reconnect only from Pitter on the server computer.',
  'The PIN is locked. Unlock it in Pitter on the server computer.',
  'Set the remote admin PIN in Pitter on the server computer first.',
  'This setting can be changed only in Pitter on the server computer.',
  'Saved logins are still opening. Check for a prompt on the server computer, then approve again.',
])('Korean guidance points to the server computer for "%s"', (source) => {
  const translated = koreanText(source)
  expect(translated).toContain('서버 컴퓨터')
  expect(translated).not.toMatch(/맥|Mac/i)
})
