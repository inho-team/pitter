import type {
  DeviceInput,
  DeviceListResponse,
  DeviceSummary,
  CloudflareStatus,
  RemoteStatus,
  ScreenInput,
  AdminLockStatus,
  UnlockStatus,
} from '@pitter/protocol'
import { createUnlockGate } from '../src/admin/unlock.js'
import { ApiFailure, type DeviceHandlers, type PitterClient, type ScreenHandlers } from '../src/api/client.js'

/** 컴퓨터 화면 연결 하나(화면 탭). */
export type FakeScreenConn = { hostId: string; handlers: ScreenHandlers; sent: ScreenInput[]; closed: boolean }
export type FakeDeviceConn = { session: string; handlers: DeviceHandlers; sent: DeviceInput[]; closed: boolean }

export function fakeRemote() {
  const remoteCalls: string[] = []
  const remote: {
    status: RemoteStatus
    devices: DeviceSummary[]
    cloudflare: CloudflareStatus
    cloudflareFail?: string
  } = {
    status: { enabled: false, tailscale: 'ok', keepPhoneSize: false, restoreMinutes: 5 },
    cloudflare: { enabled: false, tokenSet: false, state: 'off' },
    devices: [{ id: 'd1', name: 'iPhone', createdAt: 1 }],
  }
  /** 원격 관리 잠금. 맞는 PIN은 482913이다. */
  const lock: { unlock: UnlockStatus; admin: AdminLockStatus; calls: string[] } = {
    unlock: { pinSet: true, pinLocked: false, triesLeft: 5, passkey: false },
    admin: { pinSet: true, devices: [] },
    calls: [],
  }
  const gate = createUnlockGate(sessionStorage)
  const computerCalls: string[] = []
  const computerFail: { error?: Error } = {}
  const computer = async (call: string) => {
    computerCalls.push(call)
    if (computerFail.error) throw computerFail.error
  }
  const deviceCalls: string[] = []
  const deviceLists: Record<string, DeviceListResponse> = {}
  const deviceConns: FakeDeviceConn[] = []
  const screenConns: FakeScreenConn[] = []
  let deviceSession = 0
  const api = {
    devices: {
      list: async (hostId) => {
        deviceCalls.push(`list:${hostId}`)
        return deviceLists[hostId] ?? { devices: [], ios: { available: true }, android: { available: true } }
      },
      open: async (hostId, id, o) => {
        deviceCalls.push(`open:${hostId}:${id}${o.phone ? ':phone' : ''}`)
        return { session: `s-${++deviceSession}` }
      },
      shutdown: async (hostId, id) => {
        deviceCalls.push(`shutdown:${hostId}:${id}`)
      },
      connect: (session, handlers) => {
        const c: FakeDeviceConn = { session, handlers, sent: [], closed: false }
        deviceConns.push(c)
        return { send: (i) => void c.sent.push(i), close: () => void (c.closed = true) }
      },
    },
    screen: {
      connect: (hostId, handlers) => {
        const c: FakeScreenConn = { hostId, handlers, sent: [], closed: false }
        screenConns.push(c)
        return { send: (i) => void c.sent.push(i), close: () => void (c.closed = true) }
      },
    },
    adminLock: {
      status: async () => lock.admin,
      setPin: async (pin) => {
        lock.calls.push(`setPin:${pin}`)
        return (lock.admin = { ...lock.admin, pinSet: true })
      },
      clearPin: async () => {
        lock.calls.push('clearPin')
        return (lock.admin = { ...lock.admin, pinSet: false })
      },
      reset: async (id) => {
        lock.calls.push(`reset:${id}`)
        return (lock.admin = {
          ...lock.admin,
          devices: lock.admin.devices.map((d) => (d.id === id ? { ...d, pinLocked: false } : d)),
        })
      },
    },
    unlock: {
      gate,
      status: async () => lock.unlock,
      pin: async (pin) => {
        if (pin === '482913') return gate.save('unlock-token')
        const triesLeft = lock.unlock.triesLeft - 1
        lock.unlock = { ...lock.unlock, triesLeft, pinLocked: triesLeft === 0 }
        throw new ApiFailure({ code: 'pin_wrong', message: 'PIN이 맞지 않다.' })
      },
      passkeyOptions: async () => ({ challenge: 'YWJj', rpId: 'mac.example.ts.net', ids: ['a2V5'] }),
      passkey: async (a) => {
        lock.calls.push(`passkey:${JSON.stringify(a)}`)
        gate.save('unlock-token')
      },
      registerPasskey: async (c) => void lock.calls.push(`register:${JSON.stringify(c)}`),
    },
    assistants: {
      status: async () => ({ enabled: false, connections: [] }),
      enable: async (enabled) => ({ enabled, connections: [] }),
      connect: async (input) => ({ connection: { ...input, id: 'a1', createdAt: 0, lastUsedAt: null } }),
      code: async () => ({ code: 'ABCD2345', expiresAt: Date.now() + 300_000 }),
      disconnect: async () => undefined,
    },
    cliDevices: {
      list: async () => [],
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
    computer: {
      global: computer,
      answer: (id, allow) => computer(`answer ${id} ${allow}`),
      permit: (id) => computer(`permit ${id}`),
      stop: (s) => computer(`stop ${s.hostId}/${s.sessionId}`),
      status: async () => ({ on: false }),
      enable: async () => ({ on: true }),
      disable: async () => ({}),
    },
    remote: {
      practice: async () => ({ ok: true }),
      status: async () => remote.status,
      patch: async (p) => {
        remoteCalls.push(`patch:${JSON.stringify(p)}`)
        remote.status = { ...remote.status, ...p }
        return remote.status
      },
      code: async () => {
        remoteCalls.push('code')
        return { code: 'ABCD2345', expiresAt: Date.now() + 300_000, url: 'https://mac.ts.net:47843/pair?code=ABCD2345' }
      },
      cloudflare: async () => remote.cloudflare,
      patchCloudflare: async (p) => {
        remoteCalls.push(`cf:${JSON.stringify(p)}`)
        if (remote.cloudflareFail) throw new Error(remote.cloudflareFail)
        const { token, ...rest } = p
        const c = { ...remote.cloudflare, ...rest, ...(token ? { tokenSet: true } : {}) }
        remote.cloudflare = c.enabled
          ? { ...c, state: 'ok', url: `https://${c.hostname}`, port: 47802 }
          : { ...c, state: 'off' }
        return remote.cloudflare
      },
      devices: async () => remote.devices,
      revoke: async (id) => {
        remoteCalls.push(`revoke:${id}`)
        remote.devices = remote.devices.filter((d) => d.id !== id)
      },
    },
  } satisfies Partial<PitterClient>
  return {
    api,
    controls: {
      lock,
      deviceCalls,
      deviceLists,
      deviceConns,
      screenConns,
      computerCalls,
      computerFail,
      remote,
      remoteCalls,
    },
  }
}
