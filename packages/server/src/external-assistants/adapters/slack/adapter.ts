import type { TaskEvent } from '@pitter/protocol'
import { RelayAdapter } from '../../adapter.js'

export class SlackAdapter extends RelayAdapter {
  constructor(
    id: string,
    private readonly channel: string,
    private readonly token: string,
  ) {
    super(id)
    this.capabilities.supportsThreads = true
    this.capabilities.supportsDirectReply = true
  }
  override async healthCheck() {
    try {
      const response = await fetch('https://slack.com/api/auth.test', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { authorization: 'Bearer ' + this.token },
      })
      return { ok: response.ok && ((await response.json()) as { ok?: boolean }).ok === true, checkedAt: Date.now() }
    } catch {
      return { ok: false, checkedAt: Date.now() }
    }
  }
  override normalizeIncoming(raw: unknown) {
    const q = super.normalizeIncoming(raw)
    if (q.externalRef.conversationId !== this.channel || !/^\d{10,16}\.\d{6}$/.test(q.externalRef.threadId ?? ''))
      throw new Error('Invalid Slack thread')
    return q
  }
  override formatOutgoing(event: TaskEvent) {
    return {
      channel: this.channel,
      text: '[' + event.taskId + ' #' + event.seq + ' ' + event.status + '] ' + event.summary,
      mrkdwn: false,
      parse: 'none',
      unfurl_links: false,
      unfurl_media: false,
    }
  }
  override async sendUpdate(event: TaskEvent, thread?: string) {
    if (!thread) throw new Error('Missing thread')
    const response = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + this.token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...this.formatOutgoing(event), thread_ts: thread }),
    })
    if (!response.ok || ((await response.json()) as { ok?: boolean }).ok !== true)
      throw new Error('Slack delivery failed')
  }
}
