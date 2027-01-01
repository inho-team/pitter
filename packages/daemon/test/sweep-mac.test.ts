import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { afterEach, expect, test, vi } from 'vitest'
import { macMarkerReader } from '../src/host/sweep-mac-probe.js'
import { macSnapshot, macStamp, sameMacProcess } from '../src/host/sweep-mac.js'

const { execFile } = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile,
}))
afterEach(() => {
  execFile.mockReset()
})

const scope = '100-0123456789abcdef0123456789abcdef'
const scopes = new Set([scope])
const local = { pid: 42, ppid: 40, started: 120, identity: '246001', runtime: false, protected: false }

function reply(stdout: string, error: Error | null = null) {
  const stdin = Object.assign(new EventEmitter(), { end: vi.fn() })
  execFile.mockImplementationOnce((_file, _args, _options, done) => {
    queueMicrotask(() => done(error, stdout))
    return { stdin }
  })
  return stdin
}

test('requires a positive safe monotonic stamp', { concurrent: false }, async () => {
  reply('120')
  reply('9007199254740992')
  reply('0')
  reply('', new Error('fixture helper failed'))
  await expect(macStamp()).resolves.toBe(120)
  await expect(macStamp()).resolves.toBeUndefined()
  await expect(macStamp()).resolves.toBeUndefined()
  await expect(macStamp()).resolves.toBeUndefined()
})

test('keeps scope off the command line and returns only matched scopes', { concurrent: false }, async () => {
  const stdin = reply(
    JSON.stringify([
      { ...local, scopeIndex: 0 },
      { ...local, pid: 43 },
      { ...local, pid: 44, scopeIndex: 1 },
      { ...local, pid: 45, runtime: true, scopeIndex: 0 },
      { ...local, pid: 46, protected: true },
      { ...local, pid: 47, identity: undefined },
    ]),
  )
  const result = await macSnapshot(scopes, 100)
  expect(result).toEqual([
    { pid: 42, ppid: 40, started: 120, runtime: false, scope },
    { pid: 43, ppid: 40, started: 120, runtime: false },
    { pid: 44, ppid: 40, started: 120, runtime: false, protected: true },
    { pid: 45, ppid: 40, started: 120, runtime: true, protected: true },
    { pid: 46, ppid: 40, started: 120, runtime: false, protected: true },
    { pid: 47, ppid: 40, started: 120, runtime: false, protected: true },
  ])
  expect(execFile).toHaveBeenCalledWith(
    '/usr/bin/ruby',
    expect.any(Array),
    expect.objectContaining({ env: {} }),
    expect.any(Function),
  )
  expect(JSON.stringify(execFile.mock.calls)).not.toContain(scope)
  expect(stdin.end).toHaveBeenCalledWith(JSON.stringify({ mode: 'snapshot', scopes: [scope], oldest: 100 }))
})

test('ignores malformed replies and snapshots with no usable scope boundary', { concurrent: false }, async () => {
  await expect(macSnapshot(new Set(), 100)).resolves.toEqual([])
  await expect(macSnapshot(scopes, 0)).resolves.toEqual([])
  expect(execFile).not.toHaveBeenCalled()
  reply('[invalid]')
  reply(JSON.stringify([{ ...local, arguments: ['fixture'] }]))
  await expect(macSnapshot(scopes, 100)).resolves.toEqual([])
  await expect(macSnapshot(scopes, 100)).resolves.toEqual([])
})

test('checks full process identity, parent and marker again before use', { concurrent: false }, async () => {
  const matched = { ...local, scopeIndex: 0 }
  reply(JSON.stringify([matched]))
  const [candidate] = await macSnapshot(scopes, 100)
  if (!candidate) throw new Error('Missing fixture candidate')
  reply(JSON.stringify(matched))
  reply(JSON.stringify({ ...matched, identity: '246002' }))
  reply(JSON.stringify({ ...matched, ppid: 1 }))
  reply(JSON.stringify({ ...matched, scopeIndex: undefined }))
  reply(JSON.stringify({ ...matched, protected: true }))
  await expect(sameMacProcess(candidate)).resolves.toBe(true)
  await expect(sameMacProcess(candidate)).resolves.toBe(false)
  await expect(sameMacProcess(candidate)).resolves.toBe(false)
  await expect(sameMacProcess(candidate)).resolves.toBe(false)
  await expect(sameMacProcess(candidate)).resolves.toBe(false)
})

function procargs(argv: string[], entries: string[], includePadding = true): string {
  const argc = Buffer.alloc(4)
  argc.writeInt32LE(argv.length)
  const path = Buffer.alloc(16)
  path.write('/fixture/sh')
  const strings = Buffer.from([...argv, ...entries, ''].join('\0'))
  const padding = Buffer.alloc(includePadding ? (8 - (strings.length % 8)) % 8 : 0)
  return Buffer.concat([argc, path, strings, padding]).toString('hex')
}

test.runIf(process.platform === 'darwin')('reads exact Pitter markers from synthetic macOS buffers', () => {
  const fixtures = [
    procargs(['sh', `PITTER_SCOPE=${scope}`, '', 'PITTER_RUNTIME=1'], ['OTHER=fixture']),
    procargs(['sh'], [`PITTER_SCOPE=${scope}`, 'OTHER=fixture']),
    procargs(['sh'], ['PITTER_SCOPE=other-scope']),
    procargs(['sh'], ['PITTER_RUNTIME=1', 'OTHER=fixture']),
    procargs(['sh'], ['PITTER_SCOPE=other-scope', `PITTER_SCOPE=${scope}`]),
    procargs(['sh'], [], false),
  ]
  const source = String.raw`require 'json'
${macMarkerReader}
scopes, fixtures = JSON.parse(STDIN.read)
STDOUT.write(JSON.generate(fixtures.map do |encoded|
  data = [encoded].pack('H*')
  read_markers(data, data.bytesize, 8, scopes.each_with_index.to_h)
end))`
  const result = execFileSync('/usr/bin/ruby', ['--disable-gems', '-e', source], {
    env: {},
    encoding: 'utf8',
    input: JSON.stringify([[scope], fixtures]),
    timeout: 1500,
  })
  expect(JSON.parse(result)).toEqual([
    { runtime: false, protected: false },
    { runtime: false, protected: false, scopeIndex: 0 },
    { runtime: false, protected: true },
    { runtime: true, protected: true },
    null,
    null,
  ])
})
