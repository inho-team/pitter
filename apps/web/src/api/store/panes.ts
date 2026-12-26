import { uiText } from '../../i18n/server-text.js'
import type { ChatIdentity, Pane, TerminalTab, WorktreeRef } from '../store-types.js'
import {
  paneKey,
  equalizeLayout,
  locate,
  layoutOf,
  replaceNode,
  type Layout,
  type Direction,
} from '../../terminal/pane-layout.js'
import { isOrcaTerminal, isSshHost } from '../terminal-id.js'
import { PaneMemory, shownPane, newId, withoutPane } from './helpers.js'
import type { StoreContext } from './context.js'

export function panesActions(ctx: StoreContext) {
  return {
    attachTerminal: (hostId: string, terminalId: string, title: string, worktreeId?: string) => {
      const existing = ctx.findTab(hostId, terminalId)
      if (existing) {
        ctx.actions().showPane(existing.id, { hostId, terminalId })
        return ctx.actions().activate(existing.id)
      }
      const paneTitle = ctx.state.trees[hostId]
        ?.flatMap((r) => r.worktrees)
        .flatMap((w) => w.terminals)
        .find((t) => t.id === terminalId)?.paneTitle
      ctx.openTab({
        id: newId('tab'),
        kind: 'terminal',
        panes: [
          { hostId, terminalId, title, ...(paneTitle ? { paneTitle } : {}), ...(worktreeId ? { worktreeId } : {}) },
        ],
        sizes: [1],
      })
    },
    /** 워크트리에 새 터미널을 만들어 받은 id를 돌려준다. */
    createTerminal: (ref: WorktreeRef, cwd?: string) =>
      new Promise<string>((resolve, reject) => {
        if (ctx.state.disconnected) return reject(new Error(uiText('storeError.reconnecting')))
        const reqId = newId('req')
        ctx.pendingOpens.set(reqId, { resolve, reject })
        ctx.client.send({
          v: 1,
          type: 'terminal.open',
          reqId,
          hostId: ref.hostId,
          worktreeId: ref.worktreeId,
          ...(cwd ? { cwd } : {}),
        })
      }),
    openTerminal: async (ref: WorktreeRef, title: string) => {
      const terminalId = await ctx.actions().createTerminal(ref)
      ctx.actions().attachTerminal(ref.hostId, terminalId, title, ref.worktreeId)
      void ctx.refreshTree(ref.hostId)
    },
    splitRight: (tabId: string) => ctx.actions().splitPane(tabId, 'right'),
    splitPane: async (tabId: string, direction: Direction, source?: Pane) => {
      const tab = ctx.state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal') return
      const last = source ? tab.panes.find((p) => paneKey(p) === paneKey(source)) : shownPane(tab)
      if (!last) return
      const made = await ctx.createLike(last).catch(ctx.notify)
      if (!made) return
      const { terminalId, worktreeId } = made
      const t = ctx.state.tabs.find((x) => x.id === tabId)
      if (t?.kind !== 'terminal' || !t.panes.some((p) => paneKey(p) === paneKey(last))) {
        ctx.actions().attachTerminal(last.hostId, terminalId, last.title, worktreeId)
        void ctx.refreshTree(last.hostId)
        return
      }
      const pane: Pane = { hostId: last.hostId, terminalId, title: last.title, ...(worktreeId ? { worktreeId } : {}) }
      const index = t.panes.findIndex((p) => paneKey(p) === paneKey(last))
      const share = t.sizes[index]! / 2
      const updated: TerminalTab = {
        ...t,
        panes: [...t.panes, pane],
        sizes: [...t.sizes.map((s, i) => (i === index ? share : s)), share],
        layout: replaceNode(layoutOf(t), last.terminalId, {
          direction,
          ratio: 0.5,
          first: last.terminalId,
          second: terminalId,
        }),
        zoomed: false,
        shown: paneKey(pane),
      }
      ctx.set({ tabs: ctx.state.tabs.map((x) => (x.id === tabId ? updated : x)) })
      void ctx.refreshTree(last.hostId)
    },
    /** 폰 화면에서 볼 칸을 고른다. */
    showPane: (tabId: string, pane: Pick<Pane, 'hostId' | 'terminalId'>) =>
      ctx.set({
        tabs: ctx.state.tabs.map((t) => (t.id === tabId && t.kind === 'terminal' ? { ...t, shown: paneKey(pane) } : t)),
      }),
    terminalMemory: (pane: Pick<Pane, 'terminalId' | 'hostId'>): PaneMemory => {
      const key = paneKey(pane)
      const current = ctx.paneMemory.get(key)
      if (current) return current
      const memory = new PaneMemory()
      ctx.paneMemory.set(key, memory)
      return memory
    },
    ...paneCommands(ctx),
  }
}

