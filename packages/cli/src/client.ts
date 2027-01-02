import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { CLI_VERSION_HEADER, CliConnection } from '@pitter/protocol'
import * as z from 'zod'
import type { Io } from './io.js'

type ErrorDetails = {
  /** HTTP status of the server's answer. */
  status?: number
  /** Extra facts from the server. */
  data?: unknown
  /** What to do next, given by the server. */
  nextSteps?: string[] | undefined
  /** Request ID that makes it safe to run the same command again. The message already says so. */
  retry?: string
  /** Commands that show the current state. The message already names them. */
  check?: string[]
}

/** The command could not do its work (exit code 1). The message is shown as is. */
export class CliError extends Error {
  /** The command already printed its own JSON for this failure. */
  printed = false
  constructor(
    message: string,
    /** Error code given by the server. */
    readonly code?: string,
    readonly details: ErrorDetails = {},
  ) {
    super(message)
  }
}

/** The agent cannot use the browser space right now (exit code 3). Waiting is enough. */
export const isWaiting = (code: string | undefined) => code === 'user_in_control' || code === 'waiting_approval'

/** It is unknown whether the request was handled. Sending commands tell the caller to run again with the same request ID. */
export class OutcomeUnknown extends CliError {}

const OFF = 'The Pitter app is not running. Open the app and try again.'
// When the app crashed and another program uses the port in the connection info left behind.
const STRANGER = 'The Pitter app does not seem to be running (another program answered). Open the app and try again.'
const SANDBOX =
  'The sandbox blocked the connection to Pitter. Ask the user how to allow the connection before retrying.'
// When a command installed on another device connects to the Pitter server.
const AWAY =
  'Cannot connect to the Pitter server. Check that the server computer is awake, that Pitter is running, and that this device was not revoked in the Pitter settings.'
const AWAY_SANDBOX = `${AWAY} If the sandbox blocked the connection, ask the user how to allow it before retrying.`
const REVOKED = 'This device was revoked. Install again from the Pitter settings.'
const NO_REMOTE =
  'The Pitter connection info on this device is missing or damaged. Install again from the Pitter settings.'
/** Errors raised before the connection is made. The request was not sent. */
const NOT_SENT = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])
/** Shape of errors from the Pitter server (ApiError). */
const Failure = z.object({
  code: z.string(),
  message: z.string(),
  // Extra fields never hide the error itself.
  nextSteps: z.array(z.string()).optional().catch(undefined),
  data: z.unknown().optional(),
})
const TIMEOUT_MS = 10_000
/** If the local Mac is asleep, fetch gives up connecting after about 10 seconds. Waits long enough to hear that answer. */
const AWAY_TIMEOUT_MS = 15_000

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code
const blocked = (code: string | undefined) => code === 'EPERM' || code === 'EACCES'

type Target = {
  agentTeam?: true | undefined
  url: string
  token?: string
  /** Connects from another device to the local Mac. */ away: boolean
  version?: string
}

/** Location of the connection info file. Launchers under the old name (krill) pass it as KRILL_CONNECTION. */
export const connectionFile = (io: Io) => io.env.PITTER_CONNECTION || io.env.KRILL_CONNECTION

/** When a command from before the rename receives the new bundle, only its body changes. The pitter launcher is placed only after one more update. */
const halfRenamed = (io: Io) => !io.env.PITTER_CONNECTION && !existsSync(join(io.home, '.local', 'bin', 'pitter'))

/** Connection info of a command installed on another device. The launcher passes the file location. undefined for the Pitter app's own command. */
export function remote(io: Io): (CliConnection & { version?: string }) | undefined {
  const file = connectionFile(io)
  if (!file) return undefined
  let saved: unknown
  let version: string | undefined
  try {
    saved = json(readFileSync(file, 'utf8'))
    version = readFileSync(join(dirname(file), 'current'), 'utf8').trim()
  } catch (e) {
    if (blocked(codeOf(e))) throw new CliError(SANDBOX)
  }
  const parsed = CliConnection.safeParse(saved)
  if (!parsed.success || new URL(parsed.data.url).protocol !== 'https:') throw new CliError(NO_REMOTE)
  return version ? { ...parsed.data, version } : parsed.data
}

