import { existsSync, writeFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { narrationWav } from '../src/video-speech.js'
const decode = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFileSync: decode }))

test('narration only decodes FLAC from a pipe and cleans up after valid and truncated output', () => {
  expect(() => narrationWav(Buffer.from('playlist'))).toThrow(/lossless/)
  expect(decode).not.toHaveBeenCalled()
  const input = Buffer.from('fLaC')
  const data = Buffer.alloc(48044)
  data.writeUInt32LE(48000, 40)
  let path = ''
  decode.mockImplementation((name: string, args: string[], options: { input: Buffer }) => {
    expect(name).toBe('ffmpeg')
    expect(options.input).toBe(input)
    expect(args.slice(args.indexOf('-protocol_whitelist'), args.indexOf('-ar'))).toEqual([
      '-protocol_whitelist',
      'pipe',
      '-f',
      'flac',
      '-i',
      'pipe:0',
      '-t',
      '120',
    ])
    path = args.at(-1)!
    writeFileSync(path, data)
  })
  expect(narrationWav(input)).toEqual(data)
  expect(existsSync(path)).toBe(false)
  data.writeUInt32LE(123, 40)
  expect(() => narrationWav(input)).toThrow(/Cannot decode/)
  expect(existsSync(path)).toBe(false)
})