async function resumeRequest(ctx: StoreContext, { hostId, terminalId }: Pane, action: 'check' | 'start') {
  if (ctx.state.disconnected) throw new Error(uiText('storeError.lost'))
  const reqId = newId('req')
  const result = ctx.request(reqId)
  const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.response'))), 30000)
  try {
    ctx.client.send({ v: 1, type: 'terminal.resume', hostId, terminalId, action, reqId })
    const m = await result
    if (m.type !== 'terminal.resumeResult') throw new Error(uiText('storeError.response'))
    return m
  } finally {
    clearTimeout(timer)
    ctx.pendingAgent.delete(reqId)
  }
}
function paneCommands(ctx: StoreContext) {
  return {
    quickCommands: async (
      hostId: string,
      add?: import('@pitter/protocol').TerminalQuickCommand,
      change?: import('@pitter/protocol').TerminalQuickChange,
    ) => {
      if (ctx.state.disconnected) throw new Error(uiText('storeError.lost'))
      const reqId = newId('req')
      const result = ctx.request(reqId)
      const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.quick'))), 30000)
      try {
        ctx.client.send({ v: 1, type: 'terminal.quick', reqId, hostId, add, change })
        const message = await result
        if (message.type !== 'terminal.quickResult' || message.hostId !== hostId)
          throw new Error(uiText('storeError.wrongDevice'))
        return message.commands
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    changeBuffer: async ({ hostId, terminalId }: Pane, action: 'clear' | 'reset') => {
      if (!isOrcaTerminal(terminalId)) return
      if (ctx.state.disconnected || !ctx.findTab(hostId, terminalId)) throw new Error(uiText('storeError.terminalLost'))
      const reqId = newId('req')
      const result = ctx.request(reqId)
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.response'))),
        30000,
      )
      try {
        ctx.client.send({ v: 1, type: 'terminal.buffer', reqId, hostId, terminalId, action })
        const m = await result
        if (m.type !== 'terminal.bufferDone' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error(uiText('storeError.wrongTerminal'))
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    setPaneTitle: async ({ hostId, terminalId }: Pane, title: string) => {
      const tab = ctx.findTab(hostId, terminalId)
      if (!tab || ctx.state.disconnected || !isOrcaTerminal(terminalId)) throw new Error(uiText('storeError.check'))
      const reqId = newId('req')
      const result = ctx.request(reqId)
      const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.title'))), 30000)
      try {
        ctx.client.send({ v: 1, type: 'terminal.setPaneTitle', reqId, hostId, terminalId, title })
        const m = await result
        if (m.type !== 'terminal.paneTitle' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error(uiText('storeError.wrongTerminal'))
        if (ctx.findTab(hostId, terminalId)?.id !== tab.id) return
        ctx.set({
          tabs: ctx.state.tabs.map((t) =>
            t.id === tab.id && t.kind === 'terminal'
              ? {
                  ...t,
                  panes: t.panes.map((p) =>
                    p.hostId === hostId && p.terminalId === terminalId ? { ...p, paneTitle: m.title ?? undefined } : p,
                  ),
                }
              : t,
          ),
        })
        void ctx.refreshTree(hostId)
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    setPaneChat: (pane: Pick<Pane, 'hostId' | 'terminalId'>, chat: ChatIdentity | undefined) => {
      const tab = ctx.findTab(pane.hostId, pane.terminalId)
      if (tab?.kind !== 'terminal') return
      const panes = tab.panes.map((p) => (paneKey(p) === paneKey(pane) ? { ...p, chat } : p))
      ctx.set({ tabs: ctx.state.tabs.map((t) => (t === tab ? { ...tab, panes } : t)) })
    },
    equalizePanes: (tabId: string) => {
      const tab = ctx.state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal' || tab.panes.length < 2) return
      const layout = equalizeLayout(layoutOf(tab))
      const { panes } = locate(layout)
      ctx.actions().resizePanes(
        tabId,
        tab.panes.map((p) => {
          const box = panes.get(p.terminalId)!
          return box.w * box.h
        }),
        layout,
      )
    },
    /** 분할한 탭에서 한 칸만 화면에서 뺀다. 터미널은 끝나지 않는다. */
    leavePane: (tabId: string, pane: Pick<Pane, 'hostId' | 'terminalId'>) => {
      const tab = ctx.state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal' || tab.panes.length < 2) return
      const gone = tab.panes.find((p) => paneKey(p) === paneKey(pane))
      if (gone)
        ctx
          .actions()
          .rememberClosed({ id: newId('tab'), kind: 'terminal', panes: [gone], sizes: [1] }, ctx.state.tabs.length)
      ctx.sessions.get(paneKey(pane))?.dispose()
      ctx.set({ tabs: ctx.state.tabs.map((t) => (t === tab ? withoutPane(tab, pane) : t)) })
    },
    canResumePane: async (pane: Pane) => (await resumeRequest(ctx, pane, 'check')).available,
    /** 끝난 터미널 자리에 같은 워크트리(SSH면 같은 서버)의 새 터미널을 연다. */
    restartPane: async (pane: Pane, resume = false) => {
      const { hostId } = pane
      const made = resume ? (await resumeRequest(ctx, pane, 'start')).made : await ctx.createLike(pane)
      if (!made) {
        if (isSshHost(hostId)) return
        throw new Error(uiText('storeError.terminalTree'))
      }
      const { terminalId, worktreeId } = made
      const old = paneKey(pane)
      const tab = ctx.state.tabs.find((t) => t.kind === 'terminal' && t.panes.some((p) => paneKey(p) === old))
      if (tab?.kind !== 'terminal') return ctx.actions().attachTerminal(hostId, terminalId, pane.title, worktreeId)
      const next: Pane = { ...pane, terminalId, ...(worktreeId ? { worktreeId } : {}) }
      ctx.set({
        tabs: ctx.state.tabs.map((t) =>
          t === tab
            ? {
                ...tab,
                panes: tab.panes.map((p) => (paneKey(p) === old ? next : p)),
                layout: replaceNode(layoutOf(tab), pane.terminalId, terminalId),
                shown: paneKey(next),
              }
            : t,
        ),
      })
      void ctx.refreshTree(hostId)
    },
    togglePaneZoom: (tabId: string) =>
      ctx.set({
        tabs: ctx.state.tabs.map((t) =>
          t.id === tabId && t.kind === 'terminal' && t.panes.length > 1 ? { ...t, zoomed: !t.zoomed } : t,
        ),
      }),
    resizePanes: (tabId: string, sizes: number[], layout?: Layout) =>
      ctx.set({
        tabs: ctx.state.tabs.map((t) => (t.id === tabId && t.kind === 'terminal' ? { ...t, sizes, layout } : t)),
      }),
    /**
     * 터미널 칸을 서버 터미널에 붙인다. 스냅샷을 받으면 화면을 지우고 다시 그린다.
     * 느린 화면으로 끊겼거나(slow-client) 기기가 다시 연결되면 스스로 다시 붙는다.
     */
  }
}
