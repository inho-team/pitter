import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2])
const json = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))
const main = json(root, 'episode.json')
for (const tall of [false, true]) {
  const dir = tall ? join(root, 'short') : root
  const ep = json(dir, 'episode.json')
  const log = json(dir, 'out.render-log.json')
  const film = join(dir, 'out.mp4')
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', film], { encoding: 'utf8' }),
  )
  const video = probe.streams.find((s) => s.codec_type === 'video')
  const audio = probe.streams.find((s) => s.codec_type === 'audio')
  const { width, height } = video
  assert.deepEqual([width, height], tall ? [1080, 1920] : [1920, 1080])
  assert.equal(video.avg_frame_rate, '30/1')
  assert.ok(Math.abs(Number(audio.duration) - Number(video.duration)) < 1 / 30)
  assert.equal(log.proof.mp4_sha256, createHash('sha256').update(readFileSync(film)).digest('hex'))
  assert.equal(log.proof.page_numbers, true)
  assert.equal(ep.lines.length, tall ? 7 : 65)
  assert.equal(ep.scenes.length, tall ? 4 : 41)
  assert.deepEqual(
    ep.lines.map((l) => l.narration),
    main.lines.slice(0, ep.lines.length).map((l) => l.narration),
  )
  const cues = readFileSync(join(dir, 'out.srt'), 'utf8')
    .trim()
    .split(/\r?\n\r?\n/)
  assert.equal(cues.length, ep.lines.length)
  for (const [i, cue] of cues.entries()) assert.equal(cue.split(/\r?\n/).slice(2).join(' '), ep.lines[i].narration)
  for (const kind of ['scene', 'caption']) {
    const boxes = log.text_boxes.filter((b) => b.kind === kind)
    assert.ok(boxes.length)
    for (const b of boxes) {
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= width && b.y + b.h <= height, JSON.stringify(b))
      if (tall)
        assert.ok(
          kind === 'scene' ? b.y + b.h < height * 0.25 : b.y > height * 0.74 && b.y + b.h <= height - 200,
          JSON.stringify(b),
        )
    }
  }
  console.log({ width, height, frames: video.nb_frames, seconds: video.duration, cues: cues.length })
}
