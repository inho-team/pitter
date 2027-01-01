import { readFile, readlink } from 'node:fs/promises'

type ProcessStat = {
  name: string
  group: number
  session: number
  terminal: number
  foreground: number
  started: string
}

async function readStat(pid: number, signal: AbortSignal): Promise<ProcessStat | null> {
  const text = await readFile(`/proc/${pid}/stat`, { encoding: 'utf8', signal }).catch(() => null)
  const prefix = `${pid} (`
  if (!text?.startsWith(prefix)) return null
  // Linux allows parentheses and newlines inside comm.
  const end = text.lastIndexOf(') ')
  if (end <= prefix.length) return null
  const fields = text
    .slice(end + 2)
    .trimEnd()
    .split(' ')
  const [state, , group, session, terminal, foreground] = fields
  const started = fields[19]
  if (!state || !/^[RSDTtWKPIN]$/.test(state) || !started || !/^\d+$/.test(started)) return null

  const ids = [Number(group), Number(session), Number(terminal), Number(foreground)]
  if (!ids.every(Number.isSafeInteger)) return null
  const [groupId = 0, sessionId = 0, device = 0, foregroundId = 0] = ids
  if (groupId <= 0 || sessionId <= 0 || device === 0 || foregroundId <= 0) return null
  return {
    name: text.slice(prefix.length, end),
    group: groupId,
    session: sessionId,
    terminal: device,
    foreground: foregroundId,
    started,
  }
}

function sameProcess(before: ProcessStat, after: ProcessStat | null) {
  return (
    after?.started === before.started &&
    after.name === before.name &&
    after.session === before.session &&
    after.terminal === before.terminal &&
    after.group === before.group &&
    after.foreground === before.foreground
  )
}

export async function readLinuxForeground(rootPid: number) {
  if (!Number.isSafeInteger(rootPid) || rootPid <= 0) return null
  const signal = AbortSignal.timeout(200)
  const root = await readStat(rootPid, signal)
  if (!root) return null

  const pid = root.foreground
  const leader = pid === rootPid ? root : await readStat(pid, signal)
  if (
    !leader ||
    leader.group !== pid ||
    leader.foreground !== pid ||
    leader.session !== root.session ||
    leader.terminal !== root.terminal
  )
    return null

  const [cmdline, cwd] = await Promise.all([
    readFile(`/proc/${pid}/cmdline`, { encoding: 'utf8', signal }).catch(() => null),
    readlink(`/proc/${pid}/cwd`).catch(() => null),
  ])
  if (!cmdline?.endsWith('\0')) return null

  const [latestRoot, latestLeader] = await Promise.all([
    readStat(rootPid, signal),
    pid === rootPid ? Promise.resolve(null) : readStat(pid, signal),
  ])
  if (!sameProcess(root, latestRoot) || !sameProcess(leader, pid === rootPid ? latestRoot : latestLeader)) return null
  return { pid, name: leader.name, argv: cmdline.slice(0, -1).split('\0'), cwd }
}
