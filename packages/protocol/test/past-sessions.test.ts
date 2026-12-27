import { expect, test } from 'vitest'
import { PastSessionRequest } from '@pitter/protocol'

test('history actions cannot supply a command or delete without confirmation', () => {
  const target = { hostId: 'device', worktreeId: 'tree', id: 'row' }
  expect(PastSessionRequest.safeParse({ ...target, action: 'resume', command: 'unexpected' }).success).toBe(false)
  expect(PastSessionRequest.safeParse({ ...target, action: 'delete' }).success).toBe(false)
  expect(PastSessionRequest.safeParse({ ...target, action: 'delete', confirmed: true }).success).toBe(true)
})
