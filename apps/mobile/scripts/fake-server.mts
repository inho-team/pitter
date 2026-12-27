// The test server the app connects to when viewed in a simulator. Attaches a fake orca to the real pitter server code. It does not touch the real orca or its settings.
// Run: pnpm --filter @pitter/mobile fake-server
// Control: curl -X POST http://127.0.0.1:47990/<code|revoke|need|calm|cut|join|ask|mute|viewonly|pushfail|pushok|conflict|flow|dmask|dmflow|approve|browse|handoff|login|keep|mytab|mypopup|myblock|sshsend|sshpause|sshedit|sshdrop|sshrekey>
// To run it alongside another test server, change the ports with FAKE_APP_PORT and FAKE_CONTROL_PORT.
// Channels are answered in front of the app port. The fake orca has no chat for a Bot to answer in, so progress and answers follow a fixed script (the rules come from protocol).
// Allowing one approval brings the next right away (to check double taps).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { text as read } from 'node:stream/consumers'
import { mockPrompt } from '@pitter/app-core/mock-prompt'
import { createServer, request, type IncomingMessage } from 'node:http'
import { connect as connectTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AwakeSetting, DeviceSummary, Member, TeamsSnapshot, WorkflowsSnapshot } from '@pitter/protocol'
import type { TerminalStreamSink } from '@pitter/orca-client'
import type { OrcaDeps } from '../../../packages/server/src/orca/orca-deps.js'
import WebSocket from 'ws'
import { startPitterServer } from '../../../packages/server/src/index.js'
import { SAFE_WRITE_CAPABILITY } from '../../../packages/orca-client/src/files.js'
import { members, teams, tickets, trees } from '../test/fixture.js'
import { agentActions, fake, ids, NAMES, publish, setNextSession } from './fake-agents.mjs'
import { sampleChannels } from './fake-channels.mjs'
import { attachSimulator, startScreenDaemon, toggleViewOnly } from './fake-screens.mjs'
import { realBrowser, samplePages } from './fake-browser.mjs'
import { fakeCalendar } from './fake-calendar.mjs'
import { fakeSecrets, seedConnections } from './fake-connections.mjs'
import { fakeKnowledge, seedKnowledge } from './fake-knowledge.mjs'
import { fakePushKeys, pushToSimulator } from './fake-push.mjs'
import { sampleFiles } from './fake-files.mjs'
import { sampleGit } from './fake-git.mjs'

// A TLS front end must match the phone's signed origin, including its port.
const tlsPort = process.env.FAKE_TLS_PORT
const APP_PORT = Number(process.env.FAKE_APP_PORT ?? 47991)
const CONTROL_PORT = Number(process.env.FAKE_CONTROL_PORT ?? 47990)
/** The port the real server listens on. The app comes in through the front end on APP_PORT. */
const INNER_PORT = APP_PORT + 100
const TOKEN = 'fake-server'

