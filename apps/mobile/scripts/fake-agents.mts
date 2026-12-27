import { isPendingAsk, type AgentItem, type AgentModel, type AgentSummary } from '@pitter/protocol'
import type { QueuedCard } from '@pitter/orca-client'
import { withImages } from '../../../packages/orca-client/src/chat-image.js'
import { QueuedChanged, QueuedGone } from '../../../packages/orca-client/src/errors.js'
import { fakeOrca } from '../../../packages/server/test/fake-orca.js'
import { approvalItem, sessions, talks, trees } from '../test/fixture.js'

export const NAMES = ['laptop', 'pc'] as const
export const ids: Record<string, string> = {}

let nextSession = ''
export function setNextSession(id: string) {
  nextSession = id
}
let opened = 0
/** When on, the computer does not reply. For viewing requests whose outcome is unknown. */
let mute = false
const silent = () => new Promise<never>(() => undefined)
const started: Pick<AgentSummary, 'sessionId' | 'worktreeId' | 'agent' | 'title'>[] = []
const store = new Map(Object.entries(talks()))
const talkOf = (id: string): AgentItem[] => {
  const all = store.get(id) ?? []
  store.set(id, all)
  return all
}
const working = new Set(['release'])
const push = (id: string, item: AgentItem) => {
  const all = talkOf(id)
  const at = all.findIndex((x) => x.id === item.id)
  if (at < 0) all.push(item)
  else all[at] = item
  for (const s of fake.agentStreams)
    if (s.sessionId === id && !s.closed) s.sink.onBatch({ items: [item], removed: [], working: working.has(id) })
}
/** Uploaded images. They are read again from the chat. */
const uploads = new Map<string, Buffer>()
/** Waiting messages. When the current work ends, they are sent from the front. */
const queues = new Map<string, QueuedCard[]>()
let queued = 0
const queueOf = (id: string): QueuedCard[] => {
  const q = queues.get(id) ?? []
  queues.set(id, q)
  return q
}
const tellQueue = (id: string) => {
  for (const s of fake.agentStreams)
    if (s.sessionId === id && !s.closed)
      s.sink.onBatch({
        items: [],
        removed: [],
        working: working.has(id),
        queue: { cards: [...queueOf(id)], paused: false },
      })
}
/** A message starting with 'slowly' takes 40 seconds. Meanwhile, waiting messages can be handled. */
const say = (id: string, text: string, images: string[] = []) => {
  const n = talkOf(id).length
  const names = images.map((p) => p.replace(/^\/store\/\d+-/, ''))
  push(
    id,
    withImages({ id: `said${n}`, revision: 1, kind: 'user', text, ...(names.length ? { files: names } : {}) }, images),
  )
  working.add(id)
  push(id, { id: `reply${n}`, revision: 1, kind: 'assistant', text: '**Checked**. ' })
  settle()
  setTimeout(
    () => {
      working.delete(id)
      push(id, { id: `reply${n}`, revision: 2, kind: 'assistant', text: `**Checked**. Received: ${text}` })
      settle()
      const next = queueOf(id).shift()
      if (!next) return
      tellQueue(id)
      say(id, next.text)
    },
    text.startsWith('slowly') ? 40_000 : 4000,
  )
}
const MODELS: AgentModel[] = [
  {
    id: 'opus',
    label: 'Claude Opus',
    isDefault: true,
    defaultEffort: 'medium',
    efforts: ['low', 'medium', 'high'].map((value) => ({ value, label: value })),
  },
  { id: 'sonnet', label: 'Claude Sonnet', isDefault: false, efforts: [] },
]
const chosen = new Map<string, { model?: string; effort?: string; permissionMode?: string }>()
const optionsOf = (id: string) => {
  const now = chosen.get(id) ?? { model: 'opus', effort: 'medium', permissionMode: 'ask' }
  chosen.set(id, now)
  return now
}
/** A session with everything answered goes back to work. */
const settle = () => publish((s) => s)
/** Tests visuals in answers: color variables, a height changed by script, links, and an attempt to navigate elsewhere. */
const VISUALS: Record<string, string> = {
  'plan.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);background:var(--background);color:var(--foreground)">
<h3 style="margin:0 0 8px">Release order</h3>
<div style="display:flex;gap:8px">${['Build', 'Sign', 'Notarize', 'Publish'].map((x, i) => `<div style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)"><b style="color:var(--chart-${i + 1})">${i + 1}</b><br>${x}</div>`).join('')}</div>
<p><a href="https://example.com/release">Open release document</a> · <a href="javascript:location.href='https://example.com/moved'">Navigate away</a></p>
<button onclick="document.getElementById('more').hidden=false">Show more</button>
<div id="more" hidden style="height:300px;margin-top:8px;background:var(--muted);border-radius:var(--radius);padding:12px">Area added by script</div>
</body>`,
  'local.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);color:var(--foreground)">
<p>A visual with a local image. Scripts do not run.</p><p id="s">Script did not run</p>
<script>document.getElementById('s').textContent='Script ran (should be blocked)'</script>
<a href="https://example.com/allowed">Allowed link</a> · <a href="https://example.com/other">Link not allowed</a></body>`,
}
talkOf('assistant').push({
  id: 'a-visual',
  revision: 1,
  kind: 'assistant',
  parts: [
    { kind: 'text', text: 'I made a visual of the release order.' },
    { kind: 'visual', file: 'plan.html', title: 'Release order' },
    { kind: 'visual', file: 'local.html', title: 'Local image' },
    { kind: 'visual', file: 'gone.html', title: 'Missing visual' },
    { kind: 'visual', file: 'many.html', title: 'Too many visuals', over: true },
  ],
})

