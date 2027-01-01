import { watch } from 'node:fs'
import { lstatSync, readdirSync } from '../diagnostics/sync-fs.js'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LiveChange } from '@pitter/protocol'

type Root = { path: string; kind: LiveChange['kind']; depth: number }
type Listen = (
  path: string,
  listener: (name: string | null) => void,
) => { close(): void; on(event: 'error', listener: () => void): unknown }
const native: Listen = (path, listener) =>
  watch(path, { recursive: true, persistent: false }, (_event, file) => listener(file))
const valid = /^[\w][\w.-]{0,127}$/
const guidance = /^(?:AGENTS|CLAUDE|MEMORY)\.md$/
const denied =
  /^(?:permissions?|permissionMode|approvals?|assistant-approvals|channelAccess|admin-lock|mcp(?:-management)?|rrule|settings|automation)(?:\.|$)/i
function identify(root: Root, path: string): LiveChange | undefined {
  const parts = path.split(/[\\/]/)
  if (
    parts.length > root.depth ||
    !parts.every((p) => valid.test(p) && !denied.test(p) && !/(?:\.tmp|\.bak|\.swp|\.temp)(?:\.|$)/i.test(p))
  )
    return
  const file = parts.at(-1)!
  const kind = root.kind
  if (kind === 'skill') return parts.length >= 2 && file === 'SKILL.md' ? { kind, name: parts.at(-2)! } : undefined
  if (kind === 'bot-file')
    return parts.length === 2 && guidance.test(file) ? { kind, name: parts.join('/') } : undefined
  if (!file.endsWith('.md')) return
  return { kind, name: parts.join('/') }
}

function snapshot(root: Root) {
  const files = new Map<string, string>()
  function walk(prefix: string, depth: number) {
    try {
      for (const e of readdirSync(join(root.path, prefix), { withFileTypes: true })) {
        if (!valid.test(e.name) || denied.test(e.name)) continue
        const path = join(prefix, e.name)
        if (e.isDirectory() && depth > 1) walk(path, depth - 1)
        if (!e.isFile() || !identify(root, path)) continue
        const stat = lstatSync(join(root.path, path))
        files.set(path, [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':'))
      }
    } catch {
      /* The directory may not exist yet. */
    }
  }
  walk('', root.depth)
  return files
}

/** Watches guidance only. No event is parsed as configuration or an approval. */
export class LiveFiles {
  private stops: (() => void)[] = []
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private changes = new Map<string, { change: LiveChange; revision: number; time: string }>()
  private seen = new Map<string, number>()
  private revision = 0
  constructor(
    private options: {
      dataDir: string
      botsDir?: string
      home?: string
      enabled?: boolean
      listen?: Listen
      changed: (event: LiveChange) => void
    },
  ) {}
  start() {
    if (this.options.enabled === false || this.stops.length) return
    const { dataDir, botsDir, home = homedir() } = this.options
    const roots: Root[] = [
      { path: join(dataDir, 'profiles'), kind: 'profile', depth: 4 },
      { path: join(dataDir, 'prompts'), kind: 'profile', depth: 4 },
      { path: join(dataDir, 'templates'), kind: 'template', depth: 4 },
    ]
    if (botsDir) roots.push({ path: botsDir, kind: 'bot-file', depth: 2 })
    for (const base of ['.claude', '.agents', '.codex', '.hermes'])
      roots.push({
        path: join(home, base, 'skills'),
        kind: 'skill',
        depth: base === '.claude' || base === '.agents' ? 2 : 8,
      })
    for (const root of roots) this.observe(root)
  }
  private observe(root: Root) {
    let handle: ReturnType<Listen> | undefined
    let poll: ReturnType<typeof setInterval> | undefined
    let closed = false
    let files = snapshot(root)
    const scan = () => {
      const next = snapshot(root)
      for (const name of new Set([...files.keys(), ...next.keys()]))
        if (files.get(name) !== next.get(name)) this.queue(root, name)
      files = next
    }
    const fallback = () => {
      if (closed || poll) return
      handle?.close()
      handle = undefined
      poll = setInterval(scan, 2000)
      poll.unref?.()
    }
    try {
      handle = (this.options.listen ?? native)(root.path, (name) => {
        if (closed) return
        if (name === null || !name) scan()
        else this.queue(root, name)
      })
      handle.on('error', fallback)
    } catch {
      fallback()
    }
    // A recursive watcher can miss a rename between the snapshot and native registration.
    // Rescan once inside the coalescing window, leaving polling to unsupported hosts.
    const startup = handle ? setTimeout(scan, 100) : undefined
    startup?.unref?.()
    this.stops.push(() => {
      closed = true
      clearTimeout(startup)
      handle?.close()
      if (poll) clearInterval(poll)
    })
  }
  private queue(root: Root, name: string) {
    const change = identify(root, name)
    if (!change) return
    const key = change.kind + ':' + change.name
    if (this.timers.has(key)) return
    const timer = setTimeout(() => {
      this.timers.delete(key)
      const time = new Date().toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Seoul',
      })
      this.changes.delete(key)
      this.changes.set(key, { change, revision: ++this.revision, time })
      if (this.changes.size > 256) this.changes.delete(this.changes.keys().next().value!)
      this.options.changed(change)
    }, 150)
    timer.unref?.()
    this.timers.set(key, timer)
  }
  take(owner: string, session: string) {
    const since = this.seen.get(session) ?? 0
    if (since === this.revision) return ''
    this.seen.set(session, this.revision)
    if (this.seen.size > 2048) this.seen.delete(this.seen.keys().next().value!)
    const lines = Array.from(this.changes.values())
      .filter(
        ({ change, revision }) =>
          revision > since && (change.kind !== 'bot-file' || change.name.startsWith(owner + '/')),
      )
      .slice(-8)
    return lines.length
      ? '[Pitter live updates]\n' +
          lines
            .map(
              ({ change, time }) =>
                change.name +
                ' updated ' +
                time +
                ' KST. Re-read relevant guidance before acting. No permission changes.',
            )
            .join('\n') +
          '\n'
      : ''
  }
  close() {
    for (const stop of this.stops.splice(0)) stop()
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.changes.clear()
    this.seen.clear()
  }
}

export function liveOptions(opts: { dataDir: string; botsDir?: string; liveFiles?: boolean }) {
  return {
    dataDir: opts.dataDir,
    ...(opts.botsDir ? { botsDir: opts.botsDir } : {}),
    enabled: opts.liveFiles ?? (!process.env.VITEST && process.env.PITTER_LIVE_FILES !== '0'),
  }
}