/** Opens a real shell for each terminal. Python makes the pty. Settings in the real home folder are not read. */
type Shell = { child: ChildProcess; past: string; sinks: Set<TerminalStreamSink>; size: Size; tty?: string }
type Size = { cols: number; rows: number }
const shells = new Map<string, Shell>()
const shellHome = mkdtempSync(join(tmpdir(), 'pitter-shell-'))
const resize = (s: Shell, size: Size) => {
  s.size = size
  if (s.tty) execFile('stty', ['-f', s.tty, 'cols', String(size.cols), 'rows', String(size.rows)], () => undefined)
}
const shell = (id: string): Shell => {
  const old = shells.get(id)
  if (old) return old
  const env = { HOME: shellHome, PATH: process.env.PATH, TERM: 'xterm-256color', LANG: 'ko_KR.UTF-8', PS1: '%1~ %# ' }
  const child = spawn('python3', ['-c', 'import pty; pty.spawn(["/bin/zsh", "-f"])'], { cwd: shellHome, env })
  const s: Shell = { child, past: '', sinks: new Set(), size: { cols: 80, rows: 24 } }
  shells.set(id, s)
  const text = new TextDecoder()
  child.stdout.on('data', (d: Buffer) => {
    const data = text.decode(d, { stream: true })
    s.past = (s.past + data).slice(-200_000)
    for (const sink of s.sinks) sink.onData(data)
  })
  child.on('exit', () => {
    shells.delete(id)
    for (const sink of s.sinks) sink.onEnd({ reason: 'end' })
  })
  setTimeout(() => {
    execFile('sh', ['-c', `ps -o tty= -p $(pgrep -P ${child.pid})`], (_e, out) => {
      if (!out.trim()) return
      s.tty = `/dev/${out.trim()}`
      resize(s, s.size)
    })
  }, 300)
  return s
}
let nextTerminal = 0
const extra: { handle: string; worktreeId: string; title: string; live: true }[] = []
Object.assign(fake.deps, {
  openTerminalStream: async (_c, handle, opts, sink) => {
    const s = shell(handle)
    s.sinks.add(sink)
    setTimeout(() => sink.onSnapshot({ serialized: s.past, cols: opts.cols, rows: opts.rows }), 100)
    return { close: () => s.sinks.delete(sink) } as never
  },
  sendInput: async (_c, handle, data) => {
    console.log(`input ${handle} ${JSON.stringify(data)}`)
    shell(handle).child.stdin!.write(data)
  },
  resizeForClient: async (_c, handle, _id, size) => {
    const s = shell(handle)
    if (size !== 'restore') resize(s, size)
    return { mode: size === 'restore' ? 'desktop-fit' : 'mobile-fit', ...s.size } as never
  },
  createTerminal: async (_c, worktreeId) => {
    const handle = `new-terminal-${++nextTerminal}`
    extra.push({ handle, worktreeId, title: `zsh ${nextTerminal}`, live: true })
    return { handle }
  },
  closeTerminal: async (_c, handle) => {
    extra.splice(0, extra.length, ...extra.filter((x) => x.handle !== handle))
    shells.get(handle)?.child.kill()
  },
} satisfies Partial<OrcaDeps>)

// Tell devices apart by the address they connect from.
fake.deps.pairFromCode = async (code) => ({
  connection: { endpoint: `ws://${code.split('?')[1]}` } as never,
  status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
})
const nameOf = (conn: { endpoint: string }) => NAMES.find((n) => conn.endpoint === `ws://${n}`)!
fake.deps.listRepos = async (conn) =>
  trees[nameOf(conn)]!.map((r) => ({ id: r.id, name: r.name, path: `/p/${r.name}`, hidden: false }))
fake.deps.listWorktrees = async (conn) => ({
  truncated: false,
  worktrees: trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.map((w) => ({ id: w.id, repoId: r.id, branch: w.branch, path: `/p/${w.id}`, isMain: w.isMain })),
  ),
})
// Make created and deleted worktrees show in the list.
fake.deps.createWorktree = async (conn, a) => {
  const repo = trees[nameOf(conn)]!.find((r) => r.id === a.repoId)!
  const had = repo.worktrees.some((w) => w.id === a.name)
  if (!had) repo.worktrees.push({ id: a.name, branch: a.name, isMain: false, displayName: a.name, terminals: [] })
  return { id: a.name, branch: a.name, path: `/p/${a.name}`, setupSkipped: false, baseChanged: false }
}
fake.deps.removeWorktree = async (conn, a) => {
  for (const r of trees[nameOf(conn)]!) r.worktrees = r.worktrees.filter((w) => w.id !== a.worktreeId)
  return { state: 'removed', branch: a.deleteBranch ? 'deleted' : 'kept', scriptSkipped: false }
}
fake.deps.listTerminals = async (conn) => [
  ...trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.flatMap((w) =>
      w.terminals.map((x) => ({ handle: x.id, worktreeId: w.id, title: x.title, live: true })),
    ),
  ),
  ...(nameOf(conn) === 'laptop' ? extra : []),
]

