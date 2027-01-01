import { chmodSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { DatabaseSync } from '../diagnostics/sync-sqlite.js'
import type { Hono, MiddlewareHandler } from 'hono'
import type { CliTasks } from '../tasks/cli-tasks.js'
import type { TicketsService } from '../teams/tickets.js'
import { configured } from './registry.js'
import { mountAssistant } from './routes.js'
import { AssistantService } from './service.js'
import { AssistantStore } from './store.js'

function openHistory(file: string) {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    return db
  } catch {
    db?.close()
    return undefined
  }
}

export function assistants(dataDir: string, tasks: CliTasks, tickets: TicketsService, log: (message: string) => void) {
  let config
  try {
    config = configured(process.env)
  } catch {
    log('Invalid external assistant configuration. Adapters disabled.')
    return
  }
  const { registry, settings, secrets } = config
  if (!registry.adapters.size) return
  const file = join(dataDir, 'external-assistants.db')
  const db = openHistory(file)
  if (!db) {
    log('Cannot open external assistant history. Adapters disabled.')
    return
  }
  const abort = new AbortController()
  // Only authenticated handlers can touch the database. Do not wait for incomplete request bodies.
  const requests = new Set<Promise<void>>()
  const track: MiddlewareHandler = async (c, next) => {
    if (abort.signal.aborted) return c.body(null, 503)
    const request = next()
    requests.add(request)
    try {
      await request
    } finally {
      requests.delete(request)
    }
  }
  const entries = Array.from(registry.adapters).flatMap(([id, adapter]) => {
    const { target, secret, scope } = settings.get(id)!
    let store
    try {
      store = new AssistantStore(db, id, scope)
    } catch {
      log('Cannot open external assistant history. Check the adapter ID and target.')
      return []
    }
    const service = new AssistantService(adapter, store, tasks, tickets, target, secrets)
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      pending ??= service
        .tick(abort.signal)
        .catch(() => log('External assistant sync failed.'))
        .finally(() => {
          pending = undefined
        })
    }, 2000)
    timer.unref()
    return {
      mount: (app: Hono) => mountAssistant(app, service, secret, track),
      stop: () => {
        clearInterval(timer)
        return pending
      },
    }
  })
  return {
    mount: (app: Hono) => entries.forEach((e) => e.mount(app)),
    close: async () => {
      abort.abort()
      await Promise.allSettled([...entries.map((e) => e.stop()), ...requests])
      db.close()
    },
  }
}
