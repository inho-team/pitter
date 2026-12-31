import type {
  Workflow,
  Ticket,
  ChannelSnapshot,
  AgentItem,
  AgentSummary,
  ClientMessage,
  ServerMessage,
  WorkCard,
} from '@pitter/protocol'

const EDITS = [
  { path: 'src/Header.tsx', added: 24, removed: 6 },
  { path: 'src/Hero.tsx', added: 61, removed: 0 },
  { path: 'src/Rooms.tsx', added: 18, removed: 3 },
  { path: 'src/site.css', added: 42, removed: 9 },
]
const TICK_MS = 1500

/** A fake work site. Edits files in turn while being viewed. With workSample in the address, also shows finished work. */
export function createMockWork(emit: (m: ServerMessage) => void, sessions: AgentSummary[], lang?: 'ko' | 'en') {
  const began = Date.now() - 252_000
  const files = EDITS.map((f) => ({ ...f }))
  const upload = [
    { path: 'test/upload.test.ts', added: 7, removed: 2 },
    { path: 'src/upload.ts', added: 3, removed: 1 },
  ]
  const sample = typeof location !== 'undefined' && new URLSearchParams(location.search).has('workSample')
  let timer: ReturnType<typeof setInterval> | undefined
  let n = 0
  const card = (s: AgentSummary): WorkCard => {
    const at = { hostId: s.hostId, sessionId: s.sessionId }
    if (s.status === 'attention')
      return { ...at, state: 'attention', ask: 'pnpm test --filter upload', files: [], fileCount: 0 }
    const changes = lang && s.sessionId === 'a2' ? upload : files
    return {
      ...at,
      state: 'working',
      startedAt: began,
      tool: { name: 'Edit', target: changes[0]!.path },
      files: changes.map((f) => ({ ...f })),
      fileCount: changes === upload ? upload.length : 6,
    }
  }
  const send = () => {
    const cards = sessions.filter((s) => s.status !== 'idle' && s.status !== 'unknown').map(card)
    if (sample)
      cards.push({
        hostId: 'mac',
        sessionId: 'work-done',
        state: 'done',
        endedAt: began + 60_000,
        task: 'Write the intro copy',
        files: [{ path: 'content/intro.md', added: 38, removed: 4 }],
        fileCount: 1,
      })
    emit({ v: 1, type: 'work.changed', cards })
  }
  const uploadSession = lang && sessions.find((s) => s.sessionId === 'a2')
  let approval: AgentItem = {
    id: 'work-approval',
    revision: 1,
    kind: 'approval',
    approval: {
      state: 'pending',
      title: lang === 'ko' ? '업로드 검사를 실행할까요?' : 'Run this command?',
      detail: 'pnpm test --filter upload',
      options: [
        { id: 'yes', label: lang === 'ko' ? '허용' : 'Allow', intent: 'allow_once' },
        { id: 'no', label: lang === 'ko' ? '거절' : 'Deny', intent: 'reject_once' },
      ],
    },
  }
  const sendAsks = () =>
    emit({
      v: 1,
      type: 'asks.changed',
      asks: sessions
        .filter((s) => s.status === 'attention')
        .map(({ hostId, sessionId }) => ({ hostId, sessionId, item: approval })),
    })
  const handleUpload = (m: ClientMessage) => {
    if (
      uploadSession &&
      (m.type === 'agent.attach' || m.type === 'agent.approve') &&
      m.hostId === uploadSession.hostId &&
      m.sessionId === uploadSession.sessionId
    ) {
      const ref = { v: 1, hostId: m.hostId, sessionId: m.sessionId } as const
      if (m.type === 'agent.attach') {
        emit({
          ...ref,
          type: 'agent.snapshot',
          items: [{ kind: 'user', id: 'upload-task', revision: 1, text: uploadSession.title }, approval],
          working: uploadSession.status === 'working',
        })
        return true
      }
      if (
        m.itemId === approval.id &&
        m.revision === approval.revision &&
        approval.approval?.state === 'pending' &&
        approval.approval.options.some((option) => option.id === m.optionId)
      ) {
        approval = {
          ...approval,
          revision: approval.revision + 1,
          approval: { ...approval.approval, state: 'resolved', selected: m.optionId },
        }
        uploadSession.status = m.optionId === 'yes' ? 'working' : 'idle'
        emit({ ...ref, type: 'agent.items', items: [approval], removed: [] })
        sendAsks()
        send()
      }
      if (m.reqId) emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      return true
    }
  }
  return (m: ClientMessage) => {
    if (handleUpload(m)) return true
    if (m.type === 'asks.watch' && m.on) sendAsks()
    if (!lang && m.type === 'agent.approve' && m.itemId === approval.id) {
      for (const s of sessions) if (s.hostId === m.hostId && s.sessionId === m.sessionId) s.status = 'working'
      if (m.reqId) emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      sendAsks()
      send()
    }
    if (m.type !== 'work.watch') return
    clearInterval(timer)
    if (!m.on) return
    send()
    timer = setInterval(() => {
      const next = files.pop()!
      next.added += 1 + (n++ % 4)
      files.unshift(next)
      send()
    }, TICK_MS)
  }
}

export const reviewWorkflow: Workflow = {
  id: 'wf-review',
  scope: 'member',
  ownerId: 'm1',
  name: 'Release',
  on: true,
  chatRule: 'Review release notes',
  updatedAt: 1,
  nodes: [
    { id: 'start', kind: 'trigger.manual', title: 'Start', sub: '', x: 0, y: 0, config: {} },
    { id: 'dev', kind: 'agent.assign', title: 'Build', sub: '', x: 0, y: 0, config: {} },
    { id: 'qa', kind: 'agent.assign', title: 'Check', sub: '', x: 0, y: 110, config: { reviewTargets: ['dev'] } },
  ],
  edges: [
    { id: 'start-dev', from: 'start', to: 'dev' },
    { id: 'a', from: 'dev', to: 'qa' },
  ],
}

export function seedWorkThread(channels: ChannelSnapshot, tickets: Ticket[], workflows: Workflow[]) {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('workThread')) {
    const roomId = channels.rooms[0]!.id
    if (new URLSearchParams(location.search).has('workReview')) {
      workflows.push(reviewWorkflow)
      channels.runs.push({
        id: 'release-review',
        messageId: 'upload',
        origin: '',
        memberId: 'm1',
        ref: { hostId: 'mini', worktreeId: 's-main' },
        state: 'done',
        flow: {
          id: reviewWorkflow.id,
          name: reviewWorkflow.name,
          runId: 'release-check',
          number: 1,
          posted: 0,
          step: '',
        },
      })
    }
    if (new URLSearchParams(location.search).has('workTicket'))
      Object.assign(tickets[0]!, { thread: { roomId, threadId: 'upload' } })
    for (const [hostId, id] of [
      ['mac', 'other'],
      ['mini', 'upload'],
    ] as const) {
      channels.messages.push({
        id,
        roomId,
        threadId: id,
        author: null,
        name: 'User',
        text: id + ' request',
        at: 1,
        targets: ['m1'],
      })
      channels.sessions.push({
        roomId,
        threadId: id,
        hostId,
        worktreeId: 's-main',
        sessionId: 'a2',
        memberId: 'm1',
        agent: 'codex',
      })
    }
  }
}
