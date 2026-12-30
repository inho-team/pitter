import { ApiFailure } from '../api-failure.js'
import type { CliDevice, RemovalChanged, RemovedWorktree, Unlocked } from '@pitter/protocol'
import type { PitterClient } from './types.js'
import { type Transport } from './transport.js'

export function hosts(
  ctx: Transport,
): Pick<
  PitterClient,
  | 'listHosts'
  | 'tree'
  | 'addHost'
  | 'recheckAgents'
  | 'addLocalHost'
  | 'removeHost'
  | 'daemon'
  | 'adminLock'
  | 'unlock'
  | 'cliDevices'
  | 'assistants'
  | 'computer'
  | 'worktrees'
> {
  return {
    listHosts: () => ctx.call('/api/v1/hosts'),
    tree: (id) => ctx.call(`/api/v1/hosts/${encodeURIComponent(id)}/tree`),
    addHost: (name, pairingCode) =>
      ctx.admin('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name, pairingCode }) }),
    recheckAgents: async (id) => {
      await ctx.admin(ctx.host(id) + '/recheck-agents', { method: 'POST' })
    },
    addLocalHost: (name) => ctx.admin('/api/v1/hosts/local', { method: 'POST', body: JSON.stringify({ name }) }),
    removeHost: async (id) => {
      await ctx.admin(`/api/v1/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    daemon: {
      link: async (id, code) => {
        await ctx.admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon`, {
          method: 'PUT',
          body: JSON.stringify({ code }),
        })
      },
      unlink: async (id) => {
        await ctx.admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon`, { method: 'DELETE' })
      },
      update: async (id) => {
        await ctx.admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon/update`, { method: 'POST' })
      },
      setScreen: async (id, enabled) => {
        await ctx.admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon/screen`, {
          method: 'PUT',
          body: JSON.stringify({ enabled }),
        })
      },
    },
    adminLock: {
      status: () => ctx.call('/api/v1/admin-lock'),
      setPin: (pin, currentPin) =>
        ctx.call('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin, currentPin }) }),
      clearPin: () => ctx.call('/api/v1/admin-lock/pin', { method: 'DELETE' }),
      reset: (id) => ctx.call(`/api/v1/admin-lock/devices/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
    },
    unlock: {
      gate: ctx.gate,
      status: () => ctx.call('/api/v1/unlock'),
      pin: async (pin) => {
        ctx.gate.save(
          (await ctx.call<Unlocked>('/api/v1/unlock/pin', { method: 'POST', body: JSON.stringify({ pin }) })).token,
        )
      },
      passkeyOptions: (kind) =>
        kind === 'get'
          ? ctx.call('/api/v1/unlock/passkey/options', { method: 'POST' })
          : ctx.admin('/api/v1/unlock/passkey/register/options', { method: 'POST' }, { quiet: true }),
      passkey: async (a) => {
        ctx.gate.save(
          (await ctx.call<Unlocked>('/api/v1/unlock/passkey', { method: 'POST', body: JSON.stringify(a) })).token,
        )
      },
      registerPasskey: async (c) => {
        // The unlock dialog is open, so it does not ask again.
        await ctx.admin('/api/v1/unlock/passkey/register', { method: 'POST', body: JSON.stringify(c) }, { quiet: true })
      },
    },
    cliDevices: {
      list: async (o) => (await ctx.admin<{ devices: CliDevice[] }>('/api/v1/cli-devices', {}, o)).devices,
      install: (id) => ctx.admin(`${ctx.host(id)}/cli`, { method: 'POST' }),
      setEverywhere: async (id, everywhere) => {
        await ctx.admin(`${ctx.host(id)}/cli`, { method: 'PATCH', body: JSON.stringify({ everywhere }) })
      },
      revoke: async (id) => {
        await ctx.admin(`${ctx.host(id)}/cli`, { method: 'DELETE' })
      },
    },
    assistants: {
      status: (o) => ctx.admin('/api/v1/assistant-connections', {}, o),
      enable: (enabled) =>
        ctx.admin('/api/v1/assistant-connections', { method: 'PATCH', body: JSON.stringify({ enabled }) }),
      connect: (input) => ctx.admin('/api/v1/assistant-connections', { method: 'POST', body: JSON.stringify(input) }),
      code: (id) => ctx.admin(`/api/v1/assistant-connections/${encodeURIComponent(id)}/code`, { method: 'POST' }),
      disconnect: async (id) => {
        await ctx.admin(`/api/v1/assistant-connections/${encodeURIComponent(id)}`, { method: 'DELETE' })
      },
    },
    computer: {
      policies: (id) => ctx.admin(`${ctx.host(id)}/computer/policies`),
      policy: (id, rule) =>
        ctx.admin(`${ctx.host(id)}/computer/policies`, { method: 'POST', body: JSON.stringify(rule) }),
      timeline: {
        page: (chat, limit) =>
          ctx.call('/api/v1/computer/timeline?' + new URLSearchParams({ ...chat, limit: String(limit) })),
        clear: (chat) =>
          ctx.admin('/api/v1/computer/timeline?' + (chat ? new URLSearchParams({ ...chat }).toString() : 'all=1'), {
            method: 'DELETE',
          }),
        retain: (hostId, days) =>
          ctx.admin('/api/v1/computer/timeline', { method: 'PATCH', body: JSON.stringify({ hostId, days }) }),
        clean: () => ctx.admin('/api/v1/computer/timeline/clean', { method: 'POST' }),
      },
      global: (action) => ctx.call('/api/v1/computer/' + action, { method: 'POST' }),
      answer: (id, allow) =>
        ctx.call(`/api/v1/computer/asks/${encodeURIComponent(id)}/answer`, {
          method: 'POST',
          body: JSON.stringify({ allow }),
        }),
      permit: (id) => ctx.call(`/api/v1/computer/uses/${encodeURIComponent(id)}/permit`, { method: 'POST' }),
      stop: ({ hostId, sessionId }) =>
        ctx.call('/api/v1/computer/stop', { method: 'POST', body: JSON.stringify({ hostId, sessionId }) }),
      status: (id) => ctx.admin(`${ctx.host(id)}/computer`),
      enable: (id, code) =>
        ctx.admin(`${ctx.host(id)}/computer`, {
          method: 'POST',
          body: JSON.stringify(code === undefined ? {} : { code }),
        }),
      disable: (id) => ctx.admin(`${ctx.host(id)}/computer`, { method: 'DELETE' }),
    },
    worktrees: {
      move: (id, input) =>
        ctx.call(`${ctx.host(id)}/worktrees/status`, { method: 'POST', body: JSON.stringify(input) }),
      pin: (id, worktree, pinned) =>
        ctx.admin(`${ctx.host(id)}/worktrees/pin`, { method: 'POST', body: JSON.stringify({ worktree, pinned }) }),
      refs: (id, repo, query) => ctx.call(`${ctx.host(id)}/worktrees/refs?${ctx.q({ repo, query })}`),
      create: (id, w) => ctx.call(`${ctx.host(id)}/worktrees`, { method: 'POST', body: JSON.stringify(w) }),
      resources: (id) => ctx.call(`${ctx.host(id)}/worktrees/resources`),
      tidy: (id, item) =>
        ctx.admin(`${ctx.host(id)}/worktrees/resources`, { method: 'POST', body: JSON.stringify(item) }),
      sizes: (id) => ctx.admin(`${ctx.host(id)}/workspace-sizes`, { method: 'POST' }),
      cache: (id, q) => ctx.admin(`${ctx.host(id)}/daemon/cache`, { method: 'POST', body: JSON.stringify(q) }),
      merged: (id) => ctx.call(`${ctx.host(id)}/worktrees/merged`),
      checkRemoval: (id, worktree) => ctx.call(`${ctx.host(id)}/worktrees/removal?${ctx.q({ worktree })}`),
      remove: (id, w) =>
        ctx
          .admin<RemovedWorktree>(`${ctx.host(id)}/worktrees/remove`, { method: 'POST', body: JSON.stringify(w) })
          .catch((e: unknown) => {
            if (!(e instanceof ApiFailure && 'check' in e.error)) throw e
            return { state: 'changed' as const, check: (e.error as RemovalChanged).check }
          }),
    },
  }
}
