import type { Pane, DeviceTab, ViewName } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import { type EmulatorDeviceSummary, type LogSource } from '@pitter/protocol'
import { sceneTabId, sceneTab, newId, withoutPane } from './helpers.js'
import type { StoreContext } from './context.js'

export function deviceActions(ctx: StoreContext) {
  return {
    openDevice: async (hostId: string, device: EmulatorDeviceSummary): Promise<void> => {
      const same = ctx.state.tabs.find((t) => t.kind === 'device' && t.hostId === hostId && t.deviceId === device.id)
      if (same) return ctx.set({ activeTabId: same.id })
      ctx.openTab({
        id: newId('device'),
        kind: 'device',
        hostId,
        deviceId: device.id,
        title: device.name,
        platform: device.platform,
      })
    },
    /** 컴퓨터의 화면 탭을 연다. 같은 기기의 탭이 있으면 그 탭으로 간다. */
    openScreen: (hostId: string): void => {
      const same = ctx.state.tabs.find((t) => t.kind === 'screen' && t.hostId === hostId)
      if (same) return ctx.set({ activeTabId: same.id })
      const host = ctx.state.hosts.find((h) => h.id === hostId)
      if (host) ctx.openTab({ id: newId('screen'), kind: 'screen', hostId, title: host.name })
    },
    /** 3D 장면 탭을 연다. 이름이 없으면 장면 목록이다. */
    openScene: (name?: string, title = ''): void => {
      const id = name === undefined ? 'scenes' : sceneTabId(name)
      if (ctx.state.tabs.some((t) => t.id === id)) return ctx.actions().activate(id)
      const scene = ctx.state.scenes.find((s) => s.name === name)
      if (name === undefined) ctx.openTab({ id, kind: 'scene', title })
      else if (scene) ctx.openTab(sceneTab(scene))
    },
    /** 작업 화면 탭을 연다. 이미 열었으면 그 탭으로 간다. jobId는 영상에서 고를 작업이다. */
    openView: (view: ViewName, title: string, jobId?: string): void => {
      const id = `view-${view}`
      const pick = jobId === undefined ? {} : { pick: { id: jobId } }
      if (!ctx.state.tabs.some((t) => t.id === id)) return ctx.openTab({ id, kind: 'view', view, title, ...pick })
      if (jobId !== undefined) ctx.set({ tabs: ctx.state.tabs.map((t) => (t.id === id ? { ...t, ...pick } : t)) })
      ctx.actions().activate(id)
    },
    deleteScene: async (name: string): Promise<void> => {
      try {
        ctx.syncScenes(await ctx.client.scenes.remove(name))
      } catch (e) {
        ctx.notify(e)
      }
    },
    /** 로그 탭을 연다. 이미 있으면 그 탭의 출처를 바꾼다. title은 출처의 이름이다. */
    openLog: (source: LogSource, title: string): void => {
      const same = ctx.state.tabs.find((t) => t.kind === 'log')
      if (!same) return ctx.openTab({ id: newId('log'), kind: 'log', source, title })
      ctx.set({
        tabs: ctx.state.tabs.map((t) => (t.id === same.id ? { ...same, source, title } : t)),
        activeTabId: same.id,
      })
    },
    /**
     * 기기 탭의 화면 세션을 열어 세션 id를 돌려준다. 폰 화면이면 phone을 실어 폰 크기로 연다
     * (외부 리스너는 body와 상관없이 폰 크기로 연다). 실패는 칸이 상태로 보이도록 던진다.
     */
    openDeviceSession: async (tab: Pick<DeviceTab, 'hostId' | 'deviceId'>, opts: { phone?: boolean } = {}) =>
      (await ctx.client.devices.open(tab.hostId, tab.deviceId, opts.phone ? { phone: true } : {})).session,
    /** 기기 자체를 끈다(그 기기를 쓰는 orca 칸·에이전트도 끊긴다). 실패는 알리고 다시 던진다. */
    shutdownDevice: async (tab: Pick<DeviceTab, 'hostId' | 'deviceId'>): Promise<void> => {
      try {
        await ctx.client.devices.shutdown(tab.hostId, tab.deviceId)
      } catch (e) {
        ctx.notify(e)
        throw e
      }
    },
    closeTerminal: (pane: Pane) => {
      const at = ctx.state.tabs.findIndex(
        (t) => t.kind === 'terminal' && t.panes.some((p) => paneKey(p) === paneKey(pane)),
      )
      ctx.actions().rememberKilled(pane)
      if (at >= 0) ctx.actions().rememberClosed({ id: newId('tab'), kind: 'terminal', panes: [pane], sizes: [1] }, at)
      ctx.sessions.get(paneKey(pane))?.dispose()
      ctx.client.send({ v: 1, type: 'terminal.close', hostId: pane.hostId, terminalId: pane.terminalId })
      const tabs = ctx.state.tabs
        .map((t) => {
          if (t.kind !== 'terminal') return t
          return t.panes.some((p) => paneKey(p) === paneKey(pane)) ? withoutPane(t, pane) : t
        })
        .filter((t) => t.kind !== 'terminal' || t.panes.length > 0)
      const activeTabId = tabs.some((t) => t.id === ctx.state.activeTabId) ? ctx.state.activeTabId : tabs.at(-1)?.id
      ctx.set({ tabs, ...ctx.moved(activeTabId) })
      void ctx.refreshTree(pane.hostId)
    },
    /** 비서는 선택한 프로젝트와 무관하게 서버에 연결된 메인 대화 하나만 연다. */
  }
}