// The desktop server writes cli.json under Electron's appData directory.
export function appData(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string) {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming')
  if (platform === 'darwin') return join(home, 'Library', 'Application Support')
  const config = env.XDG_CONFIG_HOME
  return config && isAbsolute(config) ? config : join(home, '.config')
}

/** Reads the connection info written by the app. File contents are not put in errors (they hold a token). */
export function connection(io: Io): Target {
  const far = remote(io)
  if (far) return { ...far, away: true }
  const support = appData(io.platform, io.env, io.home)
  // If the app has not been updated yet, the connection info is only in the old folder.
  const dir =
    io.env.PITTER_USER_DATA ||
    io.env.KRILL_USER_DATA ||
    ['Pitter', 'krill'].map((d) => join(support, d)).find((d) => existsSync(join(d, 'cli.json'))) ||
    join(support, 'Pitter')
  let text: string
  try {
    text = readFileSync(join(dir, 'cli.json'), 'utf8')
  } catch (e) {
    if (codeOf(e) === 'ENOENT') throw new CliError(OFF)
    if (blocked(codeOf(e))) throw new CliError(SANDBOX)
    throw new CliError(`Cannot read the Pitter connection info (${codeOf(e) ?? 'unknown error'}).`)
  }
  const parsed = CliConnection.safeParse(json(text))
  if (!parsed.success) throw new CliError('The Pitter connection info is damaged. Restart the Pitter app.')
  return { ...parsed.data, away: false }
}

export function teamEnabled(io: Io, strict = false) {
  if (connectionFile(io)) return false
  try {
    return connection(io).agentTeam === true
  } catch (error) {
    if (strict) throw error
    return false
  }
}

/** Commands that already reported a version difference. A command that waits in slices asks several times. */
const told = new WeakSet<Io>()

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Calls a CLI-only path and checks the shape of the response. */
export async function call<T>(
  io: Io,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  limitMs?: number,
): Promise<T> {
  const at = connection(io)
  const timeoutMs = limitMs ?? (at.away ? AWAY_TIMEOUT_MS : TIMEOUT_MS)
  return exchange(io, at, method, `/cli/v1${path}`, schema, body, timeoutMs, AbortSignal.timeout(timeoutMs), whole)
}

const whole = (res: Response) => res.text()

/** Calls paths that work even before registration (the install bundle, claiming a code). */
export async function request<T>(
  io: Io,
  url: string,
  method: 'GET' | 'POST',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  timeoutMs = AWAY_TIMEOUT_MS,
): Promise<T> {
  return exchange(io, { url, away: true }, method, path, schema, body, timeoutMs, AbortSignal.timeout(timeoutMs), whole)
}

