// Mobile simulator fixtures use a disposable Pitter profile, project, and local providers.
// Run: pnpm --filter @pitter/mobile fake-server
// Control: curl -X POST http://127.0.0.1:47990/<code|revoke|need|calm|cut|join|ask|mute|viewonly|pushfail|pushok|conflict|flow|dmask|dmflow|approve|browse|handoff|login|keep|mytab|mypopup|myblock|sshsend|sshpause|sshedit|sshdrop|sshrekey>
// To run it alongside another test server, change the ports with FAKE_APP_PORT and FAKE_CONTROL_PORT.
// Channels are answered in front of the app port. Channel progress and replies follow the protocol examples.
// Allowing one approval brings the next right away (to check double taps).
import { randomUUID } from 'node:crypto'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs'
import { text as read } from 'node:stream/consumers'
import { mockPrompt } from '@pitter/app-core/mock-prompt'
import { createServer, request, type IncomingMessage } from 'node:http'
import { connect as connectTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AwakeSetting,
  HostSummary,
  TreeRepo,
  DeviceSummary,
  TeamsSnapshot,
  WorkflowsSnapshot,
} from '@pitter/protocol'
import { mobileServer, terminalBundle, seedLaptop } from '../../../packages/server/test/mobile-fixtures.js'
import { members, teams, tickets } from '../test/fixture.js'
import { seedAgents, localProviders } from './fake-agents.mjs'
import { sampleChannels } from './fake-channels.mjs'
import { startScreenDaemon, toggleViewOnly } from './fake-screens.mjs'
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
type Shell = { child: ChildProcess; size: Size; tty?: string }
type Size = { cols: number; rows: number }
const shells = new Map<string, Shell>()
const startPitterServer = await mobileServer(new URL('./fake-screens.mts', import.meta.url))
const base = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-mobile-')))
const shellHome = join(base, 'home')
mkdirSync(shellHome)
const dataDir = join(base, 'profile')
mkdirSync(dataDir)
seedLaptop(dataDir)
const fileRoot = join(base, 'pitter')
sampleFiles(fileRoot)
const { paths, failPush, makeConflict } = sampleGit(fileRoot)
console.log('test files: ' + fileRoot)

