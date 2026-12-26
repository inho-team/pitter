import { describe, expect, it } from 'vitest'
import {
  isVideoJobOver,
  VideoJob,
  VideoJobCreate,
  VideoCheck,
  VideoFrame,
  VideoFrameRequest,
  VideoDraft,
  VideoModel,
  VideoStatus,
  VideoWaitRequest,
} from '../src/index.js'

const episode = '/project/episode.json'
const job = { id: 'j', kind: 'render', episode, status: 'queued', createdAt: 1 }
const status = { engine: true, ffmpeg: true, whisper: false, uv: false, sculta: false }
describe('video.ts', () => {
  it('VideoJob validates status and timestamps', () => {
    expect(VideoJob.safeParse(job).success).toBe(true)
    expect(VideoJob.safeParse({ ...job, status: 'waiting' }).success).toBe(false)
    expect(VideoJob.safeParse({ ...job, createdAt: undefined }).success).toBe(false)
  })
  it.each(['done', 'failed', 'canceled'] as const)('ends on %s', (state) => expect(isVideoJobOver(state)).toBe(true))
  it.each(['queued', 'running'] as const)('keeps waiting on %s', (state) => expect(isVideoJobOver(state)).toBe(false))
  it('VideoJobCreate bounds episode paths', () => {
    expect(VideoJobCreate.safeParse({ kind: 'render', episode: 'a'.repeat(1024) }).success).toBe(true)
    expect(VideoJobCreate.safeParse({ kind: 'render', episode: 'a'.repeat(1025) }).success).toBe(false)
  })
  it('VideoJobCreate requires a take only for splitting', () => {
    expect(VideoJobCreate.safeParse({ kind: 'split', episode, take: '/take.wav' }).success).toBe(true)
    expect(VideoJobCreate.safeParse({ kind: 'split', episode }).success).toBe(false)
    expect(VideoJobCreate.safeParse({ kind: 'render', episode, take: '/take.wav' }).success).toBe(false)
  })
  const check = { ok: true, errors: [], warnings: [] }
  it('VideoCheck validates audio status and issue shape', () => {
    expect(VideoCheck.safeParse(check).success).toBe(true)
    expect(VideoCheck.safeParse({ ...check, audio: 'missing' }).success).toBe(false)
    expect(VideoCheck.safeParse({ ...check, errors: [{ code: 'x' }] }).success).toBe(false)
  })
  const frame = { out: '/frame.png', time: 0, frame: 0, scene: 0, kind: null, totalSecs: 1 }
  it('VideoFrame accepts a null scene kind but requires it to be present', () => {
    expect(VideoFrame.safeParse(frame).success).toBe(true)
    expect(VideoFrame.safeParse({ ...frame, kind: undefined }).success).toBe(false)
  })
  it('VideoFrameRequest requires a position', () => {
    expect(VideoFrameRequest.safeParse({ episode, out: frame.out, at: 'n03.start' }).success).toBe(true)
    expect(VideoFrameRequest.safeParse({ episode, out: frame.out, at: ' ' }).success).toBe(false)
  })
  it('VideoDraft includes duration', () => {
    expect(VideoDraft.safeParse({ audio: '/a', lines: 1, totalSecs: 1 }).success).toBe(true)
    expect(VideoDraft.safeParse({ audio: '/a', lines: 1 }).success).toBe(false)
  })
  const part = { name: 'top', size: [1, 2, 3], tris: 12 }
  it('VideoModel requires three dimensions', () => {
    expect(VideoModel.safeParse({ out: '/a', parts: [part], notes: [] }).success).toBe(true)
    expect(VideoModel.safeParse({ out: '/a', parts: [{ ...part, size: [1, 2] }], notes: [] }).success).toBe(false)
  })
  it('VideoStatus requires all capability flags', () => {
    expect(VideoStatus.safeParse(status).success).toBe(true)
    expect(VideoStatus.safeParse({ ...status, uv: undefined }).success).toBe(false)
  })
  it('VideoWaitRequest limits long polls', () => {
    expect(VideoWaitRequest.safeParse({ seconds: 50 }).success).toBe(true)
    expect(VideoWaitRequest.safeParse({ seconds: 51 }).success).toBe(false)
    expect(VideoWaitRequest.safeParse({ seconds: -1 }).success).toBe(false)
  })
})
