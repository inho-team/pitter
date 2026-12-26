import { TaskRequest, type TaskEvent } from '@pitter/protocol'

export type ExternalAssistantCapabilities = {
  supportsInboundPush: boolean
  supportsPolling: boolean
  supportsThreads: boolean
  supportsAttachments: boolean
  supportsDirectReply: boolean
  authKind: 'oauth' | 'hmac' | 'token' | 'mtls' | 'none'
  maxConcurrent?: number
  pollIntervalSec?: number
}
export interface ExternalAssistantAdapter {
  readonly id: string
  readonly capabilities: ExternalAssistantCapabilities
  pullTasks?(cursor: string | undefined, signal: AbortSignal): Promise<{ tasks: TaskRequest[]; nextCursor: string }>
  onTaskReceived?(handler: (req: TaskRequest) => Promise<void>): void
  sendUpdate(event: TaskEvent, thread?: string): Promise<void>
  requestClarification(event: TaskEvent, thread?: string): Promise<void>
  healthCheck(): Promise<{ ok: boolean; detail?: string; checkedAt: number }>
  normalizeIncoming(raw: unknown): TaskRequest
  formatOutgoing(event: TaskEvent): unknown
}

export class RelayAdapter implements ExternalAssistantAdapter {
  constructor(readonly id: string) {}
  readonly capabilities: ExternalAssistantCapabilities = {
    supportsInboundPush: true,
    supportsPolling: false,
    supportsAttachments: false,
    supportsThreads: false,
    supportsDirectReply: false,
    authKind: 'hmac',
  }
  normalizeIncoming(raw: unknown) {
    const request = TaskRequest.parse(raw)
    if (request.source !== this.id) throw new Error('Source mismatch')
    return request
  }
  formatOutgoing(event: TaskEvent): unknown {
    return event
  }
  // Relay clients read the durable outbox themselves.
  async sendUpdate(_event: TaskEvent, _thread?: string): Promise<void> {}
  async requestClarification(event: TaskEvent, thread?: string) {
    await this.sendUpdate(event, thread)
  }
  async healthCheck() {
    return { ok: true, checkedAt: Date.now() }
  }
}

export class MemoryAdapter extends RelayAdapter {
  readonly events: TaskEvent[] = []
  constructor(id: string) {
    super(id)
    this.capabilities.supportsDirectReply = true
  }
  override async sendUpdate(event: TaskEvent) {
    if (!this.events.some((e) => e.taskId === event.taskId && e.seq === event.seq)) this.events.push(event)
  }
}
