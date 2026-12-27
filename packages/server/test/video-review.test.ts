import { expect, test } from 'vitest'
import { dirname, join } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { setup, outputs } from './fake-video.js'
const inputs = 'a'.repeat(64)
const movie = 'b'.repeat(64)
const proof = (page_numbers: boolean) =>
  'PITTER_REVIEW ' + JSON.stringify({ review_inputs_sha256: inputs, mp4_sha256: movie, page_numbers }) + '\n'

test('a managed export requires a specific completed review and matching audio', async () => {
  const { video, episode, children } = setup()
  const dir = dirname(episode)
  writeFileSync(join(dir, 'production.json'), '{"approved":true}')
  const request = { kind: 'render' as const, episode, audio: '/voice' }
  const final = { ...request, final: true }
  expect(() => video.create(final)).toThrow(/review/i)
  const review = video.create(request)
  const approved = { ...final, reviewId: review.id }
  expect(() => video.create(approved)).toThrow(/review/i)
  outputs(children[0]!.args[4]!)
  children[0]!.err(proof(true))
  await children[0]!.exit(0)
  expect(() => video.create({ ...approved, audio: '/other' })).toThrow(/review/i)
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
