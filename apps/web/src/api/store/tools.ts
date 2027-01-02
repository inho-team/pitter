import { uiText } from '../../i18n/server-text.js'
import type { Pane, AgentTab, DiffSource, FileTab, Tab, WorktreeRef } from '../store-types.js'
import { createRemoteFileTools } from '../remote-files.js'
import { createConnectionTools } from '../connection-tools.js'
import { createTabTools } from '../tab-tools.js'
import { connectionIdOf, isSshHost } from '../terminal-id.js'
import { isFileOf, diffKey, newId, worktreeOf } from './helpers.js'
import type { StoreActions } from './actions.js'
import { type StoreState } from './state.js'
import { type StoreData } from './data.js'

export function createTools(ctx: StoreState & StoreData & { actions: () => StoreActions }) {
  const findTab = (hostId: string, terminalId: string) =>
    ctx.state.tabs.find(
      (t) => t.kind === 'terminal' && t.panes.some((p) => p.hostId === hostId && p.terminalId === terminalId),
    )
  const agentTab = (tabId: string) => {
    const tab = ctx.state.tabs.find((t) => t.id === tabId)
    return tab?.kind === 'agent' ? tab : undefined
  }
  const patchTab = (tabId: string, patch: Partial<AgentTab>) =>
    ctx.set({ tabs: ctx.state.tabs.map((t) => (t.id === tabId && t.kind === 'agent' ? { ...t, ...patch } : t)) })
  const permanent = (tab: FileTab): FileTab => {
    const { preview: _, ...kept } = tab
    return kept
  }
  const keepFile = (id: string) => {
    if (ctx.state.tabs.some((t) => t.id === id && t.kind === 'file' && t.preview))
      ctx.set({ tabs: ctx.state.tabs.map((t) => (t.id === id && t.kind === 'file' ? permanent(t) : t)) })
  }
  const openTab = (tab: Tab) => {
    ctx.layout?.focusChanged()
    ctx.set({ tabs: [...ctx.state.tabs, tab], activeTabId: tab.id })
  }

  /** 파일(또는 그 diff)을 가운데 탭으로 연다. 같은 파일·같은 보기 탭이 있으면 그 탭을 앞으로. */
  const openFile = (
    ref: WorktreeRef,
    path: string,
    diff?: DiffSource,
    line?: number,
    preview = false,
    column?: number,
  ): string => {
    const at = line === undefined ? {} : { at: { line, ...(column ? { column } : {}) } }
    const same = ctx.state.tabs.find(
      (t): t is FileTab => isFileOf(ref)(t) && t.path === path && diffKey(t.diff) === diffKey(diff),
    )
    if (same) {
      const now = { ...(preview ? same : permanent(same)), ...(diff ? { diff } : {}), ...at }
      ctx.set({ tabs: ctx.state.tabs.map((t) => (t.id === same.id ? now : t)), activeTabId: same.id })
      return same.id
    }
    const id = newId('file')
    const tab: FileTab = { id, kind: 'file', ...ref, path, ...(diff ? { diff } : {}), ...at }
    if (preview && !diff) {
      tab.preview = true
      const previous = ctx.state.tabs.find((t) => isFileOf(ref)(t) && t.preview && !ctx.state.drafts[t.id])
      if (previous) {
        ctx.layout?.focusChanged()
        ctx.set({ tabs: ctx.state.tabs.map((t) => (t === previous ? tab : t)), activeTabId: id })
        return id
      }
    }
    openTab(tab)
    return id
  }
  const readOptions = async (tab: Pick<AgentTab, 'hostId' | 'agent' | 'sessionId' | 'worktreeId'>) => {
    const reqId = newId('req')
    if (ctx.state.disconnected) throw new Error(uiText('storeError.reconnecting'))
    const answer = ctx.request(reqId)
    ctx.client.send({
      v: 1,
      type: 'agent.options',
      reqId,
      hostId: tab.hostId,
      ...(tab.sessionId
        ? { sessionId: tab.sessionId, agent: tab.agent }
        : { agent: tab.agent, ...(tab.worktreeId ? { worktreeId: tab.worktreeId } : {}) }),
    })
    const m = await answer
    if (m.type !== 'agent.optionsResult') throw new Error(uiText('storeError.models'))
    return m
  }
  const ssh = createConnectionTools({
    client: ctx.client.connections,
    files: ctx.client.remoteFiles,
    get: () => ctx.state,
    set: ctx.set,
    notify: ctx.notify,
    openFilesTab: (id) => ctx.actions().openFilesTab(id),
    attach: (hostId, terminalId, title) => ctx.actions().attachTerminal(hostId, terminalId, title),
  })
  const remoteFiles = createRemoteFileTools({
    client: ctx.client.remoteFiles,
    openFiles: ssh.openFiles,
    setTransfers: (transfers) => ctx.set({ transfers }),
    notify: ctx.notify,
  })
  /** 이 칸과 같은 곳에 새 터미널을 만든다. 만들 곳이 없거나 사용자가 그만두면 undefined. */
  const createLike = async (pane: Pane): Promise<{ terminalId: string; worktreeId?: string } | undefined> => {
    if (isSshHost(pane.hostId)) return ssh.openShell(connectionIdOf(pane.hostId))
    const worktreeId = worktreeOf(ctx.state, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId
    if (!worktreeId) return undefined
    const terminalId = await ctx
      .actions()
      .createTerminal({ hostId: pane.hostId, worktreeId }, ctx.actions().cwdOf(pane))
    return { terminalId, worktreeId }
  }

  const tabTools = createTabTools({
    client: ctx.client,
    get: () => ctx.state,
    set: ctx.set,
    refreshTree: ctx.refreshTree,
    worktreeOf: (hostId, terminalId) => worktreeOf(ctx.state, hostId, terminalId),
    createTerminal: (ref, cwd) => ctx.actions().createTerminal(ref, cwd),
    openShell: ssh.openShell,
    closeTerminal: (pane) => ctx.actions().closeTerminal(pane),
    openFile: (t) => void ctx.actions().openFile(t, t.path, t.diff, t.at?.line),
    openBrowser: (url) => ctx.actions().openBrowser(url),
    leaveTab: (id) => ctx.actions().leaveTab(id),
    hasRoom: (id) => ctx.actions().hasRoom(id),
  })

  return {
    findTab,
    agentTab,
    patchTab,
    permanent,
    keepFile,
    openTab,
    openFile,
    readOptions,
    ssh,
    remoteFiles,
    createLike,
    tabTools,
  }
}
export type StoreTools = ReturnType<typeof createTools>
