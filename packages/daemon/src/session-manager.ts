import type { SessionInfo, SavedSession } from './session-types.js'
import { resumeLaunch, acceptResume } from './resume.js'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentState } from '@pitter/protocol'
import { DaemonError } from './errors.js'
import { type HostClient, type HostSession } from './host/client.js'
import { Generations } from './host/generations.js'
import { StartupDa1 } from './host/startup-da1.js'
import { Screen } from './screen.js'
import { AgentStatus } from './program-status.js'
import { loadSessions, metaOf, planRestore, sweepLostSessions } from './restore.js'
import { SessionLog, type WriteFile } from './session-log.js'
import { clearScope, discardScope, loadScope } from './session-scope.js'
import { defaultShell } from './shells.js'
import {
  adopt,
  attachViewer,
  byPty,
  checkSize,
  disposeEntry,
  endEntry,
  joinReplay,
  lostDuringSpawn,
  notify,
  replay,
  saveLaunch,
  saveSession,
  scopeForHost,
  spawnShell,
  info,
  type Entry,
  type ReplayData,
  type SessionSink,
} from './session-entry.js'
import { recoverEntry, recoveryWindow } from './keep.js'
import { AgentActivity } from './agent-activity.js'
import { TitleStatus } from './title-status.js'
import { SessionForeground, type ForegroundReader } from './session-foreground.js'
export type { SessionInfo, SavedSession } from './session-types.js'

export type { SessionSink } from './session-entry.js'
export type ManagerOptions = {
  build?: string
  binary: string
  runtime?: import('./host/process.js').HostRuntime
  dir: string
  conptyDllPath?: string
  onHostLost(reason: string): void
  /** Changed only by tests, to simulate write failures. */
  writeFile?: WriteFile
  readForeground?: ForegroundReader
}

/** How long to wait for the host's reply when shutting down. Must be shorter than the 10 seconds the launcher waits for the daemon. */
const DETACH_MS = 5000
const REPLAY_TRIES = 5
const SAVE_RETRY_MS = 1000
const MAX_TITLE = 200
/** Some programs keep changing the title (progress display), so it is reported only at this interval. */
const TITLE_MS = 1000
/** Even if a program floods status updates, they are saved and reported only at this interval. */
const STATUS_MS = 100

export class SessionManager {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<() => void>()
  private changeTimer: NodeJS.Timeout | undefined
  private readonly pool: Generations
  private readonly foreground: SessionForeground

  private constructor(private readonly opts: ManagerOptions) {
    this.pool = new Generations(opts, (host) => this.watch(host))
    this.foreground = new SessionForeground(
      this.entries,
      (entry) => this.flush(entry),
      (entry) => this.update(entry),
      opts.readForeground,
    )
  }

  private host(saved: SavedSession): HostClient {
    const host = this.pool.hosts.get(saved.hostPid)
    if (!host) throw new DaemonError('host_lost', 'The holder has ended')
    return host
  }

  private watch(host: HostClient) {
    host.on('data', (ptyId, data) => {
      const entry = byPty(this.entries.values(), host, ptyId)
      if (entry?.held) entry.held.data.push(data)
      else if (entry?.batch) entry.batch.push(data)
      else if (entry) {
        entry.batch = [data]
        setImmediate(() => this.flush(entry))
      }
    })
    host.on('exit', (ptyId, code) => {
      const entry = byPty(this.entries.values(), host, ptyId)
      if (entry?.held) entry.held.exitCode = code
      else if (entry) {
        this.flush(entry)
        this.exited(entry, code)
      }
    })
  }

  /** Processes the collected output. Called first before anything where order matters, such as resize, exit and snapshot. */
  private flush(entry: Entry): void {
    const { batch } = entry
    delete entry.batch
    if (batch && this.entries.get(entry.saved.id) === entry) this.output(entry, Buffer.concat(batch))
  }

  static async open(opts: ManagerOptions): Promise<SessionManager> {
    const manager = new SessionManager(opts)
    try {
      await manager.pool.open()
      mkdirSync(join(opts.dir, 'sessions'), { recursive: true, mode: 0o700 })
      await manager.restore()
      await manager.pool.drain()
      manager.foreground.start()
      return manager
    } catch (e) {
      manager.destroy()
      throw e
    }
  }