export const fake = fakeOrca({
  readAgentVisual: async (_c, _session, file) => {
    const html = VISUALS[file]
    if (!html) return { ok: false, reason: 'missing' }
    const isolated = file === 'local.html'
    return { ok: true, html, isolated, links: isolated ? ['https://example.com/allowed'] : [] }
  },
  createAgentSession: async (
    _c: unknown,
    a: { text: string; worktreeId: string; agent: string; model?: string; effort?: string; permissionMode?: string },
  ) => {
    const sessionId = nextSession || `new-${++opened}`
    // Make the values chosen at the start show in the chat settings.
    const model = a.model ?? 'opus'
    chosen.set(sessionId, {
      model,
      effort: a.effort ?? MODELS.find((m) => m.id === model)?.defaultEffort ?? '',
      permissionMode: a.permissionMode ?? 'ask',
    })
    if (!nextSession) {
      started.push({
        sessionId,
        worktreeId: a.worktreeId,
        agent: a.agent,
        title: a.text.split('\n').at(-1)!.slice(0, 40),
      })
      talkOf(sessionId).push({ id: 'u0', revision: 1, kind: 'user', text: a.text })
      setTimeout(() => settle(), 50)
    }
    return { sessionId, fence: 1 } as never
  },
  // When starting with files attached, make an empty chat first and then send the first message.
  createEmptyAgentSession: async (
    _c: unknown,
    a: {
      sessionId: string
      worktreeId: string
      agent: string
      model?: string
      effort?: string
      permissionMode?: string
    },
  ) => {
    const model = a.model ?? 'opus'
    chosen.set(a.sessionId, {
      model,
      effort: a.effort ?? MODELS.find((m) => m.id === model)?.defaultEffort ?? '',
      permissionMode: a.permissionMode ?? 'ask',
    })
    started.push({
      sessionId: a.sessionId,
      worktreeId: a.worktreeId,
      agent: a.agent,
      title: 'Task handed over with files',
    })
    setTimeout(() => settle(), 50)
  },
  openAgentStream: async (_c, sessionId, sink) => {
    const s = { sessionId, sink, closed: false }
    fake.agentStreams.push(s)
    setTimeout(
      () =>
        sink.onPage({
          items: [...talkOf(sessionId)],
          fence: 1,
          working: working.has(sessionId),
          queue: { cards: [...queueOf(sessionId)], paused: false },
        } as never),
      150,
    )
    return { close: () => (s.closed = true) } as never
  },
  attachAgentFiles: async (_c, a) => {
    // Keep images so they can be read again; keep only the names of the rest.
    const images: string[] = []
    const others: string[] = []
    for (const f of a.files) {
      if (!/\.(png|jpe?g|gif|webp|heic)$/i.test(f.name)) {
        others.push(f.name)
        continue
      }
      const path = `/store/${uploads.size}-${f.name}`
      uploads.set(path, f.bytes)
      images.push(path)
    }
    console.log(`attached to ${a.sessionId}: ${images.length} images, ${others.length} files`)
    return { text: [a.text, ...others.map((n) => `[${n}]`)].filter(Boolean).join('\n'), images }
  },
  readChatImage: async (_c, _worktree, path) => {
    const bytes = uploads.get(path)
    if (!bytes) return { ok: false }
    const type = /\.png$/i.test(path) ? 'image/png' : /\.gif$/i.test(path) ? 'image/gif' : 'image/jpeg'
    return { ok: true, mimeType: type, data: bytes.toString('base64') }
  },
  sendAgentMessage: async (_c, id, _f, text, images, how) => {
    if (mute) return silent()
    // Hold messages that arrive while working.
    if (working.has(id) && how?.queue) {
      queueOf(id).push({
        id: `q${++queued}`,
        text,
        version: '1',
        state: 'waiting',
        held: false,
        editable: true,
        tail: '',
      })
      tellQueue(id)
    } else say(id, text, images)
    return { fence: 1 } as never
  },
  changeQueue: async (_c, id, _f, a) => {
    if (mute) return silent()
    const q = queueOf(id)
    if (a.op === 'resume') return
    const at = q.findIndex((m) => m.id === a.messageId)
    if (at < 0) throw new QueuedGone()
    const card = q[at]!
    if (a.op === 'edit') {
      if (a.version !== card.version) throw new QueuedChanged()
      q[at] = { ...card, text: a.text, version: String(Number(card.version) + 1) }
    } else if (a.op === 'move') {
      const anchor = q.findIndex((m) => m.id === a.anchorId)
      if (anchor < 0) throw new QueuedChanged()
      q.splice(at, 1)
      q.splice(q.findIndex((m) => m.id === a.anchorId) + (a.side === 'after' ? 1 : 0), 0, card)
    } else {
      q.splice(at, 1)
      if (a.op === 'send') say(id, card.text)
    }
    tellQueue(id)
  },
  agentOptions: async (_c, id) => ({ models: MODELS, current: optionsOf(id) }),
  agentModelCatalog: async () => MODELS,
  setAgentOption: async (_c, id, _f, key, value) => {
    if (mute) return silent()
    console.log(`setting ${id} ${key} → ${value}`)
    const now = optionsOf(id)
    now[key] = value
    // Changing the model returns the reasoning effort to that model's default.
    if (key === 'model') now.effort = MODELS.find((m) => m.id === value)?.defaultEffort ?? ''
    if (!now.effort) delete now.effort
  },
  stopAgent: async (_c, id) => {
    working.delete(id)
    push(id, { id: `t${talkOf(id).length}`, revision: 1, kind: 'turn', label: 'interrupted' })
    settle()
    return undefined as never
  },
  respondApproval: async (_c, id, _f, a) => {
    if (mute) return silent()
    const item = talkOf(id).find((x) => x.id === a.itemId)!
    console.log(`approval ${id}/${a.itemId} → ${a.optionId}`)
    push(id, {
      ...item,
      revision: item.revision + 1,
      approval: { ...item.approval!, state: 'resolved', selected: a.optionId },
    })
    settle()
    return undefined as never
  },
  respondQuestion: async (_c, id, _f, a) => {
    if (mute) return silent()
    const item = talkOf(id).find((x) => x.id === a.itemId)!
    console.log(`answer ${id}/${a.itemId} → ${JSON.stringify(a.answers)}`)
    push(id, { ...item, revision: item.revision + 1, ask: { ...item.ask!, state: 'resolved', answers: a.answers } })
    settle()
    return undefined as never
  },
})

