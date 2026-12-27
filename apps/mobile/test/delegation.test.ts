import { UNLOCK_HEADER } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import type { Fetch } from '../src/connection/api'
import { delegationApi } from '../src/connection/delegation'
import { translator } from '../src/i18n/text'

test('the admin card scopes delegation to the selected chat and sends the unlock token in a header', async () => {
  const setting = { max: 6, depth: 2 } as const
  const doFetch = vi.fn<Fetch>(async () => Response.json({ open: 3, setting }))
  const api = delegationApi(doFetch, { origin: 'http://pc', token: 'device', deviceName: 'phone' })
  const result = await api.delegation('admin', 'host', 'a/b', setting)
  expect(doFetch.mock.calls[0]).toMatchObject([
    'http://pc/api/v1/task-board/delegation?hostId=host&sessionId=a%2Fb',
    {
      method: 'PATCH',
      body: JSON.stringify({ setting }),
      headers: { [UNLOCK_HEADER]: 'admin', authorization: 'Bearer device' },
    },
  ])
  expect(translator('ko')('delegation.count', { open: result.open, max: result.setting!.max })).toBe('일꾼 3/6')
  await api.delegation('admin', 'host', 'a/b')
  expect(doFetch.mock.calls[1]![1]).toMatchObject({ method: 'GET' })
  await api.delegation('admin', 'host', 'a/b', null)
  expect(doFetch.mock.calls[2]![1]).toMatchObject({ method: 'PATCH', body: JSON.stringify({ setting: null }) })
})
