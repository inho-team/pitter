import { type ReactNode } from 'react'
import type { WhoAmI } from '@pitter/protocol'
import { type PitterStore, type PaneTab } from '../../api/store.js'
import { type Lang } from '../../i18n/index.js'

export type AppProps = {
  store: PitterStore
  version: string
  /** 탭 본문(터미널 분할 보기). 시험에서는 xterm 없이 바꿔 끼운다. */
  /** visible은 화면에 보이는지, focused는 그중 지금 쓰는 그룹인지다. */
  renderTab?: (tab: PaneTab, visible: boolean, focused: boolean) => ReactNode
  /** 등록한 기기(넓은 화면 태블릿 등)에서는 폰 접속 설정을 열지 않는다(로컬 창 API만 있다). */
  who?: WhoAmI
  /** 화면 언어(기기마다 따로 둔다). 설정 General에서 바꾼다. */
  lang?: Lang
  onLang?(l: Lang): void
}

/** 맥이 아니면 단축키를 Ctrl·Shift로 적는다. */
export const keyHint = (keys: string) =>
  navigator.platform.startsWith('Mac') ? keys : keys.replace(/[⌘⌃]/, 'Ctrl+').replace('⇧', 'Shift+')

export const headButton = {
  width: 28,
  height: 28,
  borderRadius: 8,
  color: 'var(--muted)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
} as const

/** 새 터미널 탭 이름: 저장소 이름(시안 `zsh · st`의 st 자리). */
export function worktreeTitle(store: PitterStore, ref: { hostId: string; worktreeId: string }): string {
  for (const repo of store.get().trees[ref.hostId] ?? [])
    if (repo.worktrees.some((w) => w.id === ref.worktreeId)) return `zsh · ${repo.name}`
  return 'zsh'
}
