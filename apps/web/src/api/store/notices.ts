import { type Alert } from '@pitter/protocol'
import type { StoreContext } from './context.js'

export function noticesActions(ctx: StoreContext) {
  return {
    selectApproval: (selectedApproval: string) => ctx.set({ selectedApproval }),
    dismissNotice: (id: string) => ctx.set({ notices: ctx.state.notices.filter((n) => n.id !== id) }),
    /** 서버 알림(원격 데스크톱이 OS 알림으로 띄운다). 구독을 푸는 함수를 돌려준다. */
    onAlert: (cb: (a: Alert) => void) => {
      ctx.alertSubs.add(cb)
      return () => void ctx.alertSubs.delete(cb)
    },
    notify: ctx.notify,
    addHost: async (name: string, code: string) => {
      await ctx.client.addHost(name, code)
      ctx.set({ hosts: await ctx.client.listHosts() })
    },
    addLocalHost: async (name: string) => {
      await ctx.client.addLocalHost(name)
      ctx.set({ hosts: await ctx.client.listHosts() })
    },
  }
}
