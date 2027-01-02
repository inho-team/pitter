import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ResumeArgv, TerminalCommand } from '@pitter/protocol'
import type { SavedSession } from './session-types.js'
import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { shellEnv } from './shells.js'
import { DaemonError } from './errors.js'

// Avoid Windows' implicit search in the worktree and never launch a shell shim.
function executable(name: string) {
  const env = shellEnv()
  const path = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1]
  for (const dir of path?.split(delimiter) ?? []) {
    if (!isAbsolute(dir)) continue
    const file = join(dir, process.platform === 'win32' ? name + '.exe' : name)
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    } catch {
      continue
    }
  }
  throw new DaemonError('start_failed', `Could not find ${name} on PATH`)
}

export function resumeLaunch(command?: TerminalCommand, resolve = executable) {
  const resumeKey = randomBytes(32).toString('hex')
  if (!command) return { fields: { resumeKey } }
  const spec = TerminalCommand.parse(command)
  const resume = ResumeArgv.safeParse(spec).data
  const fields = resume ? { resumeKey, resume } : { resumeKey }
  if (Array.isArray(spec)) return { fields, program: { file: resolve(spec[0]), args: spec.slice(1) } }
  const { agent, model, effort } = spec
  const args = model ? ['--model', model] : []
  if (effort && agent === 'claude') args.push('--effort', effort)
  if (effort && agent === 'codex') args.push('-c', 'model_reasoning_effort=' + JSON.stringify(effort))
  return { fields, program: { file: resolve(agent === 'antigravity' ? 'agy' : agent), args } }
}

function signedPayload(part: string, key: string) {
  const mac = part.slice(0, 64)
  if (!/^[a-f0-9]{64}$/.test(mac) || part[64] !== ';') return
  const body = part.slice(65, 367)
  const payload = body.split('\x07', 1)[0]!.split('\x1b\\', 1)[0]!
  if (payload.length === body.length || payload.length > 300) return
  const expected = createHmac('sha256', key).update(payload).digest()
  return timingSafeEqual(expected, Buffer.from(mac, 'hex')) ? payload : undefined
}

// SequenceGate releases complete OSC strings before the host exit notification.
export function acceptResume(saved: SavedSession, text: string, now = Date.now()) {
  const key = saved.resumeKey
  if (!saved.alive || !text.includes(']7577;') || typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) return false
  let changed = false
  for (const part of text.split('\x1b]7577;').slice(1)) {
    const payload = signedPayload(part, key)
    if (!payload) continue
    try {
      const data: unknown = JSON.parse(payload)
      if (!Array.isArray(data) || data.length !== 2) continue
      const [at, command] = data
      const resume = ResumeArgv.safeParse(command).data
      if (!resume || !Number.isSafeInteger(at) || Math.abs(at - now) > 60000 || at <= (saved.resumeAt ?? 0)) continue
      saved.resume = resume
      saved.resumeAt = at
      changed = true
    } catch {
      continue
    }
  }
  return changed
}

export function sessionInfo(saved: SavedSession) {
  const {
    managedProfile: _profile,
    shellPath: _path,
    recoverUntil: _until,
    hostPid: _hostPid,
    ptyId: _ptyId,
    status: _status,
    reportedCwd: _reportedCwd,
    agentResetAt: _agentResetAt,
    resumeKey: _key,
    resumeAt: _at,
    foreground,
    resume,
    ...rest
  } = saved
  const valid = ResumeArgv.safeParse(resume).data
  return {
    ...rest,
    ...(foreground === undefined ? {} : { foreground: foreground && { ...foreground, argv: [...foreground.argv] } }),
    ...(valid ? { resume: valid } : {}),
  }
}
