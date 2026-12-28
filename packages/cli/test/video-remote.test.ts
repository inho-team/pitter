import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { parsePart } from '../src/video-remote.js'
import { rig } from './helpers.js'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const device = { hostId: '268ec15b-7d33-488f-80ed-4420fe542e64', host: 'gpu', id: 'own' }
const prompt = JSON.stringify({ kind: 'story', brief: "'$(Write-Output injected);\n대사", count: 1 })
const result = JSON.stringify({ shots: [{ visual: '서울', camera: '와이드', narration: '어디야?' }] })
const key = digest(prompt)
function setup(hash = digest(result), fail = false, response = result) {
  const t = rig()
  const input = join(t.dir, 'input.json')
  const out = join(t.dir, 'output.json')
  writeFileSync(input, prompt)
  const made = { ...device, requestId: t.io.uuid() }
  const lines = [
    'PV1 ' + key + ' 0',
    'META ' + Buffer.byteLength(response) + ' ' + hash + ' 1',
    Buffer.from(response).toString('base64'),
    'END ' + key + ' 0',
  ]
  const replies = [
    { made },
    { output: { ...device, lines: fail ? ['PV1-ERROR ValueError'] : lines, limited: false, screenUnavailable: false } },
    { closed: { ...device, stopped: true } },
  ]
  const calls: { url: string; body?: Record<string, string> }[] = []
  t.io.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return new Response(JSON.stringify(replies.shift()))
  }
  const argv = ['video', 'remote', input, '--host', device.hostId, '--worktree', 'r::C:/work', '--out', out, '--json']
  return { t, argv, input, out, calls }
}

test('remote storyboard uses an explicit host, passes only encoded data and closes its own terminal', async () => {
  const { t, argv, calls, out } = setup()
  expect(await run(argv, t.io)).toBe(0)
  expect(readFileSync(out, 'utf8')).toBe(result)
  expect(JSON.parse(t.out())).toMatchObject({ key, cached: true })
  expect(calls[0]?.body?.host).toBe(device.hostId)
  expect(calls[0]?.body?.command).not.toContain('Write-Output')
  expect(calls.at(-1)?.url).toMatch(/terminals\/own\/close$/)
  expect(await run(argv, t.io)).toBe(2)
  expect(calls).toHaveLength(3)
})
test('a bad checksum does not publish a file', async () => {
  const { t, argv, out, calls } = setup('0'.repeat(64))
  expect(await run(argv, t.io)).toBe(1)
  expect(t.err()).toMatch(/checksum/)
  expect(existsSync(out)).toBe(false)
  expect(calls.at(-1)?.url).toMatch(/terminals\/own\/close$/)
})
test('arbitrary worker actions are rejected before terminal creation', async () => {
  const { t, argv, input, calls } = setup()
  writeFileSync(input, JSON.stringify({ kind: 'exec', command: 'unexpected' }))
  expect(await run(argv, t.io)).toBe(2)
  expect(calls).toHaveLength(0)
})
test('stale, incomplete and truncated chunks cannot replace the requested part', () => {
  expect(parsePart(['PV1 ' + key + ' 1', 'END ' + key + ' 1'], key, 2)).toBeUndefined()
  expect(parsePart(['PV1 ' + key + ' 1'], key, 1)).toBeUndefined()
  expect(() => parsePart(['END ' + key + ' 1'], key, 1)).toThrow(/header/)
  expect(() => parsePart(['PV1 ' + key + ' 0', 'META 10 ' + key + ' 1', 'YWJj', 'END ' + key + ' 0'], key, 0)).toThrow(
    /chunk/,
  )
})

test('only the editor cast file assigns voices and local clip paths', async () => {
  const { t, input } = setup()
  const dir = join(t.dir, 'boards')
  const cast = join(t.dir, 'cast.json')
  writeFileSync(
    input,
    JSON.stringify({
      shots: [
        { camera: '고정', visual: '우산', speaker: '누나', narration: '누구 거야?', clip: 'bad.mp4', voice: 'other' },
        { camera: '고정', visual: '손잡이', speaker: '동생', narration: '엄마 거야.' },
      ],
    }),
  )
  writeFileSync(join(t.dir, 'shot.mp4'), 'clip')
  const manifest = {
    voices: { 누나: { voice: 'Yuna' }, 동생: { voice: 'Eddy', rate: 145 } },
    footage: { n01: { clip: 'shot.mp4', rights: 'Internal test only', in: 0.25, out: 3 } },
  }
  const cmd = ['video', 'storyboard', input, '--out', dir, '--cast', cast]
  writeFileSync(cast, JSON.stringify({ ...manifest, voices: { 누나: manifest.voices.누나 } }))
  expect(await run(cmd, t.io)).toBe(2)
  expect(existsSync(dir)).toBe(false)
  writeFileSync(cast, JSON.stringify(manifest))
  expect(await run(cmd, t.io)).toBe(0)
  expect(JSON.parse(readFileSync(join(dir, 'voices.json'), 'utf8'))).toEqual({
    n01: manifest.voices.누나,
    n02: manifest.voices.동생,
  })
  const ep = JSON.parse(readFileSync(join(dir, 'episode.json'), 'utf8'))
  expect(ep.scenes[0]).toMatchObject({
    kind: 'footage',
    clip: 'n01.mp4',
    in: 0.25,
    out: 3,
    rights: 'Internal test only',
  })
  expect(ep.scenes[1].kind).toBe('card')
  expect(readFileSync(join(dir, 'n01.mp4'), 'utf8')).toBe('clip')
})