  list(): SessionInfo[] {
    return [...this.entries.values()].map(info)
  }

  /** Called when session information changes. The returned function stops it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed(delay = 0): void {
    if (delay && this.changeTimer) return
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined
      for (const listener of this.listeners) listener()
    }, delay)
  }

  profile(id: string) {
    return this.get(id).saved.managedProfile
  }

  async create(opts: import('./session-entry.js').CreateSession): Promise<SessionInfo> {
    checkSize(opts.cols, opts.rows)
    const launch = resumeLaunch(opts.command)
    const shell = launch.program ?? opts.shell ?? (await defaultShell())
    const host = await this.pool.active()
    const scope = await scopeForHost(host)
    const resume = 'resume' in launch.fields ? launch.fields.resume : undefined
    if (resume && this.list().some((s) => s.alive && s.resume?.[0] === resume[0] && s.resume[2] === resume[2]))
      throw new DaemonError('start_failed', 'This conversation is already open in a terminal.')
    const profile = opts.profile?.()
    const saved: SavedSession = {
      ...(profile ? { managedProfile: profile.ref } : {}),
      id: randomUUID(),
      ...launch.fields,
      pid: 0,
      cwd: opts.cwd,
      ...(opts.worktreeId ? { worktreeId: opts.worktreeId } : {}),
      ...(!launch.program ? { shellPath: shell.file } : {}),
      shell: shell.file.split(/[\\/]/).at(-1)!,
      createdAt: new Date().toISOString(),
      cols: opts.cols,
      rows: opts.rows,
      alive: true,
      gap: false,
      hostPid: host.hello.pid,
      ptyId: host.hello.nextPtyId++,
    }
    // Save first so it can be found again even if we die right after starting the shell. Output may also arrive before the response.
    const entry = this.add(saved, new Screen(opts.cols, opts.rows), this.openLog(saved.id), scope)
    if (process.platform === 'win32') entry.startupDa1 = new StartupDa1()
    this.answerQueries(entry)
    try {
      const dir = this.sessionDir(saved.id)
      saveLaunch(dir, entry, this.opts.writeFile)
      entry.log?.appendResize(opts.cols, opts.rows)
      await spawnShell(host, entry, shell, dir, this.opts.conptyDllPath, profile?.env)
    } catch (e) {
      if (!scope || !lostDuringSpawn(e)) await this.remove(entry)
      if (e instanceof DaemonError) throw e
      throw new DaemonError('start_failed', (e as Error).message, { cause: e })
    }
    this.update(entry)
    return info(entry)
  }

  preference(id: string, setting: 'keep' | 'detectTitle', enabled: boolean) {
    const entry = this.get(id)
    if (!entry.saved.alive) throw new DaemonError('terminal_ended', 'Terminal ended')
    const previous = entry.saved[setting]
    entry.saved[setting] = enabled
    try {
      saveSession(this.sessionDir(id), entry.saved, this.opts.writeFile)
    } catch (e) {
      if (previous === undefined) delete entry.saved[setting]
      else entry.saved[setting] = previous
      throw e
    }
    if (setting === 'detectTitle') entry.hint.observe(enabled ? (entry.title ?? '') : '')
    if (setting === 'keep' && !enabled && entry.recovery && !entry.saved.ptyId) this.exited(entry, undefined)
    this.changed()
  }

  async agentPrompt(id: string, pasted = false) {
    const entry = this.get(id)
    return !entry.saved.shellPath && entry.saved.alive && entry.screen.agentPrompt(pasted)
  }

  /** Submits a prompt that was already typed, then tells whether the agent started on it. */
  submitPrompt(id: string) {
    this.write(id, '\r')
    return this.get(id).activity.promptStart()
  }

  history(id: string, limit: number) {
    const entry = this.get(id)
    this.flush(entry)
    return entry.screen.history(limit)
  }

