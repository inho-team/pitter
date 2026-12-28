import { reviewCues } from '../src/video/video-cues.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { VideoJobCreate } from '@pitter/protocol'
import { setup, outputs } from './fake-video.js'

test('production uses all offline checks and preserves the original episode', async () => {
  const { episode, video } = setup()
  const source = JSON.stringify({ lines: [{ id: 'n01', narration: '첫 문장입니다.' }], scenes: [{ lines: ['n01'] }] })
  writeFileSync(episode, source)
  const report = await video.production(episode)
  expect(report.stages.map((s) => s.checks.length)).toEqual([6, 6, 8, 6, 9, 8, 7, 8, 9])
  expect(readFileSync(episode, 'utf8')).toBe(source)
  expect(report.shots).toEqual([{ scene: 0, lines: ['n01'] }])
  const file = join(dirname(episode), 'production.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  saved.stages[0].checks[0].status = 'pass'
  saved.stages[0].checks[0].evidence = 'Reviewed'
  writeFileSync(file, JSON.stringify(saved))
  expect((await video.production(episode)).stages[0]?.checks[0]?.status).toBe('pass')
  writeFileSync(episode, source.replace('첫', '둘째'))
  expect((await video.production(episode)).stages[0]?.checks[0]?.status).toBe('unknown')
})
test('synthesis is a distinct job, not a recording split', () => {
  expect(VideoJobCreate.safeParse({ kind: 'synthesize', episode: '/tmp/e.json' }).success).toBe(true)
})

function pcm() {
  const b = Buffer.alloc(100)
  b.write('RIFF')
  b.writeUInt32LE(92, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(48000, 24)
  b.writeUInt32LE(96000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(56, 40)
  b.writeInt16LE(3000, 44)
  return b
}
test('a pronunciation edit reuses other takes, preserves the source, and serves only finished sentences', async () => {
  const calls: string[] = []
  const { video, episode, children } = setup({
    speak: async ({ spoken }, path) => {
      calls.push(spoken)
      writeFileSync(path, pcm())
    },
  })
  const source = JSON.stringify({
    lines: [
      { id: 'a', narration: '처음' },
      { id: 'b', narration: '8 mm' },
    ],
  })
  writeFileSync(episode, source)
  const start = () => video.wait(video.create({ kind: 'synthesize', episode }).id, 3)
  const first = await start()
  expect(first.status).toBe('done')
  expect(first.sentences).toEqual({ completed: 2, total: 2, reused: 0 })
  writeFileSync(join(dirname(episode), 'voices.json'), JSON.stringify({ b: { spoken: '팔 밀리미터' } }))
  const edited = await start()
  expect(calls).toEqual(['처음', '8 mm', '팔 밀리미터'])
  expect(edited.sentences?.reused).toBe(1)
  expect(edited.audioDir).not.toBe(first.audioDir)
  expect(readFileSync(episode, 'utf8')).toBe(source)
  expect(readFileSync(join(first.audioDir!, 'b.wav'))).toEqual(pcm())
  expect(video.link(edited.id, 'b.wav').url).toMatch(/^\/video-file\//)
  expect(() => video.link(edited.id, 'takes.json')).toThrow()
  expect(children).toHaveLength(0)
})
test('canceling synthesis unblocks the next render and exposes no partial files', async () => {
  const { video, episode, children } = setup({
    speak: (_, __, signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('abort')))),
  })
  writeFileSync(episode, JSON.stringify({ lines: [{ id: 'a', narration: '처음' }] }))
  const job = video.create({ kind: 'synthesize', episode })
  const other = join(dirname(episode), 'other.json')
  writeFileSync(other, '{}')
  const render = video.create({ kind: 'render', episode: other })
  expect(render.status).toBe('queued')
  video.cancel(job.id)
  expect((await video.wait(job.id, 2)).status).toBe('canceled')
  expect(job.audioDir).toBeUndefined()
  await new Promise((r) => setImmediate(r))
  expect(children).toHaveLength(1)
  await children[0]!.exit(0)
})
test('rejects traversal, ambiguous file names and malformed audio', async () => {
  const { video, episode } = setup({
    speak: async (_, path) => {
      writeFileSync(path, 'bad')
    },
  })
  for (const ids of [['../a'], ['a', 'A'], ['ok']]) {
    writeFileSync(episode, JSON.stringify({ lines: ids.map((id) => ({ id, narration: '처음' })) }))
    if (ids[0] === '../a') {
      expect(() => video.create({ kind: 'synthesize', episode })).toThrow(/inside the project/)
      continue
    }
    const j = await video.wait(video.create({ kind: 'synthesize', episode }).id, 2)
    expect(j.status).toBe('failed')
    expect(j.audioDir).toBeUndefined()
  }
})

test('a queued render rechecks the take when the script changes', async () => {
  const { video, episode, children } = setup({
    speak: async (_, out) => {
      writeFileSync(out, pcm())
    },
  })
  writeFileSync(episode, JSON.stringify({ lines: [{ id: 'a', narration: '처음' }] }))
  const take = await video.wait(video.create({ kind: 'synthesize', episode }).id, 3)
  await new Promise((r) => setImmediate(r))
  const input = { kind: 'render' as const, episode, audio: take.audioDir }
  video.create(input)
  const queued = video.create(input)
  writeFileSync(episode, JSON.stringify({ lines: [{ id: 'a', narration: '수정' }] }))
  expect(() => video.create(input)).toThrow(/script or voice/)
  await children[0]!.exit(0)
  expect(queued.status).toBe('failed')
  expect(children).toHaveLength(1)
})

test('retake uses the reviewed voice and timings, preserves other WAVs, and rejects stale sources', async () => {
  const { video, episode, children } = setup({
    speak: async ({ spoken, voice, rate }, path) => {
      calls.push([spoken, voice, rate])
      const b = pcm()
      b.writeInt16LE(calls.length * 100, 46)
      writeFileSync(path, b)
    },
  })
  const calls: unknown[] = []
  const original = JSON.stringify({
    lines: [
      { id: 'a', narration: '첫 문장' },
      { id: 'b', narration: '8mm' },
    ],
  })
  writeFileSync(episode, original)
  const first = await video.wait(video.create({ kind: 'synthesize', episode, voice: 'Flo', rate: 142 }).id, 3)
  const review = video.create({ kind: 'render', episode, audio: first.audioDir })
  const child = children[0]!
  const out = child.args[4]!
  outputs(out)
  const srt = out.replace(/\.mp4$/, '.srt')
  writeFileSync(srt, '1\n00:00:00,500 --> 00:00:02,000\n첫 문장\n\n2\n00:00:02,300 --> 00:00:04,600\n8mm\n\n')
  child.err(
    'PITTER_REVIEW ' +
      JSON.stringify({ review_inputs_sha256: 'a'.repeat(64), mp4_sha256: 'b'.repeat(64), page_numbers: true }) +
      '\n',
  )
  await child.exit(0)
  expect(reviewCues(review)[1]).toEqual({ start: 2.3, end: 4.6, text: '8mm', id: 'b', spoken: '8mm' })
  const request = VideoJobCreate.parse({
    kind: 'synthesize',
    episode,
    retake: { reviewId: review.id, line: 'b', spoken: '팔 밀리미터' },
  })
  const edited = await video.wait(video.create(request).id, 3)
  expect(edited.status).toBe('done')
  expect(calls).toEqual([
    ['첫 문장', 'Flo', 142],
    ['8mm', 'Flo', 142],
    ['팔 밀리미터', 'Flo', 142],
  ])
  expect(edited.sentences?.reused).toBe(1)
  expect(readFileSync(join(edited.audioDir!, 'a.wav'))).toEqual(readFileSync(join(first.audioDir!, 'a.wav')))
  expect(readFileSync(join(edited.audioDir!, 'previous.b.wav'))).toEqual(readFileSync(join(first.audioDir!, 'b.wav')))
  expect(readFileSync(episode, 'utf8')).toBe(original)
  expect(() =>
    video.create({ kind: 'render', episode, final: true, audio: edited.audioDir, reviewId: review.id }),
  ).toThrow(/review/i)
  const before = join(first.audioDir!, 'b.wav')
  const wav = readFileSync(before)
  writeFileSync(before, pcm())
  expect(() => video.create(request)).toThrow(/review/i)
  writeFileSync(before, wav)
  const manifest = join(first.audioDir!, 'takes.json')
  const saved = readFileSync(manifest, 'utf8')
  writeFileSync(manifest, saved.replace('8mm', '8cm'))
  expect(reviewCues(review)[1]?.id).toBeUndefined()
  expect(() => video.create(request)).toThrow(/review/i)
  writeFileSync(manifest, saved)
  writeFileSync(episode, original + ' ')
  expect(() => video.create(request)).toThrow()
  writeFileSync(episode, original)
  writeFileSync(srt, '1\n00:00:01,100 --> 00:00:02,000\nother\n')
  expect(() => video.create(request)).toThrow()
})

test('Qwen reads the approved spoken form, separates the local cache, and rejects incompatible settings before dispatch', async () => {
  const host = '11111111-1111-4111-8111-111111111111'
  const calls: unknown[] = []
  const { video, episode } = setup({
    gpu: {
      host,
      name: 'Home PC',
      run: async (spec, out) => {
        calls.push(spec)
        writeFileSync(out, pcm())
      },
    },
    speak: async (_, out) => {
      writeFileSync(out, pcm())
    },
  })
  const settings = join(dirname(episode), 'voices.json')
  const lines = [
    { id: 'a', narration: '12,900원' },
    { id: 'b', narration: '안녕하세요.' },
  ]
  writeFileSync(episode, JSON.stringify({ lines }))
  writeFileSync(settings, JSON.stringify({ a: { spoken: '일만 이천구백 원' } }))
  const q = { kind: 'synthesize' as const, episode, voice: 'Sohee' }
  await video.wait(video.create(q).id, 3)
  const gpu = { ...q, gpuHost: host }
  expect(() => video.create({ ...gpu, voice: 'Yuna' })).toThrow(/Sohee/)
  const job = await video.wait(video.create(gpu).id, 3)
  expect(job.status).toBe('done')
  expect(calls).toMatchObject([{ kind: 'speech', speaker: 'Sohee', text: '일만 이천구백 원' }, { text: '안녕하세요.' }])
  expect((await video.wait(video.create(gpu).id, 3)).sentences?.reused).toBe(2)
  writeFileSync(settings, JSON.stringify({ a: { spoken: '첫 문장' }, b: { spoken: '나'.repeat(501) } }))
  expect((await video.wait(video.create(gpu).id, 3)).status).toBe('failed')
  expect(calls).toHaveLength(2)
})
