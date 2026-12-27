import type { VideoCheck, VideoJob, VideoSnapshot } from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

export function fakeMedia() {
  const speechCalls: string[] = []
  const said = async <T>(line: string, value: T) => {
    speechCalls.push(line)
    return value
  }
  const speech: PitterClient['speech'] = {
    manage: async () => ({}),
    setup: () => said('setup', { enabled: false, models: [] }),
    use: (_h, id) => said(`use ${id}`, { enabled: true, modelId: id, models: [] }),
    download: (_h, id) => said(`download ${id}`, undefined),
    start: () => said('start', undefined),
    chunk: (_h, a) => said(`chunk ${a.seq}`, {}),
    finish: () => said('finish', { text: '' }),
    cancel: () => said('cancel', undefined),
  }
  /** 영상 엔진이 줄 답과 부른 차례. */
  const videoCalls: string[] = []
  const sceneCalls: string[] = []
  const video: { snapshot: VideoSnapshot; check: VideoCheck; fail?: Error } = {
    snapshot: { status: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }, jobs: [] },
    check: { ok: true, lines: 4, scenes: 5, audio: 'ok', totalSecs: 8.2, errors: [], warnings: [] },
  }
  const api = {
    speech,
    scenes: {
      kit: async () => 'kit',
      load: async (name, n) => {
        sceneCalls.push(`load:${name}:${n}`)
        return { n, settings: { title: name }, place: null, files: {}, credits: [] }
      },
      remove: async (name) => {
        sceneCalls.push(`remove:${name}`)
        return { available: true, scenes: [] }
      },
    },
    video: {
      studio: async () => { throw new Error('No engine') },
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
      link: async (id, name) => {
        videoCalls.push(`link:${id}:${name}`)
        return { url: `http://mac.test/video-file/${id}-${name}`, expiresAt: 9e12 }
      },
    },
  } satisfies Partial<PitterClient>
  return { api, controls: { speech, speechCalls, video, videoCalls, sceneCalls } }
}
