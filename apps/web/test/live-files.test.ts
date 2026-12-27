import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { loadLanguage } from '../src/i18n/tables.js'
import { fakeClient } from './fake-client.js'

test('one live event produces one notification with the remote update instruction', async () => {
  await loadLanguage('en')
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  const before = store.get().notices.length
  f.emit({ v: 1, type: 'live.changed', kind: 'skill', name: 'example' })
  expect(store.get().notices).toHaveLength(before + 1)
  expect(store.get().notices.at(-1)?.message).toContain('pitter update')
})