// Every worktree shows the same test files.
const { root: fileRoot, ...diskFiles } = sampleFiles()
Object.assign(fake.deps.files, diskFiles)
console.log(`test files: ${fileRoot}`)
// Turn that folder into a repository and answer changes and commits with real git.
const { failPush, makeConflict, ...diskGit } = sampleGit(fileRoot)
// The app can edit files only if this looks like an orca that knows conditional saves.
const connect = fake.deps.hostConnection
fake.deps.hostConnection = (...args) => {
  const conn = connect(...args)
  const start = conn.start.bind(conn)
  conn.start = () => {
    start()
    if (conn.state.kind === 'connected')
      conn.state.capabilities = [
        SAFE_WRITE_CAPABILITY,
        'agent-session.queued-messages.v2',
        'agent-session.queued-message-edit.v1',
        'agent-session.queued-message-reorder.v1',
        'agent-session.permission-modes.v1',
        'agent-session.attachments.v1',
      ]
  }
  return conn
}
fake.deps.localPairingCode = async () => 'orca://pair?laptop'
Object.assign(fake.deps.git, diskGit)

await attachSimulator(fake.deps)
// A new worktree whose name starts with clean has no changes, so it can be deleted from the phone.
fake.deps.git.status = async (conn, worktreeId) => {
  const real = await diskGit.status(conn, worktreeId)
  return worktreeId.startsWith('clean') ? { ...real, branch: worktreeId, changes: [] } : real
}

