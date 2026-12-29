import { nodeProgram } from './debug-adapter.js'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DebugAction, DebugBreakpoint, DebugProfile, DebugRun } from '@pitter/protocol'
import type { DebugAdapter, DebugEvents, DebugHandle, DebugLaunch } from './debug-adapter.js'
import { discover, projectFile } from './debug-profiles.js'
import { DebugLog } from './debug-log.js'
import { safeFrames } from './debug-redact.js'

function environment() {
  const env: NodeJS.ProcessEnv = {}
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'SystemRoot', 'USERPROFILE']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}

function startScript(profile: DebugProfile, launch: DebugLaunch, events: DebugEvents): DebugHandle {
  const { root, program, args, env } = launch
  const bin = profile.command!.trim().split(' ')[0]!
  const file = resolve(root, program)
  const node = bin === 'node'
  const direct = program.startsWith('node_modules/.bin/') && !node && !/^python3?$/.test(bin)
  const child = spawn(direct ? file : node ? nodeProgram() : bin, direct ? args : [file, ...args], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  child.stdout.setEncoding('utf8').on('data', (text) => events.output('stdout', text))
  child.stderr.setEncoding('utf8').on('data', (text) => events.output('stderr', text))
  child.once('error', () => events.output('stderr', 'The command could not run. Check the project dependencies.\n'))
  child.once('close', (code) => events.ended(code))
  return {
    stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    },
    async control() {
      throw new Error('Scripts cannot step')
    },
  }
}

type Entry = {
  run: DebugRun
  log: DebugLog
  handle?: DebugHandle
  controlling: boolean
  stopping: boolean
}

function listeners(entry: Entry): DebugEvents {
  const { run, log } = entry
  function change(phase: DebugRun['phase'], frames: DebugRun['frames'] = []) {
    run.phase = phase
    run.frames = frames
    run.generation++
  }
  return {
    output(channel, text) {
      if (run.phase !== 'ended') log.write(channel, text)
    },
    paused(frames) {
      if (run.phase !== 'ended' && !entry.stopping) change('paused', safeFrames(frames))
    },
    resumed() {
      if (run.phase === 'paused' && !entry.stopping) change('running')
    },
    ended(code) {
      if (run.phase === 'ended') return
      log.finish()
      run.code = code
      entry.handle = undefined
      change('ended')
    },
  }
}

export class DebugRuns {
  private entries = new Map<string, Entry>()
  private closed = false

  constructor(private adapters: Partial<Record<'node' | 'python', DebugAdapter>>) {}

  async profiles(root: string) {
    return (await discover(root)).filter((profile) => profile.kind === 'script' || this.adapters[profile.kind])
  }

  private get(project: string, id: string) {
    const entry = this.entries.get(id)
    if (!entry || entry.run.project !== project) throw new Error('Unknown run')
    return entry
  }

  list(project: string): DebugRun[] {
    return Array.from(this.entries.values())
      .filter(({ run }) => run.project === project)
      .map(({ run }) => structuredClone(run))
      .reverse()
  }

  read(project: string, id: string, after: number) {
    const { run, log } = this.get(project, id)
    return structuredClone({ run, ...log.read(after) })
  }

  private reserve() {
    if (this.closed) throw new Error('Debugger closed')
    const active = Array.from(this.entries.values()).filter(({ run }) => run.phase !== 'ended')
    if (active.length >= 8) throw new Error('Run limit reached')
    if (this.entries.size >= 32) {
      for (const [id, { run }] of this.entries)
        if (run.phase === 'ended') {
          this.entries.delete(id)
          break
        }
    }
  }

  async start(
    root: string,
    project: string,
    requested: DebugProfile,
    breakpoint?: DebugBreakpoint,
    parent?: string,
  ): Promise<DebugRun> {
    root = await realpath(root)
    const [profile] = await discover(root, requested.id)
    if (!profile || profile.digest !== requested.digest) throw new Error('Launch configuration changed')
    if (breakpoint && (profile.kind === 'script' || !(await projectFile(root, breakpoint.file))))
      throw new Error('Invalid breakpoint')
    if (parent && this.get(project, parent).run.profile.id !== profile.id) throw new Error('Different profile')
    const adapter = profile.kind === 'script' ? startScript.bind(null, profile) : this.adapters[profile.kind]
    if (!adapter) throw new Error('Unavailable debugger')
    this.reserve()
    const run: DebugRun = {
      id: randomUUID(),
      project,
      profile,
      breakpoint,
      parent,
      startedAt: new Date().toISOString(),
      phase: 'starting',
      generation: 1,
      frames: [],
    }
    const entry: Entry = { run, log: new DebugLog(root), controlling: false, stopping: false }
    const events = listeners(entry)
    this.entries.set(run.id, entry)
    try {
      const handle = adapter(
        { root, program: profile.program, args: profile.args, breakpoint, env: environment() },
        events,
      )
      if (run.phase !== 'ended') entry.handle = handle
      if (run.phase === 'starting') run.phase = 'running'
    } catch {
      events.ended(null)
      throw new Error('Launch failed')
    }
    return structuredClone(run)
  }

  async control(project: string, id: string, generation: number, action: DebugAction | 'stop') {
    const entry = this.get(project, id)
    const { run, handle } = entry
    if (!handle || entry.stopping || generation !== run.generation) throw new Error('Run state changed')
    if (action === 'stop') {
      entry.stopping = true
      try {
        handle.stop()
      } catch (error) {
        entry.stopping = false
        throw error
      }
      return
    }
    const required = action === 'pause' ? 'running' : 'paused'
    if (entry.controlling || run.profile.kind === 'script' || run.phase !== required)
      throw new Error('Unavailable action')
    entry.controlling = true
    try {
      await handle.control(action)
      if (action !== 'pause' && run.generation === generation) listeners(entry).resumed()
    } finally {
      entry.controlling = false
    }
  }

  close() {
    this.closed = true
    for (const entry of this.entries.values()) {
      if (entry.stopping || !entry.handle) continue
      entry.stopping = true
      entry.handle.stop()
    }
  }
}
