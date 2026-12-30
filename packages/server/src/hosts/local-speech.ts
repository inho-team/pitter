import { spellingPass } from '@pitter/core-runtime/dictation'
import type { z } from 'zod'
import {
  DICTATION_RATE,
  type SpeechSetup,
  ProjectTerms,
  type DictationStart,
  type DictationChunk,
  type DictationHeard,
  type SpeechChange,
  type SpeechChangeResult,
} from '@pitter/protocol'
import type { LocalProjects } from '../projects/local-projects.js'
import { DictationRefused } from '@pitter/core-runtime/errors'
import { execFile } from 'node:child_process'
import { access, constants, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Store } from '../storage/store.js'

class Refused extends DictationRefused {}
const key = 'local-speech'
const modelId = 'whisper-local'
const unavailable = () => new Refused('No dictation model is selected.')
const interrupted = () =>
  new Refused('Dictation was interrupted. It was started again on another screen or was idle for too long.')
const bytesPerSecond = DICTATION_RATE * 2
const maxBytes = 180 * bytesPerSecond
type Config = { model: string; exe: string }
type Recording = {
  correct: (text: string) => string
  config: Config
  audio: Buffer[]
  bytes: number
  finishing?: boolean
  timer: NodeJS.Timeout
  controller: AbortController
}
async function find(): Promise<Config | undefined> {
  const model = process.env.PITTER_WHISPER_MODEL
  if (
    !model ||
    !isAbsolute(model) ||
    !(await stat(model)
      .then((s) => s.isFile())
      .catch(() => false))
  )
    return
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const exe = join(dir, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli')
    if (
      await access(exe, constants.X_OK)
        .then(() => true)
        .catch(() => false)
    )
      return { model, exe }
  }
}
function wav(size: number) {
  const b = Buffer.alloc(44)
  b.write('RIFF')
  b.writeUInt32LE(36 + size, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(DICTATION_RATE, 24)
  b.writeUInt32LE(bytesPerSecond, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(size, 40)
  return b
}
function transcribe(r: Recording) {
  return new Promise<{ text: string }>((resolve, reject) => {
    const child = execFile(
      r.config.exe,
      ['-m', r.config.model, '-l', 'auto', '-nt', '-np', '-f', '-'],
      { signal: r.controller.signal, timeout: 120000, windowsHide: true },
      (error, stdout) => {
        if (error || r.controller.signal.aborted) reject(interrupted())
        else resolve({ text: r.correct(stdout.trim()) })
      },
    )
    child.stdin?.on('error', () => reject(interrupted()))
    child.stdin?.end(Buffer.concat([wav(r.bytes), ...r.audio]))
  })
}

export function localSpeech(store: Store, projects: LocalProjects) {
  async function vocabulary(id?: string) {
    if (!id) return []
    const tree = await projects.checkout(id)
    return ProjectTerms.parse(projects.preferences(tree.repoId).dictationTerms ?? [])
  }
  const active = new Map<string, Recording>()
  const settings = () => store.getSetting<Pick<SpeechSetup, 'enabled' | 'mode'>>(key, { enabled: false, mode: 'auto' })
  function cancel(id: string) {
    const r = active.get(id)
    if (!r) return
    clearTimeout(r.timer)
    r.controller.abort()
    active.delete(id)
  }
  function dispose() {
    for (const id of active.keys()) cancel(id)
  }
  async function setup(): Promise<SpeechSetup> {
    const config = await find()
    const saved = settings()
    return {
      ...saved,
      enabled: saved.enabled && !!config,
      modelId: config ? modelId : undefined,
      models: config ? [{ id: modelId, label: 'Whisper', where: 'device', recommended: true, state: 'ready' }] : [],
    }
  }
  return {
    dispose,
    setup,
    manage: async (edit: SpeechChange): Promise<SpeechChangeResult> => {
      if (edit.op === 'vocabulary') return { terms: await vocabulary(edit.worktreeId) }
      if (edit.op === 'keyStatus') return { key: { configured: false, protection: null } }
      if (edit.op === 'mode') store.setSetting(key, { ...settings(), mode: edit.mode })
      else if (edit.op === 'enabled') {
        if (edit.enabled && !(await find())) throw unavailable()
        if (!edit.enabled) dispose()
        store.setSetting(key, { ...settings(), enabled: edit.enabled })
      } else throw unavailable()
      return { setup: await setup() }
    },
    use: async (id: string) => {
      if (id !== modelId || !(await find())) throw unavailable()
      store.setSetting(key, { ...settings(), enabled: true })
      return setup()
    },
    download: async () => {
      throw unavailable()
    },
    start: async (q: z.infer<typeof DictationStart>) => {
      const terms = await vocabulary(q.worktreeId)
      const correct = spellingPass(terms, terms, 'auto', false)
      const config = await find()
      if (!config || !settings().enabled || (q.modelId && q.modelId !== modelId)) throw unavailable()
      if (active.has(q.id) || active.size >= 2)
        throw new Refused('Several dictations are already running on this device. Try again in a moment.')
      const timer = setTimeout(() => cancel(q.id), 150000).unref()
      active.set(q.id, { correct, config, audio: [], bytes: 0, timer, controller: new AbortController() })
    },
    chunk: async ({ id, seq, audio }: z.infer<typeof DictationChunk>): Promise<DictationHeard> => {
      const r = active.get(id)
      if (!r || r.finishing || r.audio.length !== seq || seq >= 10000) throw interrupted()
      const b = Buffer.from(audio, 'base64')
      if (
        !b.length ||
        b.length % 2 ||
        b.length > 5 * bytesPerSecond ||
        b.toString('base64') !== audio ||
        r.bytes + b.length > maxBytes
      )
        throw new Refused('The voice request has the wrong shape.')
      r.audio.push(b)
      r.bytes += b.length
      r.timer.refresh()
      return r.bytes > maxBytes - 5 * bytesPerSecond || seq === 9999 ? { full: true } : {}
    },
    finish: async (id: string) => {
      const r = active.get(id)
      if (!r || r.finishing) throw interrupted()
      r.timer.refresh()
      try {
        const pending = r.bytes ? transcribe(r) : Promise.resolve({ text: '' })
        r.finishing = true
        return await pending
      } finally {
        if (active.get(id) === r) cancel(id)
      }
    },
    cancel: async (id: string) => cancel(id),
  }
}
