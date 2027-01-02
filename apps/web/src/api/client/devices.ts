import { executionApi } from './execution.js'
import type { DeviceCopied, DeviceInput, DeviceStatus, ScreenInput, ScreenStatus } from '@pitter/protocol'
import type { PitterClient } from './types.js'
import { type Transport } from './transport.js'

export function devices(
  ctx: Transport,
): Pick<PitterClient, 'whoami' | 'logs' | 'machine' | 'remote' | 'devices' | 'screen'> {
  return {
    whoami: () => ctx.call('/api/v1/whoami'),
    logs: { read: (req) => ctx.call('/api/v1/logs/read', { method: 'POST', body: JSON.stringify(req) }) },
    machine: {
      ports: (h) => ctx.call(`${ctx.host(h)}/ports`),
      stopPort: (h, a) => ctx.admin(`${ctx.host(h)}/ports/stop`, { method: 'POST', body: JSON.stringify(a) }),
      resources: (h) => ctx.call(`${ctx.host(h)}/resources`),
      updates: (h) => ctx.call(`${ctx.host(h)}/cli-updates`),
      runUpdate: (h, agent) =>
        ctx.admin(`${ctx.host(h)}/cli-updates`, { method: 'POST', body: JSON.stringify({ agent }) }),
    },
    remote: {
      execution: executionApi(ctx),
      peers: {
        status: () => ctx.call('/api/v1/peers'),
        phone: (id, enabled) =>
          ctx.call('/api/v1/peers/phone', { method: 'POST', body: JSON.stringify({ id, enabled }) }),
        group: (enabled) => ctx.call('/api/v1/peers/group', { method: 'POST', body: JSON.stringify({ enabled }) }),
        invite: () => ctx.call('/api/v1/peers/invite', { method: 'POST' }),
        join: (offer) => ctx.call('/api/v1/peers/join', { method: 'POST', body: JSON.stringify(offer) }),
        remove: (id) => ctx.call('/api/v1/peers/' + encodeURIComponent(id), { method: 'DELETE' }),
      },
      status: () => ctx.admin('/api/v1/remote'),
      patch: (p) => ctx.admin('/api/v1/remote', { method: 'PATCH', body: JSON.stringify(p) }),
      practice: (lang) => ctx.admin('/api/v1/approvals/practice?lang=' + lang, { method: 'POST', body: '{}' }),
      code: (route) => ctx.admin('/api/v1/remote/code' + (route ? '?route=' + route : ''), { method: 'POST' }),
      cloudflare: (o) => ctx.admin('/api/v1/remote/cloudflare', {}, o),
      patchCloudflare: (p) => ctx.admin('/api/v1/remote/cloudflare', { method: 'PATCH', body: JSON.stringify(p) }),
      restrict: (id, restricted) =>
        ctx.call<void>(`/api/v1/admin-lock/devices/${encodeURIComponent(id)}/restriction`, {
          method: 'PUT',
          body: JSON.stringify({ restricted }),
        }),
      devices: () => ctx.admin('/api/v1/devices'),
      revoke: async (id) => {
        await ctx.admin(`/api/v1/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
      },
    },
    devices: {
      list: (h) => ctx.call(`${ctx.host(h)}/devices`),
      open: (h, id, o) =>
        ctx.call(`${ctx.host(h)}/devices/${encodeURIComponent(id)}/open`, {
          method: 'POST',
          body: JSON.stringify(o.phone ? { phone: true } : {}),
        }),
      shutdown: async (h, id) => {
        await ctx.call(`${ctx.host(h)}/devices/${encodeURIComponent(id)}/shutdown`, { method: 'POST' })
      },
      connect: (session, handlers) =>
        ctx.frameSocket<DeviceStatus | DeviceCopied, DeviceInput>('device-ws', { session, h264: '1' }, handlers),
    },
    screen: {
      connect: (id, handlers) => ctx.frameSocket<ScreenStatus, ScreenInput>('screen-ws', { host: id }, handlers),
    },
  }
}
