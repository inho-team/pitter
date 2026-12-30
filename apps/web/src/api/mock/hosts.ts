import type { AssistantAccess } from '@pitter/protocol'
import { ApiFailure, type PitterClient } from '../client.js'
import { hosts, trees, MOCK_PIN } from './fixtures.js'
import { type MockContext } from './context.js'

export function hostsApi(
  ctx: MockContext,
): Pick<
  PitterClient,
  | 'listHosts'
  | 'tree'
  | 'addHost'
  | 'addLocalHost'
  | 'removeHost'
  | 'adminLock'
  | 'unlock'
  | 'daemon'
  | 'cliDevices'
  | 'assistants'
  | 'computer'
> {
  let assistants: AssistantAccess = { enabled: false, connections: [] }
  const assistantAccess = () => {
    const { enabled, connections } = assistants
    return enabled && connections.length ? { ...assistants, address: 'https://mac.example.ts.net:10000' } : assistants
  }
  return {
    listHosts: async () => hosts,
    tree: async (id) => trees[id] ?? [],
    addHost: (name) => ctx.admin(() => ({ id: `x${++ctx.n}`, name, isLocal: false, state: 'connecting' })),
    addLocalHost: async (name) => ({ id: 'mac', name, isLocal: true, state: 'connected' }),
    removeHost: async () => undefined,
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
      link: () => ctx.admin(() => undefined),
      unlink: () => ctx.admin(() => undefined),
      update: () => ctx.admin(() => undefined),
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
      status: (id) =>
        ctx.admin(() => {
          const on = ctx.controlledHosts.has(id)
          return on || id === 'mac'
            ? { on }
            : { on, pair: 'orca pair --address 100.64.0.2 --grant-desktop-control --json' }
        }),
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
