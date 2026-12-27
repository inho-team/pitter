import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, test } from 'vitest'
import { HostClient } from '../src/host/client.js'
import { encodeReply } from '../src/host/frame.js'
import { retireAfterExit } from '../src/host/generations.js'

test.each(['verified', 'wrong pid', 'broken pipe'])('legacy controller release: %s', async (outcome) => {
  const input = new PassThrough()
  const output = new PassThrough()
  const host = HostClient.stdio(output, input)
  host.hello = { pid: 42, nextPtyId: 2, sessions: [], exitedSessions: [] }
  const live = new Set([1])
  const closed = once(host, 'close')
  retireAfterExit(host, live)
  expect(input.readableLength).toBe(0)
  const request = once(input, 'data')
  live.clear()
  host.emit('exit', 1, 0)
  const [frame] = await request
  expect(JSON.parse(frame.subarray(5).toString())).toMatchObject({ op: 'ping' })
  if (outcome === 'broken pipe') output.destroy(new Error('read EPIPE'))
  else output.write(encodeReply({ id: 1, ok: true, payload: { pong: true, pid: outcome === 'verified' ? 42 : 99 } }))
  const [reason] = await closed
  expect(host.idle).toBe(outcome === 'verified')
  if (outcome === 'broken pipe') expect(reason).toBe('read EPIPE')
})
