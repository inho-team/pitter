import { DEFAULT_ASSISTANT } from '@pitter/protocol'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { AgentModel, ClientMessage, ServerMessage } from '@pitter/protocol'
import type { LocalProvider, ProviderTurn } from '../../../packages/server/test/mobile-fixtures.js'
import { WebSocket } from '../../../packages/server/test/mobile-fixtures.js'
import { approvalItem, talks, sessions } from '../test/fixture.js'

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

const examples = Object.values(sessions()).flat()
const history = talks()
let mute = false
let release: ProviderTurn | undefined
const sessionIds: Record<string, string> = {}
const claimed = new Set<string>()
const ready = new Map(examples.map((s) => [s.sessionId, Promise.withResolvers<void>()]))
async function run(turn: ProviderTurn) {
  const { signal } = turn
  turn.connected(turn.providerId ?? turn.sessionId)
  turn.started(randomUUID())
  const seed =
    !turn.providerId &&
    examples.find(
      (s) =>
        !claimed.has(s.sessionId) && turn.text.includes(s.title === 'Pitter' ? 'What are you up to today?' : s.title),
    )
  if (seed) {
    const id = seed.sessionId
    claimed.add(id)
    const questions: Promise<unknown>[] = []
    for (const item of history[id]!) {
      if (item.ask && turn.question) questions.push(turn.question(item.id, item.ask.questions))
      else if (item.kind !== 'user') turn.item(item)
    }
    if (id === 'assistant' && turn.visualDir) {
      for (const [name, html] of Object.entries(VISUALS)) writeFileSync(join(turn.visualDir, name), html)
      turn.item({
        id: 'visuals',
        revision: 1,
        kind: 'assistant',
        text: [
          'I made a visual of the release order.',
          '::pitter-visual{file="plan.html" title="Release order"}',
          '::pitter-visual{file="local.html" title="Local image"}',
          '::pitter-visual{file="gone.html" title="Missing visual"}',
        ].join('\n'),
      })
    }
    ready.get(id)!.resolve()
    await Promise.all(questions)
    if (id !== 'release') return
  }
  if (seed || (turn.sessionId === sessionIds.release && turn.text === 'Review release changes')) {
    release = turn
    try {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    } finally {
      release = undefined
    }
    return
  }
  turn.item({ id: 'reply', revision: 1, kind: 'assistant', text: '**Checked**. ' })
  await wait(turn.text.startsWith('slowly') ? 40000 : 4000, undefined, { signal })
  while (mute) await wait(250, undefined, { signal })
  turn.item({ id: 'reply', revision: 2, kind: 'assistant', text: '**Checked**. Received: ' + turn.text })
}
export const localProviders: LocalProvider[] = ['claude', 'codex', 'antigravity'].map((id) => ({
  id,
  run,
  available: async () => true,
  models: async () =>
    id === DEFAULT_ASSISTANT.engine ? [{ ...MODELS[0]!, id: DEFAULT_ASSISTANT.model!, label: 'Codex' }] : MODELS,
}))

export async function seedAgents(
  url: string,
  ticket: string,
  hostId: string,
  worktrees: Record<string, string>,
  members: Map<string, string>,
) {
  const ws = new WebSocket(url.replace('http', 'ws') + '/api/v1/ws?ticket=' + ticket, { origin: url })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', resolve)
    ws.once('error', reject)
  })
  function send(message: ClientMessage) {
    ws.send(JSON.stringify(message))
  }
  async function create(reqId: string, message: ClientMessage) {
    const result = Promise.withResolvers<string>()
    const receive = (data: WebSocket.RawData) => {
      const frame: ServerMessage = JSON.parse(data.toString())
      if (frame.type === 'agent.created' && frame.reqId === reqId) result.resolve(frame.sessionId)
      if (frame.type === 'error' && frame.reqId === reqId) result.reject(Error(reqId + ': ' + frame.message))
    }
    ws.on('message', receive)
    const timer = setTimeout(() => result.reject(Error('Test chat did not start: ' + reqId)), 15000)
    try {
      send(message)
      return await result.promise
    } finally {
      clearTimeout(timer)
      ws.off('message', receive)
    }
  }
  for (const { sessionId: reqId, worktreeId, agent, title } of examples) {
    const memberId = members.get(reqId)
    sessionIds[reqId] = await create(
      reqId,
      reqId === 'assistant'
        ? { v: 1, type: 'agent.assistant', hostId, reqId, text: 'What are you up to today?' }
        : {
            v: 1,
            type: 'agent.create',
            hostId,
            reqId,
            worktreeId: worktrees[worktreeId]!,
            agent,
            text: title,
            ...(memberId ? { memberId } : {}),
          },
    )
  }
  for (const [name, r] of ready) {
    const timeout = setTimeout(() => r.reject(Error('Missing provider turn: ' + name)), 10000)
    try {
      await r.promise
    } finally {
      clearTimeout(timeout)
    }
  }
  const ref = { hostId, sessionId: sessionIds.release! }
  send({ v: 1, type: 'agent.attach', reqId: randomUUID(), ...ref })
  send({ v: 1, type: 'agent.attach', reqId: randomUUID(), hostId, sessionId: sessionIds.upload! })
  const ask = async (twice: boolean) => {
    if (!release) {
      send({ v: 1, type: 'agent.send', ...ref, text: 'Review release changes', reqId: randomUUID() })
      for (let i = 0; i < 100 && !release; i++) await wait(50)
    }
    const turn = release
    if (!turn) throw Error('The release chat is not running.')
    const approval = async (title: string, detail: string) => {
      const item = approvalItem(randomUUID(), title, detail)
      item.approval!.options = [
        { id: 'allow', label: 'Allow', intent: 'allow_once' },
        { id: 'deny', label: 'Deny', intent: 'reject_once' },
      ]
      return turn.approve(item)
    }
    void (async () => {
      await approval('git push origin release', 'git push origin docs/release-0.3.1-result')
      if (twice) await approval('rm -rf dist', 'rm -rf dist && pnpm build')
    })().catch((e) => {
      if (!turn.signal.aborted) console.warn(e)
    })
  }
  return {
    sessionIds,
    actions: {
      ask: () => ask(true),
      need: () => ask(false),
      calm: () => {
        for (const sessionId of [sessionIds.release!, sessionIds.upload!])
          send({ v: 1, type: 'agent.stop', hostId, sessionId })
      },
      mute: () => ({ mute: (mute = !mute) }),
    },
    close: () => ws.close(),
  }
}