// Imitates the keep-awake that the desktop app passes in. It does not check whether agents are working.
let awakeNow: AwakeSetting = { mode: 'agents', screen: false }
const chrome = await realBrowser()
const site = await samplePages()
const dataDir = mkdtempSync(join(tmpdir(), 'pitter-fake-'))
fakePushKeys(dataDir)
const server = await startPitterServer({
  ...(chrome ? { browser: chrome } : {}),
  awake: {
    get: () => ({ ...awakeNow, active: awakeNow.mode === 'on' }),
    set: (s) => ((awakeNow = s), { ...s, active: s.mode === 'on' }),
  },
  dataDir,
  pushApns: pushToSimulator,
  sessionToken: TOKEN,
  port: 0,
  externalPort: INNER_PORT,
  externalProxyOrigin: tlsPort ? `https://127.0.0.1:${Number(tlsPort)}` : `http://127.0.0.1:${APP_PORT}`,
  cloudflarePort: 0,
  cliPort: 0,
  tailscale: null,
  orca: fake.deps,
  calendar: fakeCalendar(),
  knowledge: fakeKnowledge(dataDir),
  secrets: fakeSecrets,
})
const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${server.url}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return (await r.json()) as T
}
await call('PATCH', '/remote', { enabled: true })
await seedKnowledge(call, async (name, bytes) => {
  const r = await fetch(`${server.url}/api/v1/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: bytes,
  })
  return ((await r.json()) as { id: string }).id
})

let sshShells = 0
const ssh = await seedConnections(call, (stream, size) => {
  const s = shell(`ssh${++sshShells}`)
  resize(s, size)
  const sink: TerminalStreamSink = {
    onSnapshot: () => undefined,
    onData: (d) => void stream.write(d),
    onEnd: () => (stream.exit(0), stream.end()),
  }
  s.sinks.add(sink)
  stream.on('data', (d: Buffer) => s.child.stdin?.write(d))
  stream.on('close', () => (s.sinks.delete(sink), s.child.kill()))
  return (cols, rows) => resize(s, { cols, rows })
})

for (const [name, label] of [
  ['laptop', 'Laptop'],
  ['pc', 'Work PC'],
])
  // The laptop is this computer, where Pitter runs. Chats of browser spaces are looked up only on this computer.
  ids[name!] = (
    name === 'laptop'
      ? await call<{ id: string }>('POST', '/hosts/local', { name: label })
      : await call<{ id: string }>('POST', '/hosts', { name: label, pairingCode: `orca://pair?${name}` })
  ).id

const screenDaemon = await startScreenDaemon()
await call('PUT', `/hosts/${ids.pc}/daemon`, { code: screenDaemon.codeText() })

/** Creates team members and binds them to sessions. Binding goes over WebSocket, as the screens do. */
const { ticket } = await call<{ ticket: string }>('POST', '/ws-ticket')
const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/ws?ticket=${ticket}`)
await new Promise((r) => ws.once('open', r))
const made = new Map<string, string>()
let people: Member[] = []
/** Teams that can be called with @ in a channel. */
let squads: TeamsSnapshot['teams'] = []
for (const m of members) {
  // The reply to a create is the full list of teams and members.
  const all = await call<TeamsSnapshot>('POST', '/members', {
    name: m.name,
    engine: m.engine,
    color: m.color,
    role: m.role,
  })
  const id = all.members.find((x) => x.name === m.name)!.id
  people = all.members
  made.set(m.id, id)
  if (!m.session) continue
  setNextSession(m.session.sessionId)
  const done = new Promise((r) => ws.on('message', (d) => String(d).includes('agent.created') && r(undefined)))
  const { hostId, worktreeId } = m.session
  ws.send(
    JSON.stringify({
      v: 1,
      type: 'agent.create',
      reqId: m.id,
      hostId: ids[hostId],
      worktreeId,
      agent: 'claude',
      text: 'Start',
      memberId: id,
    }),
  )
  await done
}
for (const x of teams) {
  const all = await call<TeamsSnapshot>('POST', '/teams', { name: x.name, color: x.color })
  const team = all.teams.find((v) => v.name === x.name)!
  const now = await call<TeamsSnapshot>('PATCH', `/teams/${team.id}`, {
    memberIds: x.memberIds.map((id) => made.get(id)),
    leadId: made.get(x.leadId!),
  })
  squads = now.teams
}
for (const x of tickets)
  await call('POST', '/tickets', {
    title: x.title,
    status: x.status,
    assigneeId: x.assigneeId ? made.get(x.assigneeId) : null,
  })

setNextSession('')
publish()

const channels = sampleChannels(ids, made, people, squads)

/** Creates and runs a workflow that stops at a human check. The runner is the real server's. */
const approve = async () => {
  const owner = [...made.values()][0]
  const name = 'Deploy approval'
  const step = (id: string, kind: string, title: string, config = {}) => ({
    id,
    kind,
    title,
    sub: '',
    x: 0,
    y: 0,
    config,
  })
  const all = await call<WorkflowsSnapshot>('GET', '/workflows')
  const w =
    all.workflows.find((x) => x.name === name) ??
    (
      await call<WorkflowsSnapshot>('POST', '/workflows/ensure', {
        scope: 'member',
        ownerId: owner,
        process: {
          name,
          nodes: [
            step('n1', 'trigger.manual', 'Manual start'),
            step('n2', 'human.check', 'Confirm deploy', { prompt: 'Deploy 0.3.1?' }),
            step('n3', 'human.ask', 'Choose audience', {
              prompt: 'Who gets it first?',
              options: ['Internal', 'Everyone'],
            }),
            step('n4', 'action.notify', 'Notify phone', { text: 'The deploy has started' }),
            step('n5', 'action.notify', 'Report why it stopped', { text: 'The deploy was stopped' }),
          ],
          edges: [
            { id: 'e1', from: 'n1', to: 'n2' },
            { id: 'e2', from: 'n2', to: 'n3', label: 'Approve' },
            { id: 'e3', from: 'n2', to: 'n5', label: 'Reject' },
            { id: 'e4', from: 'n3', to: 'n4' },
          ],
        },
      })
    ).workflows.find((x) => x.name === name)!
  await call('POST', `/workflows/${w.id}/run`)
  return { workflow: w.id }
}

let lastSpace = ''
const space = () => {
  if (!lastSpace) throw new Error('Call browse first')
  return lastSpace
}
const lentTab = () => {
  const page = server.browser.snapshot().pages.find((p) => p.remote)
  if (!page) throw new Error('Bring over my tab on the phone first')
  return page.id
}
const browse = async () => {
  if (!chrome) throw new Error('chrome-headless-shell is missing. Run npx playwright install chromium-headless-shell')
  const agents = server.browserAgents
  lastSpace = agents.create({ name: 'Check order', me: 'release' }).id
  const run = agents.start(lastSpace)
  await agents.act(run.id, { open: site })
  await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  run.end()
  return { space: lastSpace, site }
}

// Actions are chosen by a name from the address, so use a Map to allow only the fixed ones.
const actions = new Map<string, () => unknown>(
  Object.entries({
    code: () => call('POST', '/remote/code'),
    revoke: async () => {
      const list = await call<DeviceSummary[]>('GET', '/devices')
      for (const d of list) await call('DELETE', `/devices/${d.id}`)
      return { revoked: list.length }
    },
    devices: () => call('GET', '/devices'),
    // The PIN for testing the admin lock. Use nopin to remove it.
    pin: () => call('PUT', '/admin-lock/pin', { pin: '246810' }),
    nopin: () => call('DELETE', '/admin-lock/pin'),
    ...agentActions,
    /** Makes screens view only, or undoes it. Takes effect when the screen is reopened. */
    viewonly: toggleViewOnly,
    /** Makes push get refused, or undoes it. */
    pushfail: () => failPush(true),
    pushok: () => failPush(false),
    /** Creates a state where a merge has stopped on conflicts. */
    conflict: () => makeConflict(),
    ...channels.actions,
    /** Creates one workflow run to approve on the phone. */
    approve,
    /** An agent opens a browser space and works on the test page. */
    browse: () => browse(),
    /** The agent in the last space asks for a takeover or a sign-in. */
    handoff: () => server.browserAgents.handoff(space(), 'Please do the identity check on the payment screen for me.'),
    login: () => server.browserAgents.login(space(), 'example.com'),
    /** The agent finishes and leaves the page behind. */
    keep: () => server.browserAgents.keep(space()),
    /** Opens one of my tabs on the computer. On the phone it shows only after opening the admin lock (pin). */
    mytab: () => ({ id: server.browser.openMine(site).id }),
    /** A tab the phone is using opens a new window, or a new window gets blocked. */
    mypopup: () => chrome?.popup(lentTab(), `${site}next`),
    myblock: () => chrome?.block(lentTab(), 'https://ads.example/pop'),
    /** The test SSH server drops the connection or presents a different host key. */
    ...ssh,
    /** Closes and reopens the port the app connects to. */
    cut: () => call('PATCH', '/remote', { enabled: false }),
    join: () => call('PATCH', '/remote', { enabled: true }),
  }),
)
createServer((req: IncomingMessage, res) => {
  const act = actions.get((req.url ?? '').slice(1))
  if (typeof act !== 'function') return void res.writeHead(404).end()
  // Call it inside a promise so the server survives an action that throws right away.
  Promise.resolve()
    .then(act)
    .then(
      (v) => res.end(`${JSON.stringify(v ?? { ok: true })}\n`),
      (e: unknown) => res.writeHead(500).end(String(e)),
    )
}).listen(CONTROL_PORT, '127.0.0.1')

// Mock prompt refinement and channel conversations before forwarding other requests.
createServer(async (req, res) => {
  const url = req.url ?? ''
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (url.startsWith('/api/v1/templates/refine')) return json(200, mockPrompt(JSON.parse((await read(req)) || 'null')))
  if (!url.startsWith('/api/v1/channels') || url === '/api/v1/channels/skills') {
    const inner = request(
      { host: '127.0.0.1', port: INNER_PORT, path: url, method: req.method, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers)
        r.pipe(res)
      },
    )
    inner.on('error', () => {
      // A server that refuses an upload sends its reply first and closes the connection. Keep that reply and drop the rest of the body.
      req.unpipe(inner).resume()
      if (!res.headersSent) res.writeHead(502).end()
    })
    return void req.pipe(inner)
  }
  return channels.handle(req, url, json)
})
  .on('upgrade', (req, socket, head) => {
    const inner = connectTcp(INNER_PORT, '127.0.0.1', () => {
      const lines = Object.entries(req.headers).flatMap(([k, v]) => [v].flat().map((x) => `${k}: ${x}`))
      inner.write([`${req.method} ${req.url} HTTP/1.1`, ...lines, '', ''].join('\r\n'))
      inner.write(head)
      socket.pipe(inner).pipe(socket)
    })
    inner.on('error', () => socket.destroy())
    socket.on('error', () => inner.destroy())
  })
  .listen(APP_PORT, '127.0.0.1')
console.log(`app port ${APP_PORT}, control port ${CONTROL_PORT}`)