  write(id: string, data: string, automatic?: 'reply' | 'note'): void {
    const entry = this.get(id)
    const { saved } = entry
    // A note typed while the agent waits for a person could answer its question.
    if (automatic === 'note' && (!entry.agent || entry.agent.state === 'blocked')) return
    if (automatic) return this.automatic(entry, { kind: 'automatic', data })
    if (!saved.alive) throw new DaemonError('terminal_ended', `The terminal has ended: ${id}`)
    this.host(saved).write(saved.ptyId, Buffer.from(data))
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    checkSize(cols, rows)
    const entry = this.get(id)
    if (!entry.saved.alive) return
    // Apply it to the screen and records before the output redrawn at the new size.
    await this.host(entry.saved).call({ op: 'resize', ptyId: entry.saved.ptyId, cols, rows }, () => {
      this.flush(entry)
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, (log) => log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
      this.update(entry)
      notify(entry, (sink) => sink.resize(cols, rows))
    })
  }

  /** Gives the snapshot once first, then all later output exactly once each. The returned function detaches. */
  async attach(id: string, sink: SessionSink): Promise<() => void> {
    const entry = this.get(id)
    this.flush(entry)
    return attachViewer(entry, sink)
  }

  async close(id: string): Promise<void> {
    const entry = this.get(id)
    const { alive, ptyId, pid } = entry.saved
    if (alive && ptyId) {
      clearScope(this.sessionDir(id), entry.saved)
      delete entry.scope
      entry.recovery?.stop()
      // Keep the ownership check and disposal separate for existing holders.
      const host = this.host(entry.saved)
      await host.call({ op: 'terminateJob', ptyId, shellPid: pid })
      await host.call({ op: 'dispose', ptyId })
    }
    this.flush(entry)
    if (entry.saved.alive) this.exited(entry, undefined)
    await this.remove(entry)
  }

  /**
   * Disconnects after the host has received all the input sent. The terminals stay alive.
   * Just disconnecting could make the host drop input it has not read yet. The host handles commands in order, so a reply means it has received everything.
   */
  async detach(): Promise<void> {
    // The host closes the connection after replying. This does not count as losing the host.
    let timer: NodeJS.Timeout | undefined
    await Promise.race([this.pool.detach(), new Promise((r) => (timer = setTimeout(r, DETACH_MS)))])
    clearTimeout(timer)
    this.destroy()
  }

  /** Drops only the connection to the host, right away. The terminals stay alive. */
  destroy(): void {
    this.foreground.stop()
    this.pool.destroy()
    this.listeners.clear()
    for (const entry of this.entries.values()) {
      this.flush(entry)
      // The records can restore a status that was not saved yet, but not how many turns ended.
      if (entry.statusTimer) this.update(entry)
      disposeEntry(entry)
    }
    this.entries.clear()
    clearTimeout(this.changeTimer)
  }

  private async restore(): Promise<void> {
    const hosts = [...this.pool.hosts.values()]
    const dir = join(this.opts.dir, 'sessions')
    const plan = planRestore(
      loadSessions(dir),
      hosts.map((h) => h.hello),
    )
    await sweepLostSessions(dir, plan.lost, this.pool.hosts)
    for (const saved of plan.done) {
      const entry = this.reopen(saved)
      if (entry.saved.gap !== saved.gap) this.update(entry)
    }
    for (const saved of plan.lost) {
      const folder = this.sessionDir(saved.id)
      if (loadScope(folder, saved)) discardScope(folder, saved)
      if (saved.keep === true) this.recover(saved)
      else {
        if (saved.foreground) saved.foreground = null
        this.update(this.reopen({ ...saved, alive: false, gap: true }))
      }
    }
    for (const { saved, exitCode } of plan.exited) {
      const entry = this.reopen(saved)
      // On resume the host clears the replay buffer of shells that ended, so fetch it first.
      this.join(entry, await replay(this.host(entry.saved), entry))
      this.exited(entry, exitCode)
    }
    const live = [
      ...plan.live.map(({ saved, shell }) => this.reattach(saved, shell)),
      ...plan.unknown.map((shell) => this.reattach(adopt(this.entries, shell), shell)),
    ]
    await Promise.all(hosts.map((h) => h.call({ op: 'resumeStream' })))
    await Promise.all(live.map((entry) => this.catchUp(entry)))
  }

