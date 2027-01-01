import { createHash } from 'node:crypto'
import type {
  CliHostReport,
  CliTerminal,
  CliTerminalClosed,
  CliTerminalCreate,
  CliTerminalMade,
  CliTerminalRead,
  CliTerminalWait,
  CliTerminalSend,
  CliTaskStart,
} from '@pitter/protocol'
import * as z from 'zod'
import { bareTerminalId, isDaemonTerminal, isSshTerminal, TERMINAL_PREFIX } from '../shared/terminal-id.js'
import { waitForTerminal, readScreen, type Subscribe } from './cli-terminal-wait.js'
import { allow, type At, type CliCaller } from '../callers/cli-caller.js'
import { only, type CliLookup } from '../callers/cli-lookup.js'
import { LookupError } from '../shared/errors.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Terminals } from '../terminals/terminals.js'
import type { Store } from '../storage/store.js'

const MADE_MAX = 1000
const Request = z.object({ requestId: z.string() })
const Made = z.object({ requestId: z.string(), hostId: z.string(), handle: z.string(), digest: z.string() })
type Made = z.infer<typeof Made>

const digest = (q: CliTerminalCreate) =>
  createHash('sha256')
    .update(JSON.stringify([q.worktreeId, q.title ?? null, q.command ?? null, ...(q.agent ? [q.agent] : [])]))
    .digest('hex')

type NativeTerminals = Pick<Terminals, 'agents' | 'sessions' | 'open' | 'input' | 'close' | 'history' | 'drafts'>

/** Ownership is scoped to the device and the session id, and survives a restart. */
export class CliTerminals {
  private readonly creating = new Map<string, Promise<CliTerminalMade>>()
  // A title can include private text. It is never written to the request log.
  private readonly titles = new Map<string, string>()

  constructor(
    private readonly hosts: Pick<HostsService, 'summaries' | 'worktrees'>,
    private readonly lookup: Pick<CliLookup, 'readAll' | 'pick' | 'worktree'>,
    private readonly terminals: NativeTerminals,
    private readonly store: Store,
    private readonly log: (line: string) => void,
    private readonly observeOwned: (id: string, host: string | undefined, caller: CliCaller) => Subscribe,
  ) {}

  async list(q: {
    host?: string | undefined
    worktree?: string | undefined
  }): Promise<{ hosts: CliHostReport[]; terminals: CliTerminal[] }> {
    const made = new Map(this.made().map((m) => [m.hostId + '\0' + m.handle, m]))
    const { hosts, rows } = await this.lookup.readAll(this.lookup.pick(q.host), async (h) => {
      const sessions = await this.terminals.sessions(h.id)
      const trees = await this.hosts.worktrees(h.id).catch(() => ({ repos: [], worktrees: [] }))
      const rows = sessions.flatMap((s): CliTerminal[] => {
        const worktreeId = h.isLocal ? (s.worktreeId ?? '') : TERMINAL_PREFIX + s.cwd
        if (!s.alive || (q.worktree !== undefined && worktreeId !== q.worktree)) return []
        const w = trees.worktrees.find((x) => x.id === worktreeId)
        const id = TERMINAL_PREFIX + s.id
        const record = made.get(h.id + '\0' + id)
        return [
          {
            hostId: h.id,
            host: h.name,
            id,
            worktreeId,
            repo: trees.repos.find((r) => r.id === w?.repoId)?.name ?? null,
            workspace: w ? (w.displayName ?? w.branch) : null,
            title: (record && this.titles.get(record.requestId)) || s.title || null,
            program: s.foreground?.name,
            cwd: s.foreground?.cwd ?? s.lastCwd,
            resumable: !!s.resume,
            made: !!record,
            agent: s.agent || s.resume ? true : s.agentInputGuard ? null : false,
          },
        ]
      })
      return { rows, truncated: false }
    })
    return { hosts, terminals: rows }
  }

  taskAgent(hostId: string, handle: string, worktreeId: string | null, agent: string) {
    const owner = this.terminals.agents
    const pane = isDaemonTerminal(handle) && owner?.find(hostId, bareTerminalId(handle))
    if (
      !owner ||
      !pane ||
      pane.draft ||
      pane.binding.agent !== agent ||
      pane.binding.worktreeId !== worktreeId ||
      !this.hosts.summaries().some((h) => h.id === hostId && h.isLocal && h.state === 'connected')
    )
      throw new LookupError(400, 'Choose an idle agent in a Pitter terminal on this device.')
    this.checkMade({ hostId, host: hostId }, handle, 'Nothing was typed.')
    const { sessionId, incarnation } = pane.binding
    return { local: owner.local, binding: { handle, sessionId, incarnation } }
  }

