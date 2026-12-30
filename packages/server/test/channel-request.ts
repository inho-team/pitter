import type { ChannelSnapshot } from '@pitter/protocol'
import { expect, vi } from 'vitest'
export function channelRequest(t: { server: { url: string }; auth: Record<string, string> }, hold?: Promise<void>) {
  const request = async (path: string, body?: unknown) =>
    fetch(t.server.url + '/api/v1/' + path, {
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  const json = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = await request(path, body)
    expect(r.status).toBe(200)
    return (await r.json()) as T
  }
  const channels = async (action?: unknown) => {
    const data = await json<ChannelSnapshot>('channels', action)
    if (!action || hold) return data
    await vi.waitFor(
      async () =>
        expect((await json<ChannelSnapshot>('channels')).runs.some((r) => r.state === 'running' && !r.choices)).toBe(
          false,
        ),
      { timeout: 2000, interval: 10 },
    )
    return data
  }
  return { request, json, channels }
}
