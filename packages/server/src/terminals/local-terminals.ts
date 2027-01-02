import { profileEnvironment, profileHome, profileUnavailable, type ProfileRef } from '../hosts/local-profile-files.js'
import { ResumeArgv, type ShellChoice, type TerminalCommand, type TerminalLaunch } from '@pitter/protocol'
import { setTimeout as delay } from 'node:timers/promises'
import { existsSync } from '../diagnostics/sync-fs.js'
import { dirname, join } from 'node:path'
import { launchProfile, windowsShells, posixShells, PTY_DRIVER, SessionManager } from '@pitter/daemon'
import type { DaemonStreamSink } from '../hosts/daemon-connection.js'
import { DaemonRequestFailed } from '../shared/errors.js'

export type LocalTerminalOptions = { dataDir: string; daemonFile: string; daemonNode: string }
/** unconfirmed: the agent was not ready or ended, and part of the message may have been typed. */
export type Delivery = 'delivered' | 'unconfirmed' | NonNullable<TerminalLaunch['reason']>
const unavailable = () => new DaemonRequestFailed('not_linked', 'Could not connect to the Pitter daemon')

export class LocalTerminals {
  private readonly dir: string
  private manager?: SessionManager
  private opening?: Promise<SessionManager>
  private closed = false
  private readonly viewers = new Set<DaemonStreamSink>()

  constructor(
    private opts: LocalTerminalOptions,
    private root: (id: string) => Promise<string>,
    private chatBusy: (agent: string, providerId: string) => boolean,
    private changed: () => void,
  ) {
    this.dir = join(opts.dataDir, 'terminals')
  }

  get state() {
    return 'connected' as const
  }
  get sessions() {
    return this.manager?.list() ?? []
  }

  async list(strict = false) {
    // Don't start a holder just to list a project that never had a terminal.
    if (!this.manager && (this.opening || existsSync(join(this.dir, 'sessions')))) {
      if (strict) await this.connect()
      else await this.connect().catch(() => undefined)
    }
    return this.sessions
  }

  private async connect() {
    if (this.closed) throw unavailable()
    if (this.manager) return this.manager
    const { daemonFile, daemonNode } = this.opts
    return (this.opening ??= SessionManager.open({
      dir: this.dir,
      binary: join(dirname(daemonFile), PTY_DRIVER),
      runtime: { daemonFile, daemonNode },
      onHostLost: () => {
        this.manager?.destroy()
        this.manager = undefined
        for (const sink of this.viewers) sink.onEnd({ reason: 'disconnected' })
        this.viewers.clear()
        this.changed()
      },
    })
      .then((manager) => {
        this.manager = manager
        manager.onChange(this.changed)
        this.changed()
        return manager
      })
      .catch(() => {
        throw unavailable()
      })
      .finally(() => {
        this.opening = undefined
      }))
  }

  resumeProfile(id: string, engine: string) {
    if (!this.manager) throw unavailable()
    const ref = this.manager.profile(id)
    if (ref === undefined) return
    if (!ref || ref.engine !== engine) profileUnavailable()
    profileHome(this.opts.dataDir, engine, ref)?.()
    return { id: ref.id, stamp: ref.stamp }
  }

  async create(
    worktreeId: string,
    choice?: ShellChoice,
    command?: TerminalCommand,
    size = { cols: 80, rows: 24 },
    ref?: ProfileRef,
  ) {
    const cwd = await this.root(worktreeId)
    const cold = !this.manager
    const manager = await this.connect()
    if (cold && cwd !== (await this.root(worktreeId))) throw new Error('Choose the project folder again.')
    if (this.closed) throw unavailable()
    const shell =
      choice &&
      launchProfile(
        { windowsShell: choice.shell ?? undefined, wslDistro: choice.wslDistro, posix: choice.posix },
        process.platform === 'win32' ? windowsShells() : undefined,
        process.platform === 'win32' ? [] : posixShells(),
        undefined,
      )
    const resume = ResumeArgv.safeParse(command).data
    if (resume && this.chatBusy(resume[0], resume[2]))
      throw new Error('Wait for the conversation to finish, then try again.')
    const engine = Array.isArray(command) ? command[0] : command?.agent
    const home = profileHome(this.opts.dataDir, engine ?? '', ref)
    const profile =
      ref && home
        ? () => {
            const resolved = home()
            return {
              ref: { id: ref.id, stamp: ref.stamp, engine: resolved.engine },
              env: profileEnvironment(resolved),
            }
          }
        : undefined
    return manager.create({ cwd, worktreeId, ...size, shell, command, ...(profile ? { profile } : {}) }).catch(() => {
      throw new Error('Could not create the terminal')
    })
  }

  private async session(id: string) {
    const manager = await this.connect()
    const session = manager.list().find((s) => s.id === id)
    if (!session?.worktreeId || session.cwd !== (await this.root(session.worktreeId)))
      throw new Error('Choose the project folder again.')
    return { manager, session }
  }

  async open(id: string, sink: DaemonStreamSink) {
    const { manager, session } = await this.session(id)
    this.viewers.add(sink)
    try {
      const detach = await manager.attach(id, {
        snapshot: (s) => sink.onSnapshot({ ...s, gap: session.gap, answered: true }),
        data: (text) => sink.onData(text),
        resize: (cols, rows) => sink.onResize({ mode: 'krill', cols, rows }),
        exit: (code) => {
          this.viewers.delete(sink)
          sink.onEnd(code === undefined ? { reason: 'end' } : { reason: 'end', exitCode: code })
        },
      })
      return {
        close: () => {
          this.viewers.delete(sink)
          detach()
        },
      }
    } catch (error) {
      this.viewers.delete(sink)
      throw error
    }
  }

  /** Nothing is typed into an agent that is waiting for a person. */
  async deliver(id: string, text: string): Promise<Delivery> {
    const { manager } = await this.session(id)
    const blocked = () => manager.list().find((s) => s.id === id)?.agent?.state === 'blocked'
    const end = Date.now() + 10000
    while (!this.closed && Date.now() < end) {
      await delay(100)
      if (blocked()) return 'agent_blocked'
      if (!(await manager.agentPrompt(id))) continue
      await delay(150)
      if (manager !== (await this.session(id)).manager || !(await manager.agentPrompt(id)) || blocked()) continue
      manager.write(id, '\x1b[200~' + text.replace(/\r\n?/g, '\n') + '\x1b[201~')
      await delay(150)
      if (!(await manager.agentPrompt(id, true)) || blocked()) return 'unconfirmed'
      const start = await manager.submitPrompt(id)
      if (start === 'stalled') return 'agent_prompt_stalled'
      return start === 'ended' ? 'unconfirmed' : 'delivered'
    }
    return 'unconfirmed'
  }

  async input(id: string, data: string, automatic?: 'reply' | 'note', check?: () => void) {
    const { manager } = await this.session(id)
    check?.()
    manager.write(id, data, automatic)
  }

  async history(id: string, limit: number) {
    const { manager } = await this.session(id)
    return manager.history(id, limit)
  }

  async preference(id: string, setting: 'keep' | 'detectTitle', enabled: boolean) {
    const { manager } = await this.session(id)
    manager.preference(id, setting, enabled)
  }

  async resize(id: string, cols: number, rows: number) {
    const { manager } = await this.session(id)
    await manager.resize(id, cols, rows)
  }

  async closeSession(id: string) {
    const { manager } = await this.session(id)
    await manager.close(id)
  }

  async detach() {
    this.closed = true
    await this.opening?.catch(() => undefined)
    this.viewers.clear()
    await this.manager?.detach()
  }
}
