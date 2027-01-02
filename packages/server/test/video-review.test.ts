import { expect, test } from 'vitest'
import { basename, dirname, join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { setup, outputs } from './fake-video.js'
import { transcriptIssues } from '../src/video/video-transcript.js'

test('worker speakers filter unlabelled takes without overriding the script or comparing mixed takes', () => {
  const { episode } = setup()
  const audio = dirname(episode)
  const lines = ['single', 'mixed', 'explicit', 'legacy'].map((id) => ({
    id,
    narration: 'original',
    speaker: id === 'explicit' ? 'host' : undefined,
  }))
  writeFileSync(episode, JSON.stringify({ lines }))
  writeFileSync(join(audio, 'split.json'), JSON.stringify(lines))
  for (const { id } of lines) {
    const words =
      id === 'legacy'
        ? [{ text: 'changed' }]
        : [
            { word: 'changed', start: 0, end: 1 },
            { word: 'line', start: 1, end: 2 },
          ]
    const speakerSegments = [
      { start: 0, end: 1, speaker: 'guest' },
      { start: 1, end: 2, speaker: id === 'mixed' ? 'host' : 'guest' },
    ]
    writeFileSync(join(audio, id + '.words.json'), JSON.stringify({ id, words, speakerSegments }))
  }
  const ids = (speaker?: string) => transcriptIssues(episode, audio, speaker).map((i) => i.line)
  expect(ids('host')).toEqual(['explicit'])
  expect(ids('guest')).toEqual(['single'])
  expect(ids()).toEqual(['single', 'mixed', 'explicit', 'legacy'])
})

const inputs = 'a'.repeat(64)
const movie = 'b'.repeat(64)
const proof = (page_numbers: boolean) =>
  'PITTER_REVIEW ' + JSON.stringify({ review_inputs_sha256: inputs, mp4_sha256: movie, page_numbers }) + '\n'

test('a managed export requires a specific completed review and matching audio', async () => {
  const { video, episode, children } = setup()
  const dir = dirname(episode)
  writeFileSync(join(dir, 'production.json'), '{"approved":true}')
  const request = { kind: 'render' as const, episode, audio: join(dir, 'voice') }
  const final = { ...request, final: true }
  expect(() => video.create(final)).toThrow(/review/i)
  const review = video.create(request)
  const approved = { ...final, reviewId: review.id }
  expect(() => video.create(approved)).toThrow(/review/i)
  outputs(children[0]!.args[4]!)
  children[0]!.err(proof(true))
  await children[0]!.exit(0)
  expect(() => video.create({ ...approved, audio: join(dir, 'other') })).toThrow(/review/i)
  const job = video.create(approved)
  const child = children[1]!
  expect(JSON.parse(child.env.VENGINE_REVIEW!)).toEqual({ inputs, movie, file: review.out })
  outputs(child.args[4]!)
  await child.exit(0)
  expect(job.status).toBe('failed')
  expect(existsSync(join(dir, 'out.publish.mp4'))).toBe(false)
  expect(existsSync(child.args[4]!)).toBe(false)
  const retry = video.create(approved)
  const next = children[2]!
  outputs(next.args[4]!)
  next.err(proof(false))
  await next.exit(0)
  expect(retry.status).toBe('done')
  expect(retry.out).toBe(join(dir, 'out.publish.mp4'))
  expect(existsSync(retry.out!)).toBe(true)
})

test('passes a selected conversation speaker to the splitter', () => {
  const { video, episode, children } = setup()
  const take = join(dirname(episode), 'actor.wav')
  writeFileSync(take, 'audio')
  video.create({ kind: 'split', episode, take, speaker: 'sp02' })
  expect(children[0]!.args).toEqual(['narration', 'split', take, episode, '--speaker', 'sp02'])
})

test('high alignment still flags a different word only for the selected speaker', async () => {
  const { video, episode, children } = setup()
  const audio = join(dirname(episode), 'takes')
  mkdirSync(audio)
  const lines = [
    { id: 'n01', speaker: 'sp01', narration: '저 우산.' },
    { id: 'n02', speaker: 'sp02', narration: '손잡이에 이름이 있어.' },
    { id: 'n03', speaker: 'sp02', narration: '8mm.' },
  ]
  writeFileSync(episode, JSON.stringify({ lines, audio_dir: basename(audio) }))
  writeFileSync(join(dirname(episode), 'voices.json'), JSON.stringify({ n03: { spoken: '팔 밀리미터' } }))
  writeFileSync(join(audio, 'split.json'), JSON.stringify(lines.map((l) => ({ id: l.id, score: 0.92 }))))
  for (const [i, text] of ['다른 화자', '돈잡이에 이름이 있어', '팔밀리미터!'].entries()) {
    const id = lines[i]!.id
    writeFileSync(join(audio, id + '.words.json'), JSON.stringify({ id, words: [{ text }] }))
  }
  const take = join(dirname(episode), 'actor.wav')
  writeFileSync(take, 'audio')
  const job = video.create({ kind: 'split', episode, take, speaker: 'sp02' })
  await children[0]!.exit(0)
  expect(job.status).toBe('done')
  expect(job.warning).toBe('n02: Check the recording. Script “손잡이에”, transcript “돈잡이에”.')
})

test('late low-confidence words stay visible when the review limit is reached', async () => {
  const { video, episode, children } = setup()
  const audio = join(dirname(episode), 'long-take')
  mkdirSync(audio)
  const lines = Array.from({ length: 22 }, (_, i) => ({ id: 'n' + (i + 1), narration: '네 칸입니다.' }))
  writeFileSync(episode, JSON.stringify({ lines, audio_dir: basename(audio) }))
  writeFileSync(
    join(audio, 'split.json'),
    JSON.stringify(lines.map(({ id }, i) => ({ id, score: i === 21 ? 0.6 : 0.95 }))),
  )
  for (const { id } of lines) {
    writeFileSync(join(audio, id + '.words.json'), JSON.stringify({ id, words: [{ text: '세 칸입니다.' }] }))
  }
  const take = join(dirname(episode), 'long.wav')
  writeFileSync(take, 'audio')
  const job = video.create({ kind: 'split', episode, take })
  await children[0]!.exit(0)
  expect(job.warning?.split('\n')).toHaveLength(20)
  expect(job.warning).toMatch(/^n22: /)
  expect(job.warning).toContain('n1: ')
})

test('single recorded line uses a separate folder and exposes only the comparison pair', async () => {
  const { video, episode, children } = setup()
  const take = join(dirname(episode), 'qwen.wav')
  writeFileSync(take, 'recording')
  const job = video.create({ kind: 'split', episode, take, speaker: 'sp02', line: 'n04' })
  const child = children[0]!
  const out = join(dirname(episode), '.pitter-patch-' + job.id)
  expect(child.args).toEqual(['narration', 'patch', take, episode, '--speaker', 'sp02', '--line', 'n04', '--out', out])
  mkdirSync(out)
  for (const name of ['n04.wav', 'previous.n04.wav', 'n01.wav']) writeFileSync(join(out, name), 'audio')
  child.err('PATCH_REVIEW n04: speaker consistency requires a listening check.\n')
  await child.exit(0)
  expect(job.status).toBe('done')
  expect(job.warning).toContain('listening check')
  expect(job.changedLine).toBe('n04')
  expect(job.audioDir).toBe(out)
  expect(video.link(job.id, 'previous.n04.wav').url).toMatch(/^\/video-file\//)
  expect(() => video.link(job.id, 'n01.wav')).toThrow()
})

test('spoken numbers keep decimal points, percentages and negative signs in transcript checks', async () => {
  const { video, episode, children } = setup()
  const audio = join(dirname(episode), 'amounts')
  mkdirSync(audio)
  const cases = [
    ['매출은 7.2% 늘었습니다.', '매출은 72% 늘었습니다.'],
    ['목표는 8%입니다.', '목표는 8입니다.'],
    ['기온은 -3.5도입니다.', '기온은 3.5도입니다.'],
    ['기온은 −3.5도입니다.', '기온은 -3.5도입니다.'],
    ['12,900원입니다.', '12900원입니다'],
    ['매출은 7.2% 늘었습니다.', '매출은 7 . 2 % 늘었습니다!'],
    ['구독료는 한 달에 12,900원입니다.', '구독료는 한 달에만 2,900원입니다.'],
    ['연7.2%', '연72%'],
    ['구독료는 한 달에 12,900원입니다.', '구독료는 한 달에 1만 2,900원입니다.'],
    ['12,900원', '1만 9,200원'],
    ['12,900원', '1.2만 900원'],
    ['12,900원', '1만 2900원'],
    ['-12,900원', '1만 2,900원'],
  ] as const
  const lines = cases.map(([narration], i) => ({ id: 'n' + i, narration }))
  writeFileSync(episode, JSON.stringify({ lines, audio_dir: basename(audio) }))
  writeFileSync(join(audio, 'split.json'), JSON.stringify(lines.map(({ id }) => ({ id, score: 1 }))))
  for (const [i, { id }] of lines.entries())
    writeFileSync(
      join(audio, id + '.words.json'),
      JSON.stringify({ id, words: cases[i]![1].split(' ').map((text) => ({ text })) }),
    )
  const take = join(dirname(episode), 'money.wav')
  writeFileSync(take, 'audio')
  const job = video.create({ kind: 'split', episode, take })
  await children[0]!.exit(0)
  expect(job.warning?.split('\n').map((s) => s.split(':')[0])).toEqual([
    'n0',
    'n1',
    'n2',
    'n6',
    'n7',
    'n9',
    'n10',
    'n12',
  ])
})
