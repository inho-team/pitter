import { fakeVideo } from './fake-video.js'
import type { VideoCheck, VideoSnapshot } from '@pitter/protocol'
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
      snapshot: async () => ({ available: true, scenes: [] }),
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
    video: fakeVideo(video, videoCalls),
  } satisfies Partial<PitterClient>
  return { api, controls: { speech, speechCalls, video, videoCalls, sceneCalls } }
}
