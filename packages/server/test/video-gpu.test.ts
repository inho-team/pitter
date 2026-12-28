import { expect, test } from 'vitest'
import { writeFileSync, readFileSync } from 'node:fs'
import { VideoJobCreate } from '@pitter/protocol'
import { setup } from './fake-video.js'
const host = '11111111-1111-4111-8111-111111111111'
const clip = {
  kind: 'clip' as const,
  gpuHost: host,
  visual: 'A rainy avenue',
  motion: 'Pan right',
  seed: 7,
  character: false,
}
test('GPU clips use the configured desktop, queue and expose only the finished MP4', async () => {
  const { video, episode } = setup({
    gpu: {
      host,
      name: 'Desktop',
      run: async (spec, out) => {
        expect(spec).toEqual({ kind: 'clip', visual: clip.visual, motion: clip.motion, seed: 7, character: false })
        writeFileSync(out, '0000ftypmovie')
      },
    },
  })
  expect(video.status().gpu?.host).toBe(host)
  const q = { ...clip, episode }
  expect(VideoJobCreate.parse(q)).toEqual(q)
  expect(VideoJobCreate.safeParse({ ...q, command: 'other' }).success).toBe(false)
  expect(() => video.create({ ...q, gpuHost: host.replace('1111', '2222') })).toThrow(/desktop/i)
  const job = video.create(q)
  await video.until(job.id, new AbortController().signal)
  expect(job.status).toBe('done')
  expect(readFileSync(job.out!, 'utf8')).toBe('0000ftypmovie')
  expect(video.link(job.id, 'clip.mp4').url).toContain('/video-file/')
  expect(() => video.link(job.id, 'request.json')).toThrow()
})
test('cancellation discards a late remote clip and does not run a canceled queued clip', async () => {
  let calls = 0
  const { video, episode } = setup({
    gpu: {
      host,
      name: 'Desktop',
      run: async (_, out, signal) => {
        calls++
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
        writeFileSync(out, '0000ftypmovie')
      },
    },
  })
  const job = video.create({ ...clip, episode })
  const other = video.create({ ...clip, episode })
  video.cancel(other.id)
  video.cancel(job.id)
  await video.until(job.id, new AbortController().signal)
  expect(calls).toBe(1)
  expect(job.status).toBe('canceled')
  expect(other.status).toBe('canceled')
  expect(job.out).toBeUndefined()
})