/** Reads only the first line and keeps the connection open. When close is called or the command exits, the server also knows it ended. */
export async function hold<T>(
  io: Io,
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
): Promise<{ first: T; ended: Promise<void>; close(): void }> {
  let ended = Promise.resolve()
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(new DOMException('', 'TimeoutError')), TIMEOUT_MS)
  try {
    const first = await exchange(
      io,
      connection(io),
      'POST',
      `/cli/v1${path}`,
      schema,
      body,
      TIMEOUT_MS,
      stop.signal,
      async (res) => {
        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let text = ''
        for (;;) {
          const { done, value } = await reader.read()
          text += decoder.decode(value, { stream: !done })
          const end = text.indexOf('\n')
          if (end >= 0) {
            // Keeps draining the empty lines that follow. If they pile up, the connection stalls.
            ended = (async () => {
              while (!(await reader.read()).done);
            })().catch(() => {})
            return text.slice(0, end)
          }
          if (done) return text
        }
      },
    )
    return { first, ended, close: () => stop.abort() }
  } catch (e) {
    stop.abort()
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/** The error in a failed answer. undefined when Pitter did not write it. The token is never repeated. */
function failureOf(status: number, text: string, token: string | undefined) {
  const parsed = Failure.safeParse(json(token ? text.replaceAll(token, '<token>') : text))
  if (!parsed.success) return undefined
  const { code, message, nextSteps, data } = parsed.data
  const details = { status, nextSteps, ...(data === undefined ? {} : { data }) }
  return code === 'outcome_unknown'
    ? new OutcomeUnknown(message, undefined, details)
    : new CliError(message, code, details)
}

function waitHeaders(io: Io, away: boolean, path: string): Record<string, string> {
  const waitKey =
    !away &&
    /^\/cli\/v1(?:\/(?:requests|tasks|terminals)\/[^/]+\/wait(?:\?|$)|\/git\/checks$)/.test(path) &&
    io.env.PITTER_WAIT_KEY
  return waitKey ? { 'x-pitter-wait': waitKey } : {}
}

async function exchange<T>(
  io: Io,
  { url, token, away, version }: Target,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
  timeoutMs: number,
  signal: AbortSignal,
  read: (res: Response) => Promise<string>,
): Promise<T> {
  let status: number
  let text: string
  try {
    const res = await io.fetch(`${url}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...waitHeaders(io, away, path),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'content-type': 'application/json',
      },
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    status = res.status
    const latest = res.headers.get(CLI_VERSION_HEADER)
    if (version !== undefined && latest && !told.has(io)) {
      const half = halfRenamed(io)
      if (half || latest !== version) told.add(io)
      if (half) io.err('The command is now called pitter. Run krill update once more.\n')
      else if (latest !== version)
        io.err('The CLI version on this device differs from the Pitter server version. Run pitter update.\n')
    }
    text = await read(res)
  } catch (e) {
    const cause = (e as Error).cause as { code?: string; syscall?: string } | undefined
    const code = cause?.code
    if (away && code && NOT_SENT.has(code) && cause.syscall !== 'read' && cause.syscall !== 'write')
      throw new CliError(code === 'ENOTFOUND' ? AWAY_SANDBOX : AWAY)
    if (code === 'ECONNREFUSED') throw new CliError(OFF)
    if (blocked(code)) throw new CliError(SANDBOX)
    if (code?.startsWith('HPE_')) throw new CliError(STRANGER)
    if ((e as Error).name === 'TimeoutError')
      throw new OutcomeUnknown(
        away
          ? `No answer within ${timeoutMs / 1000} seconds. ${AWAY}`
          : `The Pitter server did not answer within ${timeoutMs / 1000} seconds.`,
      )
    throw new OutcomeUnknown(`Could not connect to the Pitter server (${code ?? 'unknown error'}).`)
  }
  if (away) {
    // tailscale serve answers with 5xx when Pitter behind it is missing or quits midway. The request may have been handled.
    if (status >= 502 && status <= 504 && !Failure.safeParse(json(text)).success) throw new OutcomeUnknown(AWAY)
    if (status === 401) throw new CliError(REVOKED)
  }
  const data = json(text)
  const stranger = away ? AWAY : STRANGER
  if (data === undefined) throw new CliError(stranger)
  if (status >= 400) throw failureOf(status, text, token) ?? new CliError(stranger)
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new OutcomeUnknown(`${method} ${path}: the Pitter server sent an unknown response.`)
  return parsed.data
}

export async function downloadChats(io: Io) {
  if (connectionFile(io)) throw new CliError('Export chats on the computer running Pitter.')
  const { url, token } = connection(io)
  const response = await io.fetch(url + '/cli/v1/export', {
    headers: { authorization: 'Bearer ' + token },
    redirect: 'error',
    signal: AbortSignal.timeout(60 * 60 * 1000),
  })
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/x-ndjson'))
    throw new CliError('Could not read chats. Check that Pitter is up to date and try again.')
  return response.body
}

export async function archiveRequest(
  io: Io,
  operation: 'import' | 'list' | 'read' | 'link',
  body?: string | Blob,
): Promise<unknown> {
  if (connectionFile(io)) throw new CliError('Open the archive on the computer running Pitter.')
  const { url, token } = connection(io)
  const response = await io.fetch(url + '/cli/v1/archive/' + operation, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': operation === 'import' ? 'application/x-ndjson' : 'application/json',
    },
    ...(body ? { body } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(300000),
  })
  if (!response.ok)
    throw new CliError('Check the archive and your local project. If you started a chat, check it before trying again.')
  return response.json()
}
