import * as z from 'zod'

/** OSC 7501 states advertised by Pitter. */
export const PROGRAM_STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const
export type ProgramState = (typeof PROGRAM_STATES)[number]

/** Why it is blocked. */
export const PROGRAM_STATUS_KINDS = ['permission', 'question', 'auth'] as const
export type ProgramStatusKind = (typeof PROGRAM_STATUS_KINDS)[number]

/** Status that an agent running in a terminal reported by itself. */
export const AgentState = z.object({
  state: z.enum(PROGRAM_STATES),
  progress: z.int().min(0).max(100).optional(),
  app: z.string().optional(),
  title: z.string().optional(),
  msg: z.string().optional(),
  /** When it entered this state (daemon time, ms). Unchanged when only the text changes. */
  at: z.number(),
})
export type AgentState = z.infer<typeof AgentState>

export type ProgramStatusReport = {
  state: ProgramState | 'clear'
  /** If absent, the program itself; otherwise a pane or subagent under it. */
  id?: string
  progress?: number
  app?: string
  title?: string
  msg?: string
}

const PREFIX = '\x1b]7501;'
const END = '\x1b\\'

/** Reply that says we support this. Some programs send their status only after receiving it. */
export const PROGRAM_STATUS_REPLY = `${PREFIX}?:states=${PROGRAM_STATES.join(',')}:kinds=${PROGRAM_STATUS_KINDS.join(',')}${END}`

export type ProgramStatus = ProgramStatusReport & { kind?: ProgramStatusKind }

const bodyLimit = 4096 - PREFIX.length - END.length
const textLimits = { title: 192, msg: 2048 }
const token = /^[a-zA-Z0-9_.+-]{1,32}$/
// oxlint-disable-next-line no-control-regex -- terminal text cannot carry C0 or C1 controls
const controls = /[\x00-\x1f\x7f-\x9f]/g

function validId(id: string): boolean {
  if (id.length > 128) return false
  const parts = id.split('/')
  return parts.length <= 8 && parts.every((part) => token.test(part))
}

function readText(value: string, limit: number): string | undefined {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return undefined
  try {
    const binary = atob(value.replace(/={1,2}$/, ''))
    if (binary.length > limit) return undefined
    const bytes = Uint8Array.from(binary, (byte) => byte.charCodeAt(0))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.search(controls) === -1) return text
  } catch {
    return undefined
  }
}

/** An invalid child id must never turn a child update into a parent update. */
function readFields(body: string): Map<string, string> | undefined {
  const fields = new Map<string, string>()
  for (const field of body.split(':')) {
    const separator = field.indexOf('=')
    if (separator === -1) continue
    const name = field.slice(0, separator).trim()
    const value = field.slice(separator + 1).trim()
    if (name.length > 16 || (name === 'app' && value.length > 32)) return undefined
    if (name === 'id' && !validId(value)) return undefined
    const limit = name === 'title' || name === 'msg' ? textLimits[name] : undefined
    if (limit && value.length > Math.ceil(limit / 3) * 4) return undefined
    if (!/^[a-z]+$/.test(name) || !/^[a-zA-Z0-9_.,+/=-]*$/.test(value)) continue
    if (limit) {
      const text = readText(value, limit)
      if (text === undefined) return undefined
      fields.set(name, text)
    } else {
      fields.set(name, value)
    }
  }
  return fields
}

const states = z.enum([...PROGRAM_STATES, 'clear'])

export function parseProgramStatus(body: string): 'query' | ProgramStatusReport | undefined {
  if (body.length > bodyLimit || new TextEncoder().encode(body).length > bodyLimit) return undefined
  if (body.trim() === '?') return 'query'
  const fields = readFields(body)
  if (!fields) return undefined
  const state = states.safeParse(fields.get('state'))
  if (!state.success) return undefined
  const report: ProgramStatusReport = { state: state.data }
  const progress = fields.get('progress')
  if (progress && /^(100|[1-9]?[0-9])$/.test(progress)) report.progress = Number(progress)
  const app = fields.get('app')
  if (app && token.test(app)) report.app = app
  for (const key of ['id', 'title', 'msg'] as const) {
    const value = fields.get(key)
    if (value) report[key] = value
  }
  return report
}

function writeText(text: string, limit: number): string {
  // One extra code unit preserves a surrogate pair at the slice boundary.
  const bytes = new TextEncoder().encode(text.slice(0, limit + 1).replace(controls, ' '))
  let end = Math.min(bytes.length, limit)
  while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--
  return btoa(String.fromCharCode(...bytes.subarray(0, end)))
}

export function formatProgramStatus(status: ProgramStatus): string {
  const { id, progress, state, app, kind, title, msg } = status
  const fields = new Map<string, string>()
  if (id !== undefined) {
    if (!validId(id)) throw new RangeError('Invalid status id')
    fields.set('id', id)
  }
  if (progress !== undefined) {
    if (!Number.isInteger(progress) || progress < 0 || progress > 100) throw new RangeError('Invalid progress')
    fields.set('progress', String(progress))
  }
  fields.set('state', state)
  if (app !== undefined) {
    if (!token.test(app)) throw new RangeError(`app not allowed in a status signal: ${JSON.stringify(app)}`)
    fields.set('app', app)
  }
  if (state === 'blocked' && kind) fields.set('kind', kind)
  if (title) fields.set('title', writeText(title, textLimits.title))
  if (msg) fields.set('msg', writeText(msg, textLimits.msg))
  const body = Array.from(fields, ([name, value]) => name + '=' + value).join(':')
  return PREFIX + body + END
}

/** Only complete reports can bypass draft accounting. Never trust a client flag alone. */
export function terminalReply(data: string): boolean {
  return (
    data === PROGRAM_STATUS_REPLY ||
    (data.startsWith('\x1b[') && /^(?:[?>][\d;]*c|\??\d+;\d+R|0n|[IO])$/.test(data.slice(2)))
  )
}
