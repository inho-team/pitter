import { randomUUID } from 'node:crypto'
import type { SavedTask } from '../storage/records.js'
import type { TaskStore } from './task-store.js'

type Turn = (id: string, run: () => Promise<void>) => Promise<void>
/** Each task gets one start attempt. An uncertain result requires explicit recovery. */
export async function schedule(store: TaskStore, turn: Turn, start: (t: SavedTask) => Promise<SavedTask>) {
  const pending: Promise<void>[] = []
  for (const { id } of store.all().filter((t) => t.state === 'waiting')) {
    const job = turn(id, async () => {
      const t = store.get(id)
      if (t?.state !== 'waiting') return
      const state = t.after ? store.get(t.after)?.state : 'done'
      if (state === 'done') {
        if (t.gate && !t.gate.answer) return
        if (!store.reserve(t)) return
        const launching = store.update(id, { state: 'starting' })
        try {
          await start(launching)
        } catch {
          const text = '[pitter] Check task ' + id + ' before retrying. Startup could not be confirmed.'
          if (store.get(id)?.state === 'starting')
            store.update(id, {
              news: { requestId: randomUUID(), state: 'starting', answer: text, text, cut: false, how: 'held' },
            })
        }
      } else if (!state || !['starting', 'waiting', 'working', 'question'].includes(state)) {
        store.update(id, { state: 'blocked' })
      }
    })
    pending.push(job)
  }
  await Promise.all(pending)
}