const resize = (s: Shell, size: Size) => {
  s.size = size
  if (s.tty) execFile('stty', ['-f', s.tty, 'cols', String(size.cols), 'rows', String(size.rows)], () => undefined)
}
const shell = (id: string): Shell => {
  const old = shells.get(id)
  if (old) return old
  const env = { HOME: shellHome, PATH: process.env.PATH, TERM: 'xterm-256color', LANG: 'ko_KR.UTF-8', PS1: '%1~ %# ' }
  const child = spawn('python3', ['-c', 'import pty; pty.spawn(["/bin/zsh", "-f"])'], { cwd: shellHome, env })
  const s: Shell = { child, size: { cols: 80, rows: 24 } }
  shells.set(id, s)
  child.on('exit', () => shells.delete(id))
  setTimeout(() => {
    execFile('sh', ['-c', `ps -o tty= -p $(pgrep -P ${child.pid})`], (_e, out) => {
      if (!out.trim()) return
      s.tty = `/dev/${out.trim()}`
      resize(s, s.size)
    })
  }, 300)
  return s
}
// Imitates the keep-awake that the desktop app passes in. It does not check whether agents are working.
let awakeNow: AwakeSetting = { mode: 'agents', screen: false }
process.env.TMPDIR = base
const chrome = process.env.FAKE_BROWSER === '0' ? undefined : await realBrowser()
process.env.HOME = shellHome
process.env.ZDOTDIR = shellHome
const site = await samplePages()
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
  localProviders,
  daemonFile: terminalBundle(),
  botsDir: join(dataDir, 'bots'),
  browsersHome: shellHome,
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
const remote = await call<{ port: number }>('PATCH', '/remote', { enabled: true })
if (remote.port !== INNER_PORT) throw Error('Test server port is already in use.')
await seedKnowledge(call, async (name, bytes) => {
  const r = await fetch(`${server.url}/api/v1/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: new Uint8Array(bytes),
  })
  return ((await r.json()) as { id: string }).id
})

let sshShells = 0
const ssh = await seedConnections(call, (stream, size) => {
  const s = shell(`ssh${++sshShells}`)
  resize(s, size)
  s.child.stdout?.pipe(stream, { end: false })
  s.child.on('exit', () => {
    stream.exit(0)
    stream.end()
  })
  stream.on('data', (d: Buffer) => s.child.stdin?.write(d))
  stream.on('close', () => s.child.kill())
  return (cols, rows) => resize(s, { cols, rows })
})

for (const root of Object.values(paths)) await server.openLocalProject?.(root)
const host = (await call<HostSummary[]>('GET', '/hosts')).find((h) => h.isLocal)
if (!host) throw Error('No local test host')
const hostId = host.id
const tree = await call<TreeRepo[]>('GET', '/hosts/' + hostId + '/tree')
const worktrees: Record<string, string> = {}
for (const [id, path] of Object.entries(paths)) {
  const wt = tree.flatMap((r) => r.worktrees).find((w) => w.rootPath === path)
  if (!wt) throw Error('Missing test folder: ' + id)
  worktrees[id] = wt.id
}
const screenDaemon = await startScreenDaemon()
await call('POST', '/hosts/daemon', { name: 'Work PC', code: screenDaemon.codeText() })
const bindings = new Map<string, string>()
const made = new Map<string, string>()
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
  made.set(m.id, id)
  if (m.session) bindings.set(m.session.sessionId, id)
}
const { ticket } = await call<{ ticket: string }>('POST', '/ws-ticket')
const agents = await seedAgents(server.url, ticket, hostId, worktrees, bindings)
const people = (await call<TeamsSnapshot>('GET', '/teams')).members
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

const channels = sampleChannels(hostId, worktrees, agents.sessionIds, made, people, squads)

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
  const browserAgents = server.browserAgents
  lastSpace = browserAgents.create({ name: 'Check order', me: agents.sessionIds.release! }).id
  const run = browserAgents.start(lastSpace)
  await browserAgents.act(run.id, { open: site })
  await browserAgents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  run.end()
  return { space: lastSpace, site }
}

const cliToken = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')).token
const terminal = async (path: string, body: object) => {
  const response = await fetch(server.url + '/cli/v1/terminals' + path, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + cliToken, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw Error('Terminal fixture failed: ' + (await response.text()))
  return response.json()
}
const { made: initial } = await terminal('', {
  requestId: randomUUID(),
  worktreeId: worktrees.release,
  host: hostId,
  retry: false,
})
if (!initial?.id) throw Error('Failed to create a test terminal')
let closing = false
async function close() {
  if (closing) return
  closing = true
  agents.close()
  for (const s of shells.values()) s.child.kill()
  await terminal('/' + encodeURIComponent(initial.id) + '/close', {}).catch(console.warn)
  await server.close()
  await screenDaemon.stop()
  ssh.dispose()
  rmSync(base, { force: true, recursive: true, maxRetries: 3 })
}
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void close().then(() => process.exit(0)))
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
    ...agents.actions,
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
    ...ssh.actions,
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
      // The app turns a refusal into plain words, so keep the reason here. Small messages arrive in one piece.
      inner.on('data', (data: Buffer) => {
        for (const [refusal] of String(data).matchAll(/\{"v":1,"type":"error"[^}]*\}/g)) console.log('refused', refusal)
      })
    })
    inner.on('error', () => socket.destroy())
    socket.on('error', () => inner.destroy())
  })
  .listen(APP_PORT, '127.0.0.1')
console.log(`app port ${APP_PORT}, control port ${CONTROL_PORT}`)
