import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import type { Store } from '../storage/store.js'

type LocalIdentity = { id: string; name: string }

export function localIdentity(store: Store): LocalIdentity {
  let identity: LocalIdentity
  store.transaction(() => {
    const saved = store.getSetting<LocalIdentity | null>('localHost', null)
    identity = saved ?? { id: randomUUID(), name: hostname() || 'This computer' }
    if (!saved) store.setSetting('localHost', identity)
  })
  return identity!
}
