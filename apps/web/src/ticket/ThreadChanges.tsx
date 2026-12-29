import { GitHubPullRequestUrl, type ChannelMessage, type ChannelSnapshot } from '@pitter/protocol'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { PlaceChanges } from './TicketChanges.js'

/** Show only work that ran in this conversation. A bot's default location is not evidence of file changes. */
export function ThreadChanges({
  data,
  root,
  store,
}: {
  data: ChannelSnapshot
  root: ChannelMessage
  store: PitterStore
}) {
  const messages = data.messages.filter((m) => m.threadId === root.id && m.roomId === root.roomId)
  const ids = new Set(messages.map((m) => m.id))
  const refs: WorktreeRef[] = []
  const finished = new Set<string>()
  for (const run of data.runs) {
    if (!ids.has(run.messageId) || (run.state !== 'done' && run.state !== 'failed')) continue
    finished.add(run.id)
    if (run.flow && run.ref) refs.push(run.ref)
    for (const worker of run.workers ?? []) {
      if (worker.worktreeId) refs.push({ hostId: worker.hostId, worktreeId: worker.worktreeId })
    }
    for (const session of data.sessions) {
      if (session.home || session.roomId !== root.roomId || session.threadId !== root.id) continue
      if (session.sessionId === run.sessionId || (run.flow && run.flow.runId === session.workflowRun))
        refs.push(session)
    }
  }
  const links = pullRequests(messages, finished)
  return (
    <>
      {[...links].map((link) => (
        <a
          key={link}
          href={link}
          target="_blank"
          rel="noreferrer"
          style={{ display: 'block', overflowWrap: 'anywhere' }}
        >
          {link}
        </a>
      ))}
      <PlaceChanges store={store} refs={refs} />
    </>
  )
}

function pullRequests(messages: ChannelMessage[], finished: Set<string>) {
  const links = new Set<string>()
  for (const message of messages) {
    if (!message.author || !message.runId || !finished.has(message.runId)) continue
    for (const word of message.text.split(/[\s<>()[\]"`*]+/)) {
      const link = word.replace(/[.,!]$/, '')
      if (link.startsWith('https://github.com/') && GitHubPullRequestUrl.safeParse(link).success) links.add(link)
    }
  }
  return links
}