  async checkTask(q: CliTaskStart, caller: CliCaller) {
    if (!caller.local || caller.external)
      throw new LookupError(403, 'Choose an idle agent in a Pitter terminal on this device.')
    const at = await this.target(q.terminal!, q.host, caller)
    this.checkMade(at, q.terminal!, 'Nothing was typed.')
    if (at.worktreeId !== q.worktreeId) throw new LookupError(400, 'Terminal worktree changed.')
    q.host = at.hostId
  }

  async create(q: CliTerminalCreate, caller: CliCaller): Promise<CliTerminalMade> {
    if (q.agent && (!caller.local || caller.external))
      throw new LookupError(403, 'Choose an idle agent in a Pitter terminal on this device.')
    const pending = this.creating.get(q.requestId)
    if (pending) await pending
    const known = this.made().find((m) => m.requestId === q.requestId)
    if (known) {
      if (known.digest !== digest(q))
        throw new LookupError(
          400,
          'Same request ID, but the worktree, title or command differs from the first time. No new terminal was created.',
        )
      const host = this.hosts.summaries().find((h) => h.id === known.hostId)
      if (!host) throw new LookupError(404, 'The device where this request created a terminal is no longer in Pitter.')
      allow(caller, { hostId: host.id, host: host.name })
      if (!known.handle) throw new LookupError(504, 'Creation could not be confirmed. Check the terminal list.')
      return { hostId: host.id, host: host.name, id: known.handle, requestId: q.requestId }
    }
    if (q.retry) throw new LookupError(404, 'No record of this request was found. Check the terminal list.')
    const work = this.createOnce(q, caller)
    this.creating.set(q.requestId, work)
    try {
      return await work
    } finally {
      this.creating.delete(q.requestId)
    }
  }

  private async project(q: CliTerminalCreate) {
    if (!q.worktreeId.startsWith(TERMINAL_PREFIX)) return this.lookup.worktree(q.worktreeId, q.host)
    const { rows } = await this.lookup.readAll(this.lookup.pick(q.host), async (h) => {
      const sessions = h.isLocal ? [] : await this.terminals.sessions(h.id)
      return {
        rows: sessions.some((s) => TERMINAL_PREFIX + s.cwd === q.worktreeId) ? [{ hostId: h.id, host: h.name }] : [],
        truncated: false,
      }
    })
    if (!rows.length) throw new LookupError(404, 'The project folder could not be found.')
    return only(rows, 'worktree')
  }

  private async createOnce(q: CliTerminalCreate, caller: CliCaller) {
    const { hostId, host } = await this.project(q)
    allow(caller, { hostId, host })
    const agents = this.terminals.agents
    if (q.agent && (!agents || !caller.local || caller.external || caller.hostId !== hostId || q.command))
      throw new LookupError(403, 'Choose an idle agent in a Pitter terminal on this device.')
    const record = { requestId: q.requestId, hostId, handle: '', digest: digest(q) }
    // Reserve the request before opening. A crash must never replay a shell command.
    this.remember(record)
    try {
      const id = q.agent
        ? await agents!.create(hostId, q.worktreeId, q.agent)
        : await this.terminals.open(hostId, q.worktreeId)
      this.remember({ ...record, handle: id })
      if (q.title) this.titles.set(q.requestId, q.title)
      if (q.command) await this.send(id, { host: hostId, text: q.command, enter: true, interrupt: false }, caller)
      return { hostId, host, id, requestId: q.requestId }
    } catch (e) {
      throw this.failed({ hostId, host }, e, 'Check the terminal list before trying again', 504)
    }
  }

  async read(
    id: string,
    q: { limit: number; screen: boolean; history?: boolean; host?: string | undefined },
    caller: CliCaller,
  ): Promise<CliTerminalRead> {
    if (q.history && q.screen) throw new LookupError(400, 'Choose either screen or history.')
    const { hostId, host } = await this.target(id, q.host, caller, q.history)
    try {
      const data = q.screen
        ? await readScreen(this.observeOwned(id, hostId, caller), q.limit)
        : await this.terminals.history(hostId, id, q.limit)
      return { hostId, host, id, ...data, screenUnavailable: false }
    } catch (e) {
      throw this.failed({ hostId, host }, e, 'Could not read the terminal')
    }
  }

