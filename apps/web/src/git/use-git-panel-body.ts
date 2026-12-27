import type { GitAction, GitActionResult, GitChange } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import type { DiffSource, WorktreeRef } from '../api/store.js'
import { useKept } from './kept.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { useGit, type GitView } from './useGit.js'

export type GitPanelProps = {
  client: PitterClient
  worktree: WorktreeRef | undefined
  notify(e: unknown): void
  onCheckout?(worktree: WorktreeRef): void
  /** 변경 파일을 누르면 가운데에 diff 탭을 연다. */
  onOpenDiff(path: string, source: DiffSource): void
  /** App이 배지용으로 이미 읽고 있으면 그것을 쓴다. */
  view?: GitView
  /** 커밋 그래프 위에 놓을 것(PR과 메모). */
  review?: ((git: GitView) => ReactNode) | undefined
  /** 충돌로 멈췄을 때 브랜치 줄 아래에 놓을 것. 없으면 여기서는 풀 수 없다고 알린다. */
  conflict?: ((at: { git: GitView; run(action: GitAction): Promise<unknown>; busy: boolean }) => ReactNode) | undefined
  /** 폰 전체 화면: 커밋 줄도 손가락 크기(44)로 그린다. */
  touch?: boolean
}

const NOTES = ['conflicted', 'empty', 'autostash-conflict', 'rebase-empty', 'stopped', 'stale'] as const
/** 결과 줄: note가 있으면 경고(충돌·빈 커밋·stash 남음), 없으면 동작별 완료 문구. */
export function resultLine(t: Translate, action: GitAction, r: GitActionResult): { text: string; warn: boolean } {
  if (r.note) {
    const known = NOTES.find((n) => n === r.note)
    return { text: known ? t(`git.note.${known}`) : r.note, warn: true }
  }
  return { text: resultText(t, action), warn: false }
}

function resultText(t: Translate, action: GitAction): string {
  switch (action.op) {
    case 'fetch':
      return t('git.fetched')
    case 'pull':
      return t('git.pulled')
    case 'push':
      return t('git.pushed')
    case 'commit':
      return action.push ? `${t('git.committed')} · ${t('git.pushed')}` : t('git.committed')
    case 'switch':
      return t('git.switched', { name: action.name })
    case 'continue':
      return t('conflict.continued')
    case 'abort':
      return t('conflict.aborted')
    default:
      return t('git.done')
  }
}

export function useGitPanelBody({
  client,
  worktree,
  notify,
  onOpenDiff,
  onCheckout,
  view,
  review,
  conflict,
  touch,
}: GitPanelProps) {
  const { t } = useI18n()
  const own = useGit(client, view ? undefined : worktree, { full: true, onError: notify })
  const git = view ?? own
  const [menu, setMenu] = useState(false)
  const [result, setResult] = useState<{ text: string; warn: boolean } | undefined>()
  const [selected, setSelected] = useState<string | undefined>()
  const [message, setMessage] = useKept(client, worktree, 'message', '')
  const [description, setDescription] = useKept(client, worktree, 'description', '')
  const [busy, setBusy] = useState(false)
  const [discarding, setDiscarding] = useState<{ first?: GitChange }>()
  const [compare, setCompare] = useKept(client, worktree, 'compare', false)

  if (!worktree) return t('git.noWorktree')
  const { status, history, branches } = git
  if (!status) return t('git.loading')

  const run = async (action: GitAction) => {
    setBusy(true)
    const r = await git.act(action)
    if (r && (action.op === 'switch' || action.op === 'checkout')) onCheckout?.(worktree)
    setBusy(false)
    setResult(r ? resultLine(t, action, r) : undefined)
    return r
  }
  const staged = status.changes.filter((c) => c.area === 'staged')
  const conflicts = status.changes.some((c) => c.conflict)
  const branchName = status.branch ?? t('git.detached')
  const commit = history?.commits.find((c) => c.id === selected)
  /** orca는 원격 브랜치 위로만 rebase한다. */
  const remoteRef = commit?.refs.find((r) => r.kind === 'remote' && !r.name.endsWith('/HEAD'))?.name
  // 충돌한 파일을 스테이지하면 확인 없이 해결됨이 된다. 충돌은 위에서 푼다.
  const stageable = [...new Set(status.changes.filter((c) => !c.conflict).map((c) => c.path))]
  const fullMessage = description.trim() ? `${message.trim()}\n\n${description.trim()}` : message.trim()
  const doCommit = async (push: boolean) => {
    const ok = await run({ op: 'commit', message: fullMessage, ...(push ? { push: true } : {}) })
    if (ok) {
      setMessage('')
      setDescription('')
    }
  }

  return {
    client,
    worktree,
    notify,
    onOpenDiff,
    review,
    conflict,
    touch,
    t,
    git,
    menu,
    setMenu,
    result,
    selected,
    setSelected,
    message,
    setMessage,
    description,
    setDescription,
    busy,
    discarding,
    setDiscarding,
    compare,
    setCompare,
    status,
    history,
    branches,
    run,
    staged,
    conflicts,
    branchName,
    commit,
    remoteRef,
    stageable,
    doCommit,
  }
}

export type GitPanelBodyModel = Exclude<ReturnType<typeof useGitPanelBody>, string>
