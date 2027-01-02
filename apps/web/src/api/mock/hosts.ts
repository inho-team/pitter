import type { AssistantAccess } from '@pitter/protocol'
import { ApiFailure, type PitterClient } from '../client.js'
import { hosts as initialHosts, trees, MOCK_PIN } from './fixtures.js'
import { type MockContext } from './context.js'

export function hostsApi(
  ctx: MockContext,
): Pick<
  PitterClient,
  'listHosts' | 'tree' | 'adminLock' | 'unlock' | 'daemon' | 'cliDevices' | 'assistants' | 'computer'
> {
  const hosts = [...initialHosts]
  let assistants: AssistantAccess = { enabled: false, connections: [] }
  const assistantAccess = () => {
    const { enabled, connections } = assistants
    return enabled && connections.length ? { ...assistants, address: 'https://mac.example.ts.net' } : assistants
  }
  return {
    listHosts: async () => [...hosts],
    tree: async (id) => trees[id] ?? [],
    adminLock: {
      status: async () => ctx.adminLock,
      setPin: async () => (ctx.adminLock = { ...ctx.adminLock, pinSet: true }),
      clearPin: async () => (ctx.adminLock = { ...ctx.adminLock, pinSet: false }),
      reset: async () => ctx.adminLock,
    },
    unlock: {
      gate: ctx.gate,
      status: async () => ({ pinSet: true, pinLocked: ctx.triesLeft === 0, triesLeft: ctx.triesLeft, passkey: false }),
      pin: async (pin) => {
        if (ctx.triesLeft > 0 && pin === MOCK_PIN) return ctx.gate.save('mock')
        ctx.triesLeft = Math.max(0, ctx.triesLeft - 1)
        throw new ApiFailure({ code: 'pin_wrong', message: 'PIN이 맞지 않다.' })
      },
      passkeyOptions: async () => ({ challenge: 'bW9jaw', rpId: location.hostname, ids: [] }),
      passkey: async () => ctx.gate.save('mock'),
      registerPasskey: async () => undefined,
    },
    daemon: {
      register: (name, code) =>
        ctx.admin(() => {
          if (!code.startsWith('krill-daemon://'))
            throw new ApiFailure({ code: 'daemon_bad_code', message: 'Check the pairing code and try again.' })
          const host = {
            id: crypto.randomUUID(),
            name,
            isLocal: false,
            state: 'connected' as const,
            daemon: { state: 'connected' as const },
          }
          hosts.push(host)
          ctx.emit({ v: 1, type: 'hosts.changed', hosts: [...hosts] })
          return host
        }),
      link: () => ctx.admin(() => undefined),
      unlink: (id) =>
        ctx.admin(() => {
          const i = hosts.findIndex((h) => h.id === id)
          const host = hosts[i]
          if (!host) return
          if (host.isLocal) {
            const { daemon: _daemon, ...local } = host
            hosts[i] = local
          } else hosts.splice(i, 1)
          ctx.emit({ v: 1, type: 'hosts.changed', hosts: [...hosts] })
        }),
      update: (hostId) =>
        ctx.admin(() => {
          const i = hosts.findIndex((h) => h.id === hostId)
          const host = hosts[i]
          if (!host?.daemon) return
          const { update: _update, ...daemon } = host.daemon
          hosts[i] = { ...host, daemon }
          ctx.emit({ v: 1, type: 'hosts.changed', hosts: [...hosts] })
        }),
      // 데몬이 알려 주듯 바로 기기 요약을 바꿔 보낸다.
      setScreen: (hostId, enabled) =>
        ctx.admin(() => {
          const i = hosts.findIndex((h) => h.id === hostId)
          const host = hosts[i]
          if (!host?.daemon?.screen) return
          hosts[i] = { ...host, daemon: { ...host.daemon, screen: { ...host.daemon.screen, enabled } } }
          ctx.emit({ v: 1, type: 'hosts.changed', hosts: [...hosts] })
        }),
    },
    cliDevices: {
      list: () => ctx.admin(() => []),
      install: async () => ({
        code: 'ABCD2345',
        expiresAt: Date.now() + 300_000,
        mac: 'curl -fsS https://mac.example.ts.net:47844/install.sh | sh -s -- ABCD2345',
        windows: '& ([scriptblock]::Create((irm https://mac.example.ts.net:47844/install.ps1))) ABCD2345',
      }),
      setOtherChats: async () => undefined,
      setEverywhere: async () => undefined,
      revoke: async () => undefined,
    },
    assistants: {
      status: () => ctx.admin(assistantAccess),
      enable: (enabled) =>
        ctx.admin(() => {
          assistants = { ...assistants, enabled }
          return assistantAccess()
        }),
      connect: (input) =>
        ctx.admin(() => {
          const id = `${input.service}-${++ctx.n}`
          const connection = { ...input, id, createdAt: Date.now(), lastUsedAt: null }
          assistants = { ...assistants, connections: [...assistants.connections, connection] }
          return { connection, ...(input.service === 'dots' ? {} : { key: 'example-key' }) }
        }),
      code: () => ctx.admin(() => ({ code: 'ABCD2345', expiresAt: Date.now() + 300_000 })),
      disconnect: (id) =>
        ctx.admin(() => {
          assistants = { ...assistants, connections: assistants.connections.filter((c) => c.id !== id) }
        }),
    },
    computer: {
      global: async () => undefined,
      answer: async () => undefined,
      permit: async () => undefined,
      stop: async () => undefined,
      status: (id) => ctx.admin(() => ({ on: ctx.controlledHosts.has(id) })),
      enable: (id) =>
        ctx.admin(() => {
          ctx.controlledHosts.add(id)
          return { on: true }
        }),
      disable: (id) =>
        ctx.admin(() => {
          ctx.controlledHosts.delete(id)
          return {}
        }),
    },
  }
}