test('one continuous shot can cover several speakers without restarting the clip', async () => {
  const { t, input } = setup()
  const dir = join(t.dir, 'scene')
  const cast = join(t.dir, 'cast.json')
  writeFileSync(
    input,
    JSON.stringify({
      shots: ['누나', '동생'].map((speaker) => ({ camera: '고정', visual: '우산', speaker, narration: '안녕' })),
    }),
  )
  writeFileSync(join(t.dir, 'a.mp4'), 'test')
  const clip = { clip: 'a.mp4', rights: 'test', out: 5 }
  const cmd = ['video', 'storyboard', input, '--out', dir, '--cast', cast]
  writeFileSync(cast, JSON.stringify({ footage: { n01: { ...clip, through: 'n02' }, n02: clip } }))
  expect(await run(cmd, t.io)).toBe(2)
  const timing = { lead_in: 0.2, outro: 0.3 }
  writeFileSync(cast, JSON.stringify({ timing, footage: { n01: { ...clip, through: 'n02' } } }))
  expect(await run(cmd, t.io)).toBe(0)
  const ep = JSON.parse(readFileSync(join(dir, 'episode.json'), 'utf8'))
  expect(ep.timing).toEqual(timing)
  expect(ep.scenes).toEqual([{ ...clip, in: 0, clip: 'n01.mp4', kind: 'footage', lines: ['n01', 'n02'] }])
})

test('speech accepts only bounded scripts and preset voices before connecting', async () => {
  const { t, argv, input, calls } = setup(undefined, true)
  argv[argv.indexOf('--out') + 1] = join(t.dir, 'take.wav')
  const spec = { kind: 'speech', speaker: 'Sohee', seed: 1, text: '첫째. 둘째.', style: '차분하게.' }
  for (const invalid of [{ speaker: 'other' }, { ref_audio: 'file.wav' }, { text: '가'.repeat(501) }, { seed: -1 }]) {
    writeFileSync(input, JSON.stringify({ ...spec, ...invalid }))
    expect(await run(argv, t.io)).toBe(2)
  }
  expect(calls).toHaveLength(0)
  writeFileSync(input, JSON.stringify(spec))
  expect(await run(argv, t.io)).toBe(1)
  expect(calls[0]?.body?.command).toContain(Buffer.from(JSON.stringify(spec)).toString('base64url'))
})

test('episode speech uses pronunciation overrides for a single complete take', async () => {
  const { t, argv, input, calls } = setup(undefined, true)
  argv[argv.indexOf('--out') + 1] = join(t.dir, 'take.wav')
  const episode = join(t.dir, 'episode.json')
  const settings = join(t.dir, 'voices.json')
  argv.push('--episode', episode)
  const request = { kind: 'speech', speaker: 'Sohee', seed: 18, style: '차분하게.' }
  writeFileSync(input, JSON.stringify(request))
  writeFileSync(
    episode,
    JSON.stringify({
      lines: [
        { id: 'a', narration: '지름은 8mm입니다.' },
        { id: 'b', narration: '왜일까요?' },
      ],
    }),
  )
  writeFileSync(settings, JSON.stringify({ a: { voice: 'Yuna' } }))
  expect(await run(argv, t.io)).toBe(2)
  expect(calls).toHaveLength(0)
  writeFileSync(settings, JSON.stringify({ a: { spoken: '지름은 팔 밀리미터입니다.' } }))
  expect(await run(argv, t.io)).toBe(1)
  const encoded = calls[0]?.body?.command?.split(' ').at(-1)
  expect(JSON.parse(Buffer.from(encoded!, 'base64url').toString())).toEqual({
    ...request,
    text: '지름은 팔 밀리미터입니다. 왜일까요?',
  })
})