  async wait(id: string, q: CliTerminalWait, caller: CliCaller, signal: AbortSignal) {
    const host = isSshTerminal(id) ? q.host : (await this.target(id, q.host, caller)).hostId
    return waitForTerminal(q, signal, this.observeOwned(id, host, caller))
  }

  async send(id: string, q: CliTerminalSend, caller: CliCaller, signal = new AbortController().signal) {
    const at = await this.target(id, q.host, caller)
    this.checkMade(at, id, 'Nothing was typed.')
    const data = q.interrupt ? '\x03' : (q.text ?? '') + (q.enter ? '\r' : '')
    return this.terminals.drafts.send(
      at.hostId,
      id,
      q.wait !== false,
      signal,
      () => this.guard(at, id, 'Nothing was typed.'),
      async () => {
        try {
          await this.terminals.input(at.hostId, id, data, 'cli')
        } catch (e) {
          throw this.failed(at, e, 'Typing failed. Check the terminal before trying again')
        }
      },
    )
  }

  async close(id: string, host: string | undefined, caller: CliCaller): Promise<CliTerminalClosed> {
    const at = await this.target(id, host, caller)
    await this.guard(at, id, 'It was not closed.')
    try {
      await this.terminals.close(at.hostId, id)
      return { hostId: at.hostId, host: at.host, id, stopped: true }
    } catch (e) {
      throw this.failed(at, e, 'Could not close it')
    }
  }

  private checkMade(at: At, id: string, refused: string) {
    if (!this.made().some((m) => m.hostId === at.hostId && m.handle === id))
      throw new LookupError(400, 'This terminal was not created with pitter terminal create. ' + refused)
  }

  private async guard(at: At, id: string, refused: string) {
    this.checkMade(at, id, refused)
    // Apply the same device deadline as the original lookup. A late answer must never trigger a write.
    const check = await this.lookup
      .readAll(this.lookup.pick(at.hostId), async (h) => ({
        rows: (await this.terminals.sessions(h.id)).filter((s) => s.id === bareTerminalId(id)),
        truncated: false,
      }))
      .catch(() => undefined)
    const session = check?.rows[0]
    if (!session?.alive || session.recoveryError || session.agentInputGuard)
      throw new LookupError(502, 'Could not check whether an agent is running there. ' + refused)
    if (session.agent || session.resume) throw new LookupError(400, 'An agent is running in this terminal. ' + refused)
  }

  private async target(id: string, host: string | undefined, caller: CliCaller, includeEnded = false) {
    if (!isDaemonTerminal(id)) throw new LookupError(404, 'No live terminal: ' + id)
    const { rows } = await this.lookup.readAll(this.lookup.pick(host), async (h) => {
      const sessions = await this.terminals.sessions(h.id)
      const session = sessions.find((s) => s.id === bareTerminalId(id) && (includeEnded || s.alive))
      return {
        rows: session
          ? [{ hostId: h.id, host: h.name, worktreeId: h.isLocal ? session.worktreeId : TERMINAL_PREFIX + session.cwd }]
          : [],
        truncated: false,
      }
    })
    if (!rows.length) throw new LookupError(404, 'No live terminal: ' + id)
    const at = only(rows, 'terminal')
    allow(caller, at)
    return at
  }

  private made() {
    return this.store.cliTerminals.list().flatMap((d) => {
      const r = Made.safeParse(d)
      return r.success ? [r.data] : []
    })
  }

  private remember(m: Made) {
    this.store.transaction(() => {
      this.store.cliTerminals.save(m.requestId, m, Date.now())
      const all = this.store.cliTerminals.list().flatMap((row) => {
        const parsed = Request.safeParse(row)
        return parsed.success ? [parsed.data] : []
      })
      for (const old of all.slice(0, Math.max(0, all.length - MADE_MAX))) {
        this.store.cliTerminals.delete(old.requestId)
        this.titles.delete(old.requestId)
      }
    })
  }

  private failed(at: At, e: unknown, what: string, status: 502 | 504 = 502) {
    this.log(`terminal command failed: ${at.hostId.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`)
    return new LookupError(status, `${at.host}: ${what}.`)
  }
}
