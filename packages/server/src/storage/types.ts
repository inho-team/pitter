import type { ChannelMessage, DeviceSummary } from '@pitter/protocol'
import type { repositories } from './repositories.js'
import type { transactions } from './transactions.js'

export type StoredHost = {
  id: string
  name: string
  connection: Record<string, unknown>
  pairedAt: string
  isLocal: boolean
}

export type Store = ReturnType<typeof repositories> &
  ReturnType<typeof transactions> & {
    replica: import('./replica.js').Replica
    saveChannels: import('./replica.js').Replica['localChannels']
    channelContext(msg: ChannelMessage): ChannelMessage[]
    listHosts(): StoredHost[]
    saveHost(host: StoredHost): void
    deleteHost(id: string): void
    saveDevice(d: DeviceSummary & { tokenHash: string }): void
    findDeviceByHash(tokenHash: string): DeviceSummary | undefined
    touchDevice(id: string, at: number): void
    listDevices(): DeviceSummary[]
    deleteDevice(id: string): void
    getSetting<T>(key: string, fallback: T): T
    setSetting(key: string, value: unknown): void
    pruneSendReceipts(cutoff: number, active: string[], startupTime?: number): void
    close(): void
  }
