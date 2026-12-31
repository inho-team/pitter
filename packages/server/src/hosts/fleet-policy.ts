import type { ClusterRequest } from '@pitter/protocol'

// Supplied by the coordinator, never inferred from message content or host tags.
export type FleetWork = {
  project: string
  origin: string
  session: string
  task: string
  independent: boolean
  dirty: boolean
  started: boolean
  deviceBound: boolean
  privileged: boolean
  systems: readonly string[]
  repository: string
  commit: string
  role: string
}

export type FleetPolicy = {
  work(id: string): FleetWork | undefined
  coordinator(project: string, session: string): boolean
  grants(host: string): readonly {
    project: string
    system: string
    repository: string
    commit: string
    role: string
  }[]
}

// The reporting host excludes jobs already tracked by this router.
export type FleetLoad = {
  waiting: number
  coordinatorActive: boolean
  cpuPercent?: number
  swapGB?: number
  oldestWaitMs?: number
}
export type Candidate = { host: string; free: number; waiting: number; local: boolean }

export function validLoad(load?: FleetLoad) {
  return load && Number.isSafeInteger(load.waiting) && load.waiting >= 0 && typeof load.coordinatorActive === 'boolean'
    ? { waiting: load.waiting, coordinatorActive: load.coordinatorActive }
    : undefined
}

export function allowed(policy: FleetPolicy, request: ClusterRequest, host: string) {
  const work = policy.work(request.id)
  if (
    !work ||
    work.origin !== request.host ||
    !policy
      .grants(host)
      .some(
        (grant) =>
          grant.project === work.project &&
          work.systems.includes(grant.system) &&
          grant.repository === work.repository &&
          grant.commit === work.commit &&
          grant.role === work.role,
      )
  )
    return false
  if (host === request.host) return true
  return (
    request.placement === 'portable' &&
    (work.task === 'review' || work.task === 'research') &&
    work.independent === true &&
    work.dirty === false &&
    work.started === false &&
    work.deviceBound === false &&
    work.privileged === false
  )
}

export function compareHosts(a: Candidate, b: Candidate) {
  return b.free - b.waiting - (a.free - a.waiting) || Number(b.local) - Number(a.local)
}
