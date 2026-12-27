import type { ServerMessage } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { createMockClient } from '../src/api/mock.js'

test('mock terminal resizes follow echoed UTF-8 output and restart at the next snapshot', () => {
  vi.useFakeTimers()
  try {
    const client = createMockClient(false, { items: [], working: false, echoInput: true })
    const frames: ServerMessage[] = []
    client.onMessage((m) => {
      if (m.type.startsWith('terminal.')) frames.push(m)
    })
    const ref = { v: 1, hostId: 'mac', terminalId: 't1' } as const
    const attach = { ...ref, type: 'terminal.attach', reqId: 'open', cols: 100, rows: 43 } as const
    const resize = { ...ref, type: 'terminal.resize', cols: 98, rows: 25 } as const
    client.send(attach)
    client.send({ ...ref, type: 'terminal.input', data: '가' })
    client.send(resize)
    client.send({ ...ref, type: 'terminal.detach' })
    client.send(attach)
    client.send({ ...resize, rows: 27 })
    vi.runOnlyPendingTimers()
    expect(frames).toEqual([
      expect.objectContaining({ type: 'terminal.snapshot', rows: 43 }),
      { ...ref, type: 'terminal.data', data: '가' },
      { ...resize, type: 'terminal.size', offset: 3 },
      expect.objectContaining({ type: 'terminal.snapshot', rows: 43 }),
      { ...resize, type: 'terminal.size', rows: 27, offset: 0 },
    ])
  } finally {
    vi.useRealTimers()
  }
})
