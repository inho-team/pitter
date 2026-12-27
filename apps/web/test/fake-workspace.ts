import type {
  BaseRefs,
  CreatedWorktree,
  CreateWorktree,
  RemovalCheck,
  RemoveWorktree,
  GitAction,
  GitCompare,
  GitHistory,
  GitStatus,
  DiscardRequest,
  DiscardResult,
  ResolveConflictRequest,
  ResolveConflictResult,
  ChangeFileResult,
  FoundFiles,
  FoundText,
  SearchTextRequest,
  WriteFileRequest,
} from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

/** 지워도 잃을 것이 없는 상태. */
export const safeRemoval: RemovalCheck = {
  name: 'feat/desktop-tabs',
  branch: 'feat/desktop-tabs',
  changes: 0,
  unpushed: 0,
  localOnly: { count: 0, samples: [], complete: true },
  complete: true,
  sessions: 0,
  terminals: 0,
  token: 'seen',
}

const [OID_A, OID_B] = ['a'.repeat(40), 'b'.repeat(40)]

export function fakeWorkspace() {
  const gitCalls: { hostId: string; worktreeId: string; action: GitAction }[] = []
  const reads: string[] = []
  const discards: DiscardRequest[] = []
  const git: {
    status: GitStatus
    history: GitHistory
    compare?: GitCompare
    discarded?: DiscardResult
    fail?: Error
    /** 충돌 해결 요청과, force가 아닐 때의 답. */
    resolves: ResolveConflictRequest[]
    resolved?: ResolveConflictResult['state']
    /** git이 무시하는 경로. */
    ignored?: string[]
  } = { status: sampleStatus(), history: sampleHistory(), resolves: [] }
  /** 디스크의 파일. 시험이 바꾸면 에이전트가 고친 것과 같다. */
  const files: {
    disk: Record<string, string>
    writes: WriteFileRequest[]
    missing?: boolean
    fail?: Error
    /** 만들기·이름 바꾸기·지우기 기록과 그 답. */
    changes: string[]
    changed?: 'exists'
    find: (query: string, signal: AbortSignal) => Promise<FoundFiles>
    search: (a: SearchTextRequest, signal: AbortSignal) => Promise<FoundText>
  } = {
    disk: {},
    writes: [],
    changes: [],
    find: async () => ({ files: [], truncated: false }),
    search: async () => ({ files: [], total: 0, truncated: false }),
  }
  const changeFile = async (line: string): Promise<ChangeFileResult> => {
    files.changes.push(line)
    if (files.fail) throw files.fail
    return { state: files.changed ?? 'done' }
  }
  const worktrees: {
    calls: CreateWorktree[]
    refs: BaseRefs
    create: () => Promise<CreatedWorktree>
    check: RemovalCheck
    removals: RemoveWorktree[]
    remove: () => ReturnType<PitterClient['worktrees']['remove']>
  } = {
    calls: [],
    check: safeRemoval,
    removals: [],
    remove: async () => ({ state: 'removed', branch: 'kept', scriptSkipped: false }),
    refs: { defaultRef: 'main', refs: ['main', 'origin/main', 'feat/x'] },
    create: async () => ({ worktreeId: 'wt-new', branch: 'fix', setupSkipped: false, baseChanged: false }),
  }
  const api = {
    worktrees: {
      move: async (_host, { status, order }) => ({
        position: status ? { status, order: order ?? 0, updatedAt: 1 } : null,
      }),
      pin: async (_host, _worktree, pinned) => ({ pinned }),
      merged: async () => [],
      checkRemoval: async () => worktrees.check,
      remove: async (_h, w) => {
        worktrees.removals.push(w)
        return await worktrees.remove()
      },
      refs: async (_h, _r, query) => ({
        ...worktrees.refs,
        refs: worktrees.refs.refs.filter((x) => x.includes(query)),
      }),
      create: async (_h, w) => {
        worktrees.calls.push(w)
        return await worktrees.create()
      },
    },
    git: {
      status: async (hostId, worktreeId) => {
        reads.push(`status:${hostId}/${worktreeId}`)
        return git.status
      },
      history: async () => git.history,
      branches: async () => [
        { name: 'main', kind: 'local', current: true },
        { name: 'feat/x', kind: 'local', current: false },
        { name: 'origin/main', kind: 'remote', current: false },
      ],
      commitDraft: async () => ({ kind: 'disabled' }) as const,
      blame: async () => ({ kind: 'unavailable' }) as const,
      diff: async (_h, _w, path) =>
        path.endsWith('.png')
          ? { kind: 'binary', tooLarge: false }
          : { kind: 'text', original: 'a\nb\n', modified: 'a\nc\n' },
      compare: async (_h, _w, base) => {
        reads.push(`compare:${base ?? ''}`)
        return git.compare ?? { state: 'ready', base: base ?? 'main', mergeBase: OID_A, head: OID_B, files: [] }
      },
      compareDiff: async (_h, _w, a) => {
        reads.push(`compareDiff:${a.oldPath ?? ''}>${a.path}`)
        return { kind: 'text', original: 'a\nb\n', modified: 'a\nc\n' }
      },
      ignored: async (_h, _w, paths) => {
        reads.push(`ignored:${paths.join(',')}`)
        return paths.filter((p) => git.ignored?.includes(p))
      },
      checkpoints: async () => ({ entries: [], files: [], commits: 0, token: '', error: 'unsupported' }),
      discardable: async () => ({
        files: git.status.changes.filter((c) => !c.conflict).map((c) => ({ ...c, token: `t-${c.path}` })),
      }),
      discard: async (_h, a) => {
        discards.push(a)
        if (git.fail) throw git.fail
        return git.discarded ?? { state: 'discarded', kept: [] }
      },
      resolve: async (_h, a) => {
        git.resolves.push(a)
        if (git.fail) throw git.fail
        return { state: a.force ? 'resolved' : (git.resolved ?? 'resolved') }
      },
      act: async (hostId, worktreeId, action) => {
        if (git.fail) throw git.fail
        gitCalls.push({ hostId, worktreeId, action })
        return { ok: true }
      },
    },
    files: {
      list: async (_h, _w, path) => {
        reads.push(`list:${path}`)
        return path === ''
          ? [
              { name: 'README.md', dir: false, link: false },
              { name: 'docs', dir: true, link: false },
              { name: '.git', dir: false, link: false },
            ]
          : [{ name: 'a.md', dir: false, link: false }]
      },
      read: async (_h, _w, path) => {
        reads.push(`read:${path}`)
        const content = files.disk[path] ?? `# ${path}\n`
        const truncated = path.startsWith('big')
        return { path, content, truncated, size: 9, ...(truncated ? {} : { version: `v:${content}` }) }
      },
      format: async () => ({ kind: 'skipped' }),
      write: async (_h, a) => {
        files.writes.push(a)
        if (files.fail) throw files.fail
        const now = files.disk[a.path] ?? `# ${a.path}\n`
        if (files.missing && !a.recreate) return { state: 'conflict', reason: 'missing' }
        if (!files.missing && a.version !== `v:${now}`) return { state: 'conflict', reason: 'changed' }
        files.disk[a.path] = a.content
        return { state: 'saved', version: `v:${a.content}` }
      },
      create: (_h, { path }) => changeFile(`create ${path}`),
      createFolder: (_h, { path }) => changeFile(`createFolder ${path}`),
      rename: (_h, { from, to }) => changeFile(`rename ${from} ${to}`),
      remove: (_h, { path, folder }) => changeFile(`remove ${path} ${folder}`),
      find: (_h, _w, query, signal) => files.find(query, signal),
      search: (_h, a, signal) => files.search(a, signal),
    },
  } satisfies Partial<PitterClient>
  return { api, controls: { files, worktrees, discards, git, gitCalls, reads } }
}
export const C1 = '1'.repeat(40)
export const C2 = '2'.repeat(40)

export const sampleStatus = (over: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'main',
  head: C1,
  hasUpstream: true,
  ahead: 1,
  behind: 0,
  operation: 'unknown',
  changes: [
    { path: 'docs/a.md', status: 'M', area: 'staged', added: 42, removed: 3 },
    { path: 'docs/b.md', status: 'A', area: 'staged', added: 88 },
  ],
  ...over,
})

export const sampleHistory = (): GitHistory => ({
  hasMore: false,
  commits: [
    {
      id: C1,
      shortId: '1111111',
      parents: [C2],
      subject: 'docs: tidy',
      message: 'docs: tidy',
      time: Date.now(),
      refs: [{ name: 'main', kind: 'head' }],
    },
    {
      id: C2,
      shortId: '2222222',
      parents: [],
      subject: 'init',
      message: 'init',
      time: Date.now() - 3_600_000,
      refs: [{ name: 'origin/main', kind: 'remote' }],
    },
  ],
})
