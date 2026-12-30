import type { ShellChoice } from '@pitter/protocol'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { launchProfile, windowsShells, posixShells, PTY_DRIVER, SessionManager } from '@pitter/daemon'
import type { DaemonStreamSink } from '../hosts/daemon-connection.js'
import { DaemonRequestFailed } from '../shared/errors.js'

export type LocalTerminalOptions = { dataDir: string; daemonFile: string; daemonNode: string }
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

  async list() {
    // Don't start a holder just to list a project that never had a terminal.
    if (!this.manager && (this.opening || existsSync(join(this.dir, 'sessions')))) {
      await this.connect().catch(() => undefined)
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
        return manager
      })
      .catch(() => {
        throw unavailable()
      })
      .finally(() => {
        this.opening = undefined
      }))
  }

  async create(worktreeId: string, choice?: ShellChoice) {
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
    return manager.create({ cwd, worktreeId, cols: 80, rows: 24, shell }).catch(() => {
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

  async input(id: string, data: string, automatic?: 'reply' | 'note') {
    const { manager } = await this.session(id)
    manager.write(id, data, automatic)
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
