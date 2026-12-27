/** The worktree the file is in. */
export type FilePlace = { hostId: string; worktreeId: string }

export const filesUrl = (at: FilePlace, name: string, query: Record<string, string | number> = {}) =>
  `/api/v1/hosts/${encodeURIComponent(at.hostId)}/files/${name}?${Object.entries({ worktree: at.worktreeId, ...query })
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`

/** Searching takes long in a large repository. */
export const FIND_MS = 30_000