/** Needs an answer if any item is waiting; in progress if working. */
const statusOf = (s: AgentSummary) =>
  talkOf(s.sessionId).some(isPendingAsk) ? 'attention' : working.has(s.sessionId) ? 'working' : 'idle'
export const publish = (change: (s: AgentSummary) => AgentSummary = (s) => s) => {
  const all = sessions(Date.now())
  for (const name of NAMES)
    fake.statusSubs
      .findLast((s) => s.hostId === ids[name] && !s.closed)
      ?.sink.onSnapshot(
        [
          ...all[name]!,
          ...started
            .filter(
              (s) => trees[name]!.some((r) => r.worktrees.some((w) => w.id === s.worktreeId)) && name === 'laptop',
            )
            .map((s) => ({ ...s, hostId: name, status: 'idle' as const, updatedAt: Date.now() })),
        ].map((s) => change({ ...s, hostId: ids[name]!, status: statusOf(s) })),
      )
}

export const agentActions = {
  need: () => publish((s) => (s.sessionId === 'release' ? { ...s, status: 'attention', lastMessage: 'Push it?' } : s)),
  calm: () => publish((s) => (s.status === 'attention' ? { ...s, status: 'idle' } : s)),
  /** Puts two approvals in a row on the release session. */
  ask: () => {
    const n = talkOf('release').length
    push('release', approvalItem(`p${n}`, 'git push origin release', 'git push origin docs/release-0.3.1-result'))
    push('release', approvalItem(`q${n}`, 'rm -rf dist', 'rm -rf dist && pnpm build'))
    settle()
  },
  mute: () => ({ mute: (mute = !mute) }),
}