  private recover(saved: SavedSession) {
    const limit = Date.now() + recoveryWindow
    const until = Number.isSafeInteger(saved.recoverUntil) ? Math.min(limit, saved.recoverUntil!) : limit
    const entry = this.reopen({ ...saved, gap: true, pid: 0, hostPid: 0, ptyId: 0, recoverUntil: until })
    const dir = this.sessionDir(saved.id)
    recoverEntry(saved, entry, until, {
      active: () => this.pool.active(),
      current: () => this.entries.get(saved.id) === entry,
      save: () => saveLaunch(dir, entry, this.opts.writeFile),
      discard: () => discardScope(dir, entry.saved),
      update: () => this.update(entry),
      answer: () => this.answerQueries(entry),
      spawn: (host, shell) => spawnShell(host, entry, shell, dir, this.opts.conptyDllPath),
      exit: () => this.exited(entry, undefined),
    })
  }

  private reopen(saved: SavedSession): Entry {
    const scope = loadScope(this.sessionDir(saved.id), saved)
    try {
      const log = this.openLog(saved.id)
      const entry = this.add(
        { ...saved, gap: saved.gap || log.damaged },
        Screen.from(log.load(saved.agentResetAt), saved, saved.status),
        log,
        scope,
      )
      // The saved size is the last one, so record the initial size too.
      if (log.isNew) this.record(entry, () => log.appendResize(saved.cols, saved.rows))
      return entry
    } catch (e) {
      // One corrupt file must not stop the whole daemon. Leave the file as it is and continue without records.
      console.error(`Could not open the terminal records: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`)
      return this.add(
        { ...saved, gap: true },
        new Screen(saved.cols, saved.rows, new AgentStatus(saved.status), saved.reportedCwd),
        undefined,
        scope,
      )
    }
  }

  private openLog(id: string): SessionLog {
    return SessionLog.open(this.sessionDir(id), this.opts.writeFile)
  }

  private reattach(saved: SavedSession, shell: HostSession): Entry {
    delete saved.recoverUntil
    const { cols, rows, pid, ptyId } = shell
    const { sessionId: _, ...known } = metaOf(shell)
    const details = saved.pid === 0 ? known : {}
    const entry = this.reopen({
      ...saved,
      ...details,
      pid,
      ptyId,
      hostPid: [...this.pool.hosts.values()].find((h) => h.hello.sessions.includes(shell))!.hello.pid,
    })
    if (cols !== saved.cols || rows !== saved.rows) {
      Object.assign(entry.saved, { cols, rows })
      this.record(entry, (log) => log.appendResize(cols, rows))
      entry.screen.resize(cols, rows)
    }
    entry.held = { data: [] }
    return entry
  }

  /** Appends output from the disconnected period to the records, then lets output flow again starting with what was collected. */
  private async catchUp(entry: Entry): Promise<void> {
    const held = entry.held!
    let found = { replay: Buffer.alloc(0), truncated: true }
    for (let i = 0; i < REPLAY_TRIES; i++) {
      const before = held.data.length
      const got = await replay(this.host(entry.saved), entry)
      // If output arrived meanwhile, the end of the replay buffer may differ from the end of the received output.
      if (got.total === undefined && held.data.length !== before) continue
      found = got
      break
    }
    delete entry.held
    this.join(entry, { received: Buffer.concat(held.data), ...found })
    // Whoever sent a query while we were disconnected may have given up already. A late answer would go into the shell as input.
    this.answerQueries(entry)
    if (held.exitCode !== undefined) this.exited(entry, held.exitCode)
  }

  private join(entry: Entry, from: ReplayData): void {
    joinReplay(entry, from, (data) => this.output(entry, data))
    this.update(entry)
  }

  private add(saved: SavedSession, screen: Screen, log?: SessionLog, scope?: string): Entry {
    const entry: Entry = {
      hint: new TitleStatus(() => this.changed()),
      activity: new AgentActivity(saved),
      saved,
      scope,
      screen,
      agent: screen.status.current,
      viewers: new Set(),
      ...(log ? { log } : {}),
    }
    this.entries.set(saved.id, entry)
    screen.onTitle((title) => {
      entry.title = title.slice(0, MAX_TITLE)
      if (saved.alive && saved.detectTitle === true) entry.hint.observe(title)
      this.changed(TITLE_MS)
    })
    screen.onPrompt((fromTerminal) => {
      entry.hint.reset()
      if (fromTerminal && saved.agentInputGuard && saved.alive && this.entries.get(saved.id) === entry) {
        delete saved.agentInputGuard
        this.update(entry)
      }
    })
    screen.onAgent((agent) => this.agentChanged(entry, agent))
    return entry
  }

