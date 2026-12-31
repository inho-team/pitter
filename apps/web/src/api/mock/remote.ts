import { type PitterClient } from '../client.js'
import { type MockContext } from './context.js'

export function remoteApi(
  ctx: MockContext,
): Pick<PitterClient, 'onMessage' | 'onDisconnect' | 'retryConnection' | 'onReconnect' | 'whoami' | 'remote'> {
  const reconnects = new Set<() => void>()
  return {
    onMessage: (l) => {
      ctx.listeners.add(l)
      ctx.scenes.hello()
      for (const hostId of ['mac', 'mini'])
        ctx.emit({
          v: 1,
          type: 'agents.changed',
          hostId,
          sessions: ctx.sessions
            .filter((x) => x.hostId === hostId)
            .map((s) =>
              typeof location !== 'undefined' &&
              new URLSearchParams(location.search).has('cacheSample') &&
              s.sessionId === 'a1'
                ? { ...s, status: 'idle' as const, updatedAt: Date.now() - 245_000 }
                : s,
            ),
          available: [
            'claude',
            'codex',
            'antigravity',
            ...(typeof location !== 'undefined' && new URLSearchParams(location.search).has('manyAgents')
              ? ['opencode', 'grok', ...Array.from({ length: 20 }, (_, i) => 'extra-' + i)]
              : []),
          ],
        })
      return () => ctx.listeners.delete(l)
    },
    onDisconnect: (cb) => {
      if (ctx.chat?.demo?.key !== 'reconnecting') return () => {}
      const timer = setTimeout(cb, 800)
      return () => clearTimeout(timer)
    },
    onReconnect: (cb) => {
      reconnects.add(cb)
      return () => reconnects.delete(cb)
    },
    retryConnection: () => {
      for (const cb of reconnects) cb()
    },
    whoami: async () =>
      ctx.device
        ? { kind: 'device', deviceName: 'iPhone', keepPhoneSize: false, restoreMinutes: 5 }
        : { kind: 'local' },
    remote: {
      status: () => ctx.admin(() => ctx.remote),
      patch: (p) => ctx.admin(() => (ctx.remote = { ...ctx.remote, ...p })),
      practice: async () => ({ ok: true }),
      code: (route) =>
        ctx.admin(() => ({
          code: 'ABCD2345',
          expiresAt: Date.now() + 300_000,
          url: `${route === 'cloudflare' ? ctx.cloudflare.url : ctx.remote.enabled ? ctx.remote.url : ctx.cloudflare.url}/pair?code=ABCD2345`,
        })),
      devices: () => ctx.admin(() => ctx.devices),
      revoke: (id) =>
        ctx.admin(() => {
          ctx.devices = ctx.devices.filter((d) => d.id !== id)
        }),
      cloudflare: () => ctx.admin(() => ctx.cloudflare),
      patchCloudflare: async ({ token, ...p }) => {
        const c = { ...ctx.cloudflare, ...p, ...(token ? { tokenSet: true } : {}) }
        ctx.cloudflare = c.enabled
          ? { ...c, state: 'ok', url: `https://${c.hostname}`, port: 47802 }
          : { ...c, state: 'off' }
        return ctx.cloudflare
      },
    },
  }
}
