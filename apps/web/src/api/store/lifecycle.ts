import type { WorktreeRef } from '../store-types.js'
import { type ServerMessage } from '@pitter/protocol'
import { uiText } from '../../i18n/server-text.js'
import { withLists } from '../response.js'
import type { StoreContext } from './context.js'

export function lifecycleActions(ctx: StoreContext & { onMessage: (m: ServerMessage) => void }) {
  return {
    workspaceModels: async (ref: WorktreeRef, agent: string) => (await ctx.readOptions({ ...ref, agent })).models,

    get: () => ctx.state,
    subscribe: (l: () => void) => {
      ctx.listeners.add(l)
      return () => ctx.listeners.delete(l)
    },
    client: ctx.client,
    /** 터미널 화면이 서버 메시지를 받는다. */
    onTerminalMessage: (l: (m: ServerMessage) => void) => {
      ctx.terminalListeners.add(l)
      return () => ctx.terminalListeners.delete(l)
    },
    /** Tabs left open last time have not all come back yet. */
    restoring: () => ctx.layout?.restoring() ?? false,
    start: () => {
      // Channel tabs come back at once, without waiting for a device.
      if (ctx.layout?.restoring()) ctx.set({ hosts: ctx.state.hosts })
      const off = ctx.client.onMessage(ctx.onMessage)
      void ctx.client
        .listHosts()
        .then((hosts) => {
          if (ctx.pushed.hosts) return
          if (!Array.isArray(hosts)) throw new Error(uiText('errors.failed'))
          ctx.set({ hosts })
          for (const h of hosts)
            if (h.state === 'connected' || h.daemon?.state === 'connected') void ctx.refreshTree(h.id)
        })
        .catch(ctx.notify)
      void ctx.client.teams
        .list()
        .then((snap) => {
          if (!ctx.pushed.teams) ctx.setTeams(withLists(snap, 'teams', 'members'))
        })
        .catch(ctx.notify)
      void ctx.client.tickets
        .list()
        .then((snap) => {
          if (!ctx.pushed.tickets) ctx.set({ tickets: withLists(snap, 'tickets').tickets })
        })
        .catch(ctx.notify)
      void ctx.client.workflows
        .list()
        .then((snap) => {
          if (ctx.pushed.workflows) return
          const { workflows, runs } = withLists(snap, 'workflows', 'runs')
          ctx.set({ workflows, runs })
        })
        .catch(ctx.notify)
      void ctx.client.video
        .snapshot()
        .then((snap) => {
          if (!ctx.pushed.video) ctx.set({ videoJobs: snap.jobs, videoStatus: snap.status })
        })
        // 옛 서버에는 영상 API가 없다. 화면이 준비물 없음으로 보인다.
        .catch(() => {})
      void ctx.ssh.loadConnections()
      return off
    },
    refreshTree: ctx.refreshTree,
  }
}