  private agentChanged(entry: Entry, agent: AgentState | undefined): void {
    const { saved, screen } = entry
    entry.activity.observe(screen.status)
    const status = screen.status.saved
    if (
      !saved.alive ||
      this.entries.get(saved.id) !== entry ||
      (entry.recovery && !entry.screenReady) ||
      JSON.stringify(status) === JSON.stringify(saved.status)
    )
      return
    entry.agent = agent
    saved.status = status
    // Even if the daemon dies before saving, it is read again from the records.
    entry.statusTimer ??= setTimeout(() => {
      entry.statusTimer = undefined
      this.update(entry)
    }, STATUS_MS)
  }

  private output(entry: Entry, data: Buffer): void {
    // Records are kept exactly as received, because they are compared byte for byte with the host's replay buffer.
    this.record(entry, (log) => log.appendOutput(data))
    let shown = data
    if (entry.startupDa1) {
      const { rest, reply } = entry.startupDa1.push(data.toString('latin1'))
      if (reply) this.automatic(entry, { kind: 'automatic', data: reply })
      shown = Buffer.from(rest, 'latin1')
    }
    const text = entry.screen.write(shown).toString('utf8')
    if (acceptResume(entry.saved, text)) this.update(entry)
    if (text) notify(entry, (sink) => sink.data(text))
    if (entry.log?.shouldRotate) this.rotate(entry, entry.log)
  }

  private answerQueries(entry: Entry): void {
    entry.screen.answer((data) => this.automatic(entry, { kind: 'automatic', data }))
  }

  private automatic(entry: Entry, reply: { kind: 'automatic'; data: string }) {
    if (entry.saved.alive) this.pool.hosts.get(entry.saved.hostPid)?.write(entry.saved.ptyId, Buffer.from(reply.data))
  }

  private exited(entry: Entry, code: number | undefined): void {
    if (!entry.saved.alive) return
    endEntry(entry, code, this.sessionDir(entry.saved.id))
    const host = this.pool.hosts.get(entry.saved.hostPid)
    this.update(entry)
    if (host?.hello.holder && !entry.retry)
      void host.call({ op: 'ackExit', ptyId: entry.saved.ptyId }).catch(() => undefined)
    notify(entry, (sink) => sink.exit(code))
  }

  private rotate(entry: Entry, log: SessionLog): void {
    const commit = log.beginRotate()
    this.record(entry, () => log.appendCarry(entry.screen.held))
    entry.screen
      .snapshot()
      .then((checkpoint) => {
        if (this.entries.get(entry.saved.id) === entry) commit(checkpoint)
      })
      // The old checkpoint and log are still there, so nothing is lost. It is tried again at the next generation.
      .catch((e: Error) =>
        console.error(`Could not write the checkpoint: ${(e as NodeJS.ErrnoException).code ?? e.name}`),
      )
  }

  /** Even if writing to disk fails, the terminal keeps working and only a mark that records are missing is left. */
  private record(entry: Entry, write: (log: SessionLog) => void): void {
    try {
      if (entry.log) write(entry.log)
    } catch (e) {
      if (entry.saved.gap) return
      console.error(`Could not write the terminal records: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.saved.gap = true
      this.update(entry)
    }
  }

  private async remove(entry: Entry): Promise<void> {
    this.entries.delete(entry.saved.id)
    disposeEntry(entry)
    this.changed()
    await rm(this.sessionDir(entry.saved.id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  /** If saving fails, retries until it works, so that a restart does not forget the gap or the exit code. */
  private update(entry: Entry): void {
    clearTimeout(entry.retry)
    delete entry.retry
    this.changed()
    try {
      saveSession(this.sessionDir(entry.saved.id), entry.saved, this.opts.writeFile)
    } catch (e) {
      console.error(`Could not write the session information: ${(e as NodeJS.ErrnoException).code ?? 'unknown'}`)
      entry.retry = setTimeout(() => this.update(entry), SAVE_RETRY_MS).unref()
    }
  }

  private get(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new DaemonError('terminal_gone', `No such session: ${id}`)
    return entry
  }

  private sessionDir(id: string): string {
    return join(this.opts.dir, 'sessions', id)
  }
}