test('conversation keeps speaker IDs through storyboard, whole speaker synthesis and split', async () => {
  const { t, argv, input, calls } = setup(undefined, true)
  const dir = join(t.dir, 'conversation')
  const episode = join(dir, 'episode.json')
  const shots = ['가', '나', '가'].map((speaker, i) => ({
    speaker,
    visual: '정류장',
    camera: '고정',
    narration: '대사' + i,
  }))
  writeFileSync(input, JSON.stringify({ shots }))
  expect(await run(['video', 'storyboard', input, '--out', dir], t.io)).toBe(0)
  const ep = JSON.parse(readFileSync(episode, 'utf8'))
  expect(ep.speakers).toEqual({ sp01: { name: '가' }, sp02: { name: '나' } })
  expect(ep.lines.map((l: { speaker: string }) => l.speaker)).toEqual(['sp01', 'sp02', 'sp01'])
  const preset = { kind: 'speech', speaker: 'Sohee', seed: 3, style: '조용하게' }
  writeFileSync(input, JSON.stringify(preset))
  argv[argv.indexOf('--out') + 1] = join(t.dir, 'first.wav')
  argv.push('--episode', episode)
  for (const extra of [[], ['--speaker', 'missing']]) expect(await run([...argv, ...extra], t.io)).toBe(2)
  expect(calls).toHaveLength(0)
  expect(await run([...argv, '--speaker', 'sp01'], t.io)).toBe(1)
  const encoded = calls[0]?.body?.command?.split(' ').at(-1)
  expect(JSON.parse(Buffer.from(encoded!, 'base64url').toString())).toEqual({ ...preset, text: '대사0 대사2' })
})

test('only the requested dialogue line goes to the selected GPU voice', async () => {
  const { t, argv, input, calls } = setup(undefined, true)
  const episode = join(t.dir, 'episode.json')
  writeFileSync(
    episode,
    JSON.stringify({
      speakers: { a: { name: '누나' }, b: { name: '동생' } },
      lines: [
        { id: 'n01', speaker: 'a', narration: '먼저 갈게.' },
        { id: 'n02', speaker: 'b', narration: '8시야.' },
        { id: 'n03', speaker: 'b', narration: '늦었어.' },
      ],
    }),
  )
  writeFileSync(join(t.dir, 'voices.json'), JSON.stringify({ n02: { spoken: '여덟 시야.' } }))
  const preset = { kind: 'speech', speaker: 'Ryan', style: '다급하게', seed: 12 }
  writeFileSync(input, JSON.stringify(preset))
  argv[argv.indexOf('--out') + 1] = join(t.dir, 'line.wav')
  argv.push('--line', 'n02')
  for (const extra of [[], ['--episode', episode, '--speaker', 'a']])
    expect(await run([...argv, ...extra], t.io)).toBe(2)
  expect(calls).toHaveLength(0)
  expect(await run([...argv, '--episode', episode, '--speaker', 'b'], t.io)).toBe(1)
  const encoded = calls[0]?.body?.command?.split(' ').at(-1)
  expect(JSON.parse(Buffer.from(encoded!, 'base64url').toString())).toEqual({ ...preset, text: '여덟 시야.' })
})

test.each(['missing', 'cancelled', 'completed'])(
  'remote cancellation returns %s for this exact job without saving media',
  async (status) => {
    const { t, argv, calls, out } = setup(digest(status), false, status)
    argv.push('--cancel')
    expect(await run(argv, t.io)).toBe(2)
    expect(calls).toHaveLength(0)
    argv.splice(argv.indexOf('--out'), 2)
    expect(await run(argv, t.io)).toBe(0)
    expect(calls[0]?.body?.command).toContain('worker.py ' + key + ' cancel')
    expect(JSON.parse(t.out())).toEqual({ key, status })
    expect(existsSync(out)).toBe(false)
    expect(calls.at(-1)?.url).toMatch(/terminals\/own\/close$/)
  },
)

test('worker errors distinguish lock contention, low disk and cancellation', () => {
  for (const [code, message] of [
    ['GpuBusy', /GPU is busy/],
    ['LowDiskSpace', /2 GiB/],
    ['Cancelled', /cancelled/],
    ['PromptMissing', /saved prompt/],
  ] as const) {
    expect(() => parsePart(['PV1-ERROR ' + code], key, 0)).toThrow(message)
  }
})

test.each([
  {},
  { decode: 'preroll' },
  { decode: 'preroll', steps: 20 },
  { decode: 'preroll', steps: 20, resolution: '768x432' },
])('dialogue binds a fixed portrait and voice with bounded render options %j', async (options) => {
  const { t, input, calls, argv } = setup(undefined, true)
  argv[argv.indexOf('--out') + 1] = join(t.dir, 'line.mp4')
  const shot = {
    kind: 'dialogue',
    portrait: digest('face'),
    speech: key,
    flacSha256: digest('audio'),
    frames: 49,
    motion: 'Speaks quietly.',
    seed: 42,
    ...options,
  }
  for (const patch of [
    { resolution: '1920x1080' },
    { resolution: '768x432', frames: 53 },
    { steps: 21 },
    { steps: 0 },
    { decode: 'custom' },
    { frames: 48 },
    { frames: 85 },
    { portrait: 'C:/photo.jpg' },
    { speech: '../other' },
    { flacSha256: '' },
    { graph: {} },
  ]) {
    writeFileSync(input, JSON.stringify({ ...shot, ...patch }))
    expect(await run(argv, t.io)).toBe(2)
  }
  expect(calls).toHaveLength(0)
  writeFileSync(input, JSON.stringify(shot))
  expect(await run(argv, t.io)).toBe(1)
  expect(Buffer.from(calls[0]!.body!.command!.split(' ').at(-1)!, 'base64url').toString()).toEqual(JSON.stringify(shot))
})
