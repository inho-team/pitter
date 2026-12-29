import type { IncomingMessage } from 'node:http'
import { text as read } from 'node:stream/consumers'
import {
  applyChannelAction,
  ChannelAction,
  ChannelError,
  emptyChannels,
  type ChannelRun,
  type Member,
  type TeamsSnapshot,
} from '@pitter/protocol'

export function sampleChannels(
  hostId: string,
  worktrees: Record<string, string>,
  sessions: Record<string, string>,
  made: Map<string, string>,
  people: Member[],
  squads: TeamsSnapshot['teams'],
) {
  // Channels. After a message is posted, the assigned Bot works for a moment and answers in the thread.
  const chan = emptyChannels()
  const who = (id: string) => people.find((m) => m.id === made.get(id))!
  const at = (id: string) => ({ hostId, worktreeId: worktrees[id]! })
  const bump = () => void chan.revision++
  /** Imitates a Bot working and answering. */
  const work = (run: ChannelRun) => {
    const member = people.find((m) => m.id === run.memberId)!
    const root = chan.messages.find((m) => m.id === run.messageId)!
    setTimeout(() => {
      run.state = 'running'
      bump()
    }, 1200)
    setTimeout(() => {
      run.state = 'done'
      chan.messages.push({
        id: crypto.randomUUID(),
        roomId: root.roomId,
        threadId: root.threadId,
        author: member.id,
        name: member.name,
        text: `**Checked**. Received: ${root.text}`,
        at: Date.now(),
        targets: [],
        runId: run.id,
      })
      bump()
    }, 5000)
  }
  const postRoom = (roomId: string, text: string, threadId?: string) => {
    const id = crypto.randomUUID()
    applyChannelAction(chan, { kind: 'post', id, roomId, text, ...(threadId ? { threadId } : {}) }, people)
    return id
  }
  for (const [name, lead, rest] of [
    ['Release', 'seoha', ['taeo', 'harin']],
    ['Chatter', 'taeo', ['minjae']],
  ] as const)
    applyChannelAction(
      chan,
      {
        kind: 'room',
        room: {
          name,
          leadId: who(lead).id,
          participants: [
            { memberId: who(lead).id, ref: lead === 'seoha' ? at('release') : at('main') },
            ...rest.map((id) => ({ memberId: who(id).id, ref: null })),
          ],
        },
      },
      people,
    )
  const [release, chat] = chan.rooms
  {
    const first = postRoom(release!.id, 'Please draft the 0.3.1 release notes.')
    const run = chan.runs.find((r) => r.messageId === first)!
    run.state = 'done'
    run.sessionId = sessions.release!
    chan.sessions.push({
      ...at('release'),
      sessionId: sessions.release!,
      memberId: run.memberId,
      roomId: release!.id,
      threadId: first,
      agent: 'claude',
    })
    chan.messages.push({
      id: crypto.randomUUID(),
      roomId: release!.id,
      threadId: first,
      author: run.memberId,
      name: who('seoha').name,
      text: 'The draft is in `docs/release-0.3.1.md`.\n\n- 3 new features\n- 5 fixes',
      at: Date.now(),
      targets: [],
      runId: run.id,
    })
    postRoom(chat!.id, 'What should we have for lunch?')
    chan.runs.at(-1)!.state = 'running'
    bump()
  }
  /** The session opened by the DM thread with the member harin (Fix flaky upload test) waits for an answer. */
  const dmAsk = () => {
    const roomId = `dm:${who('harin').id}`
    const threadId = postRoom(roomId, 'The upload test fails sometimes. Please fix it.')
    const run = chan.runs.find((r) => r.messageId === threadId)!
    const ref = at('upload')
    Object.assign(run, { state: 'waiting', ref, sessionId: sessions.upload! })
    chan.sessions.push({
      ...ref,
      sessionId: sessions.upload!,
      memberId: run.memberId,
      roomId,
      threadId,
      agent: 'codex',
    })
    bump()
  }
  /** Posts a message that needs a workflow to be chosen, to a channel or DM. */
  const flow = (roomId: string, text: string) => {
    const id = postRoom(roomId, text)
    const run = chan.runs.find((r) => r.messageId === id)!
    run.state = 'waiting'
    run.choices = [
      { id: 'wf-check', name: 'Pre-deploy check', updatedAt: Date.now(), approval: true, work: true },
      { id: 'wf-note', name: 'Summarize check results only', updatedAt: Date.now(), approval: false },
    ]
    bump()
    return { run: run.id }
  }

  const handle = async (req: IncomingMessage, url: string, json: (status: number, body: unknown) => void) => {
    if (req.method === 'GET')
      return json(200, new URL(url, 'http://x').searchParams.get('revision') === String(chan.revision) ? null : chan)
    const action = ChannelAction.safeParse(JSON.parse((await read(req)) || 'null'))
    if (!action.success) return json(400, { code: 'bad_request', message: 'Check the channel input.' })
    try {
      if (action.data.kind === 'choose') {
        const { runId } = action.data
        const run = chan.runs.find((r) => r.id === runId)
        if (!run?.choices) throw new ChannelError('This workflow choice was already made.')
        console.log(`workflow ${run.id} → ${action.data.workflowId} ${JSON.stringify(action.data.workspace ?? null)}`)
        delete run.choices
        run.state = 'queued'
        bump()
        work(run)
      } else {
        const before = new Set(chan.runs.map((r) => r.id))
        applyChannelAction(chan, action.data, people, squads)
        for (const run of chan.runs) if (!before.has(run.id)) work(run)
      }
      json(200, chan)
    } catch (e) {
      if (!(e instanceof ChannelError)) throw e
      json(400, { code: 'bad_request', message: e.message })
    }
  }
  return {
    handle,
    actions: {
      flow: () => flow(release!.id, '@태오 Please run the pre-deploy check.'),
      dmask: dmAsk,
      dmflow: () => flow(`dm:${who('minjae').id}`, 'Please run the pre-deploy check.'),
    },
  }
}
