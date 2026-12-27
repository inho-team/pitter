import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn } from 'node:child_process'
import { test, expect, vi, afterEach } from 'vitest'
import { windowsVoice } from '../src/voice-native.js'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})
function helper() {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() })
  vi.mocked(spawn).mockReturnValue(Object.assign(child, {} as ReturnType<typeof spawn>))
  const pending = windowsVoice()
  return { child, pending, stdin, stdout }
}
test('Windows voice keeps transcripts off the command line and pairs replies in order', async () => {
  const { pending, stdin, stdout, child } = helper()
  stdout.write('ready\r\n')
  const voice = await pending
  const text = '안녕 world'
  const writes = vi.spyOn(stdin, 'write')
  const key = voice.release('A')
  const inserted = voice.insert(text)
  expect(writes.mock.calls.map(([line]) => line).join('')).toEqual(
    'k65\nt' + Buffer.from(text, 'utf16le').toString('base64') + '\n',
  )
  expect(vi.mocked(spawn).mock.calls[0]![1]).not.toContain(text)
  stdout.write('up\r\nTrue\r\n')
  await key
  expect(await inserted).toBe(true)
  const lost = voice.insert(text)
  child.emit('exit')
  expect(await lost).toBe('changed')
  await expect(voice.release('B')).rejects.toThrow('Key unavailable')
  voice.close()
  expect(child.kill).toHaveBeenCalledOnce()
  expect(stdin.writableEnded).toBe(true)
})
test('a Windows helper that never becomes ready is closed after the handshake timeout', async () => {
  vi.useFakeTimers()
  const { pending, child } = helper()
  const failed = expect(pending).rejects.toThrow('Voice input unavailable')
  await vi.advanceTimersByTimeAsync(12000)
  await failed
  expect(child.kill).toHaveBeenCalledOnce()
})

test('Windows rejects control characters before sending text to the input helper', async () => {
  const { pending, stdin, stdout } = helper()
  stdout.write('ready\r\n')
  const voice = await pending
  const write = vi.spyOn(stdin, 'write')
  stdin.on('data', (line) => stdout.write(line.toString() === 'check\n' ? 'False\r\n' : 'True\r\n'))
  try {
    for (const control of ['\b', '\u001b', '\u007f', '\u0085', '\r', '\n', '\t', '\0']) {
      expect(await voice.insert('a' + control + 'b')).toBe(false)
    }
    expect(write.mock.calls.map(([line]) => line)).toEqual(Array(8).fill('check\n'))
    write.mockClear()
    expect(await voice.insert('한글 👩‍💻')).toBe(true)
    expect(write).toHaveBeenCalledOnce()
  } finally {
    voice.close()
  }
})

test('Windows checks the original target before insertion or clipboard fallback', async () => {
  const { pending, stdin, stdout } = helper()
  stdout.write('ready\n')
  const voice = await pending
  const write = vi.spyOn(stdin, 'write')
  try {
    voice.capture?.()
    const release = voice.release('E')
    const insert = voice.insert('fixture')
    const fallback = voice.insert('a\nb')
    expect(write.mock.calls.map(([line]) => line)).toEqual([
      'capture\n',
      'k69\n',
      't' + Buffer.from('fixture', 'utf16le').toString('base64') + '\n',
      'check\n',
    ])
    stdout.write('captured\nup\nchanged\nchanged\n')
    await release
    expect(await insert).toBe('changed')
    expect(await fallback).toBe('changed')
  } finally {
    voice.close()
  }
})
