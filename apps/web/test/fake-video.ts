import type { VideoCheck, VideoJob, VideoSnapshot } from '@pitter/protocol'
import type { PitterClient } from '../src/api/client.js'
export function fakeVideo(
  video: { snapshot: VideoSnapshot; check: VideoCheck; fail?: Error },
  videoCalls: string[],
): PitterClient['video'] {
  return {
    studio: async () => {
      throw new Error('No engine')
    },
    snapshot: async () => {
      if (video.fail) throw video.fail
      return { status: video.snapshot.status, jobs: [...video.snapshot.jobs] }
    },
    check: async (q) => {
      videoCalls.push(`check:${JSON.stringify(q)}`)
      if (video.fail) throw video.fail
      return video.check
    },
    create: async (q) => {
      videoCalls.push(`create:${JSON.stringify(q)}`)
      if (video.fail) throw video.fail
      const job: VideoJob = {
        id: `v${video.snapshot.jobs.length + 1}`,
        kind: q.kind,
        episode: q.episode,
        ...(q.kind === 'render' && q.final ? { final: true } : {}),
        status: 'running',
        createdAt: 100 + video.snapshot.jobs.length,
      }
      video.snapshot.jobs.push(job)
      return job
    },
    cancel: async (id) => {
      videoCalls.push(`cancel:${id}`)
      const job = { ...video.snapshot.jobs.find((j) => j.id === id)!, status: 'canceled' as const }
      video.snapshot.jobs = video.snapshot.jobs.map((j) => (j.id === id ? job : j))
      return job
    },
    timeline: async () => ({
      revision: 'a'.repeat(64),
      duration: 3,
      fps: 30,
      scenes: [
        { kind: 'card', start: 0, end: 2, text: 'Rain', selectable: true },
        { kind: 'card', start: 2, end: 6, text: 'Umbrella', selectable: true },
      ],
    }),
    place: async () => ({ episode: '/v/edit/episode.json', audio: '/v/edit/audio' }),
    cues: async () => [{ start: 2.3, end: 4.6, text: '8mm', id: 'n02', spoken: '8mm' }],
    link: async (id, name) => {
      videoCalls.push(`link:${id}:${name}`)
      return { url: `http://mac.test/video-file/${id}-${name}`, expiresAt: 9e12 }
    },
  }
}
