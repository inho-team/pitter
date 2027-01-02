import type { DiffSource, WorktreeRef } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { createRooms } from '../room-tools.js'
import { createGroups, newGroupId } from '../group-tools.js'
import { ApiFailure } from '../client.js'
import { createDrafts, unsaved } from '../drafts.js'
import { isFileOf, isUnder, browserTabId, newId, placeOf } from './helpers.js'
import type { StoreContext } from './context.js'

export function tabsActions(ctx: StoreContext) {
  let reading = 0
  return {
    loadDatabases: async () => {
      const version = ++reading
      const databases = await ctx.client.database.list()
      if (version !== reading) return
      ctx.set({
        databases,
        tabs: ctx.state.tabs.map((tab) => {
          if (tab.kind !== 'db-query') return tab
          const db = databases.find((c) => c.id === tab.dbId)
          if (!db) return tab
          const changed = ctx.state.databases.find((c) => c.id === tab.dbId)?.revision !== db.revision
          return { ...tab, title: db.name, production: db.production, status: changed ? 'closed' : tab.status }
        }),
      })
    },
    openQuery: (db: import('@pitter/protocol').DbConnection) =>
      ctx.openTab({
        kind: 'db-query',
        dbId: db.id,
        id: newId('db'),
        title: db.name,
        production: db.production,
        status: 'closed',
      }),
    queryStatus: (id: string, status: 'connecting' | 'open' | 'failed' | 'closed') =>
      ctx.set({
        tabs: ctx.state.tabs.map((tab) => (tab.kind === 'db-query' && tab.id === id ? { ...tab, status } : tab)),
      }),

    closeTabs: (ids: string[]) => {
      for (const id of ids)
        if (!unsaved(ctx.state.drafts[id]) && !ctx.state.tabs.find((t) => t.id === id)?.pinned)
          ctx.actions().closeTab(id)
    },
    /** 탭을 닫으면 Pitter 화면에서만 빠진다(orca 터미널은 그대로). 붙어 있던 칸은 detach만 보낸다. */
    closeTab: (tabId: string) => {
      const closing = ctx.state.tabs.find((t) => t.id === tabId)
      if (closing) ctx.actions().rememberClosed(closing, ctx.state.tabs.indexOf(closing))
      if (closing?.kind === 'terminal') {
        const gaps = { ...ctx.state.gaps }
        for (const p of closing.panes) {
          ctx.sessions.get(paneKey(p))?.dispose()
          delete gaps[paneKey(p)]
        }
        ctx.set({ gaps })
      }
      if (closing?.kind === 'agent' && closing.sessionId)
        ctx.agentSessions.get(paneKey({ hostId: closing.hostId, terminalId: closing.sessionId }))?.dispose()
      if (closing?.kind === 'browser') {
        ctx.closedPages.add(closing.pageId)
        void ctx.client.browser.close(closing.pageId).catch((e: unknown) => {
          // 페이지가 먼저 스스로 닫혔을 수 있다.
          if (!(e instanceof ApiFailure && e.error.code === 'page_closed')) ctx.notify(e)
        })
      }
      const tabs = ctx.state.tabs.filter((t) => t.id !== tabId)
      const { of } = ctx.state.groups
      const beside = tabs.filter((t) => of[t.id] === of[tabId]).map((t) => t.id)
      const activeTabId =
        ctx.state.activeTabId === tabId ? (ctx.tabTools.lastViewed(beside) ?? tabs.at(-1)?.id) : ctx.state.activeTabId
      const { [tabId]: _, ...drafts } = ctx.state.drafts
      ctx.set({ tabs, drafts, ...ctx.moved(activeTabId) })
    },
    ...ctx.tabTools,
    ...ctx.ssh,
    ...ctx.remoteFiles,
    /** 저장한 서버의 파일 탭을 연다. 이미 있으면 그 탭으로 간다. */
    openFilesTab: (connectionId: string): void => {
      const same = ctx.state.tabs.find((t) => t.kind === 'files' && t.connectionId === connectionId)
      if (same) return ctx.actions().activate(same.id)
      const title =
        ctx.state.ssh.connections.find((c) => c.id === connectionId)?.name ??
        ctx.state.ssh.temporary?.find((c) => c.id === connectionId)?.name ??
        ''
      ctx.openTab({ id: newId('files'), kind: 'files', connectionId, title })
    },
    /** 저장한 서버의 글 파일을 연다. 이미 열었으면 그 탭으로 간다. */
    openRemoteFile: (connectionId: string, path: string): void => {
      const same = ctx.state.tabs.find(
        (t) => t.kind === 'remote-file' && t.connectionId === connectionId && t.path === path,
      )
      if (same) return ctx.actions().activate(same.id)
      ctx.openTab({ id: newId('rfile'), kind: 'remote-file', connectionId, path, title: path.split('/').at(-1)! })
    },
    ...createGroups({
      get: () => ctx.state,
      set: ctx.set,
      closeTabs: (ids) => ctx.actions().closeTabs(ids),
      newId: newGroupId,
    }),
    ...createRooms({
      get: () => ctx.state,
      set: ctx.set,
      newId: () => newId('room'),
      activate: (id) => ctx.actions().activate(id),
      openTab: ctx.openTab,
      recentTabs: ctx.tabTools.recentTabs,
      splitTab: (tab, edge, target) => ctx.actions().splitTab(tab, edge, target),
      joinTab: (tab, group) => ctx.actions().joinTab(tab, group),
    }),
    keepFile: ctx.keepFile,
    ...createDrafts({
      client: ctx.client,
      withFiles: ctx.remoteFiles.withFiles,
      keepFile: ctx.keepFile,
      get: () => ctx.state,
      set: ctx.set,
      closeTab: (id) => ctx.actions().closeTab(id),
    }),
    /** 새 브라우저 탭을 열고 그 탭으로 간다. split이면 옆 그룹에 연다. 실패 이유는 화면이 알맞은 언어로 알린다. */
    openBrowser: async (
      url = ctx.state.browserPrefs.home || 'about:blank',
      options?: { background: boolean; split: boolean },
      /** localhost를 열 기기. 없으면 보고 있는 워크트리의 기기다. */
      host?: string,
    ) => {
      const source = ctx.state.tabs.find((t) => t.id === ctx.state.activeTabId)
      const page = await ctx.client.browser.open(url, { ...placeOf(ctx.state), ...(host ? { host } : {}) })
      // 바뀐 목록이 먼저 왔으면 탭이 이미 있다.
      if (!ctx.state.browserPages[page.id]) ctx.syncBrowser([...Object.values(ctx.state.browserPages), page])
      const browser = browserTabId(page.id)
      if (options && source && ctx.state.activeTabId !== source.id) return
      if (options?.split && source && ['terminal', 'file', 'agent', 'room'].includes(source.kind))
        return ctx.actions().openBeside(browser, source.id, options.background)
      if (!options?.background || !source) ctx.set({ activeTabId: browser })
    },
    /** 워크트리의 파일을 브라우저 탭에서 미리 본다. */
    openDoc: async ({ hostId, worktreeId }: WorktreeRef, path: string) => {
      const page = await ctx.client.browser.openDoc({ hostId, worktreeId, path })
      if (!ctx.state.browserPages[page.id]) ctx.syncBrowser([...Object.values(ctx.state.browserPages), page])
      ctx.set({ activeTabId: browserTabId(page.id) })
    },
    /** 마지막에 닫은 브라우저 탭을 다시 열고 그 탭으로 간다. */
    reopenBrowser: async () => {
      const page = await ctx.client.browser.reopen()
      if (!page) return
      if (!ctx.state.browserPages[page.id]) ctx.syncBrowser([...Object.values(ctx.state.browserPages), page])
      ctx.set({ activeTabId: browserTabId(page.id) })
    },
    /** 에이전트의 브라우저 공간을 탭으로 연다. 이미 열었으면 그 탭으로 간다. */
    openSpace: (spaceId: string) => {
      const id = `space-${spaceId}`
      const space = ctx.state.browserSpaces.find((s) => s.id === spaceId)
      if (!space) return
      if (ctx.state.tabs.some((t) => t.id === id)) return ctx.set({ activeTabId: id })
      ctx.openTab({ id, kind: 'space', spaceId, title: space.name })
    },
    openFile: (ref: WorktreeRef, path: string, diff?: DiffSource, line?: number, column?: number) =>
      ctx.openFile(ref, path, diff, line, false, column),
    previewFile: (ref: WorktreeRef, path: string) => ctx.openFile(ref, path, undefined, undefined, true),
    /** 이름을 바꾼 파일(폴더면 그 아래까지)의 탭이 새 경로를 따라가게 한다. 비교 탭은 Git의 경로라 그대로 둔다. */
    moveFiles: (ref: WorktreeRef, from: string, to: string) =>
      ctx.set({
        tabs: ctx.state.tabs.map((t) =>
          isFileOf(ref)(t) && !t.diff && isUnder(t.path, from) ? { ...t, path: to + t.path.slice(from.length) } : t,
        ),
      }),
    /** 지운 파일의 탭을 닫는다. 저장하지 않은 글이 있으면 남긴다(다시 만들 수 있다). */
    closeRemoved: (ref: WorktreeRef, path: string) => {
      for (const t of ctx.state.tabs)
        if (isFileOf(ref)(t) && !t.diff && isUnder(t.path, path) && !unsaved(ctx.state.drafts[t.id]))
          ctx.actions().closeTab(t.id)
    },
    /** 기기 탭을 연다(같은 기기 탭이 있으면 그 탭으로). 화면 세션은 칸이 openDeviceSession으로 연다. */
  }
}
