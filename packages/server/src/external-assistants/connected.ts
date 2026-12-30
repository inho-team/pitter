import type { AssistantConnection } from '@pitter/protocol'
import type { CliTasks } from '../tasks/cli-tasks.js'
import type { TicketsService } from '../teams/tickets.js'
import { AssistantActions } from './actions.js'
import { RelayAdapter } from './adapter.js'
import type { AssistantConnections } from './connections.js'
import { AssistantService } from './service.js'
import { AssistantStore } from './store.js'

/** Turns the credential of a request into what that one connection can do. */
export class ConnectedAssistants {
  /** Kept between requests, because the service remembers which tasks it is still sending. */
  private readonly actions = new Map<string, AssistantActions>()

  private readonly working = new Set<Promise<unknown>>()

  constructor(
    readonly connections: AssistantConnections,
    private readonly tasks: CliTasks,
    private readonly tickets: TicketsService,
  ) {}

  /** Reads the saved connections every time, so a disconnected assistant is refused from its next request. */
  signIn(secret: string): AssistantActions | undefined {
    const connection = this.connections.byKey(secret)
    if (!connection) return undefined
    this.connections.touch(connection.id)
    return this.of(connection)
  }

  disconnect(id: string): boolean {
    this.actions.delete(id)
    return this.connections.remove(id)
  }

  /** Remembers work in progress, so that closing the server waits for it to be recorded. */
  async track<T>(work: Promise<T>): Promise<T> {
    this.working.add(work)
    try {
      return await work
    } finally {
      this.working.delete(work)
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled(this.working)
    this.connections.close()
  }

  private of({ id, hostId, worktreeId }: AssistantConnection): AssistantActions {
    let actions = this.actions.get(id)
    if (!actions) {
      const store = new AssistantStore(this.connections.db!, id, JSON.stringify([hostId, worktreeId]))
      const target = { hostId, worktreeId }
      const service = new AssistantService(new RelayAdapter(id), store, this.tasks, this.tickets, target)
      actions = new AssistantActions(service, this.connections)
      this.actions.set(id, actions)
    }
    return actions
  }
}
