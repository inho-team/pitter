import { useMemo, useSyncExternalStore } from 'react'
import type { TreeRepo } from '@pitter/protocol'

export type Project = { hostId: string; hostName: string; repoId: string; repoName: string }
const key = 'pitter.hiddenProjects.v1'

function read() {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function parse(raw: string | null): Project[] {
  try {
    const data: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(data)
      ? data.filter((p) => p && [p.hostId, p.hostName, p.repoId, p.repoName].every((v) => typeof v === 'string'))
      : []
  } catch {
    return []
  }
}

function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener(key, notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener(key, notify)
  }
}

export function useHiddenProjects() {
  const raw = useSyncExternalStore(subscribe, read)
  return useMemo(() => parse(raw), [raw])
}

export function setProjectHidden(project: Project, hidden: boolean) {
  const next = parse(read()).filter((p) => p.hostId !== project.hostId || p.repoId !== project.repoId)
  if (hidden) next.push(project)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    return false
  }
  window.dispatchEvent(new Event(key))
  return true
}

// Filter before grouping or pinning. Session ownership still uses the complete tree.
export function visibleProjects(repos: TreeRepo[], host: string, hidden: Project[]) {
  return repos.filter((repo) => repo.kind === 'krill' || !hidden.some((p) => p.hostId === host && p.repoId === repo.id))
}
