import { ChatVideo } from '../src/chrome/ChatVideo.js'
import type { VideoJob, VideoStatus } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ClipPlacement } from '../src/video/ClipPlacement.js'
import { Videos } from '../src/video/Videos.js'
import { fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const status = { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }
const job = (over: Partial<VideoJob> = {}): VideoJob => ({
  id: 'a',
  kind: 'render',
  episode: '/v/hello/episode.json',
  status: 'done',
  out: '/v/hello/out.mp4',
  outputs: [
    { name: 'out.mp4', bytes: 3_145_728 },
    { name: 'out.srt', bytes: 900 },
  ],
  createdAt: 1,
  ...over,
})

async function open(jobs: VideoJob[] = [], over: Partial<VideoStatus> = {}) {
  const fake = fakeClient()
  fake.video.snapshot = { status: { ...status, ...over }, jobs }
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const view = (props: Partial<Parameters<typeof Videos>[0]> = {}) => (
    <I18nProvider lang="en">
      <Videos store={store} {...props} />
    </I18nProvider>
  )
  const { rerender } = render(view())
  await flush()
  return {
    fake,
    store,
    dialog: screen.getByRole('region', { name: 'Videos' }),
    show: (p: Parameters<typeof view>[0]) => rerender(view(p)),
  }
}

test('store: 처음 읽은 목록을 걸고, video.changed가 오면 그것으로 바꾼다', async () => {
  const fake = fakeClient()
  fake.video.snapshot = { status, jobs: [job()] }
  const store = createPitterStore(fake.client)
  store.start()
  await new Promise((r) => setTimeout(r, 0))
  expect(store.get().videoJobs.map((j) => j.id)).toEqual(['a'])
  expect(store.get().videoStatus).toEqual(status)
  fake.emit({ v: 1, type: 'video.changed', status: { ...status, ffmpeg: false }, jobs: [] })
  expect(store.get().videoJobs).toEqual([])
  expect(store.get().videoStatus?.ffmpeg).toBe(false)
})

test('store: 밀어 준 목록이 먼저 오면 늦게 온 첫 답으로 덮지 않는다', async () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'video.changed', status, jobs: [job({ id: 'pushed' })] })
  await new Promise((r) => setTimeout(r, 0))
  expect(store.get().videoJobs.map((j) => j.id)).toEqual(['pushed'])
})

test('작업이 없으면 새 렌더 폼을 보이고, 검사를 통과해야 시작할 수 있다', async () => {
  const { fake, store, dialog } = await open()
  expect(within(dialog).getByText('No renders yet.')).toBeTruthy()
  const start = within(dialog).getByRole('button', { name: 'Start render' }) as HTMLButtonElement
  const check = within(dialog).getByRole('button', { name: 'Check' }) as HTMLButtonElement
  expect(start.disabled).toBe(true)
  expect(check.disabled).toBe(true)
  fireEvent.change(within(dialog).getByLabelText('Episode file'), { target: { value: ' /v/hello/episode.json ' } })
  expect(start.disabled).toBe(true)
  fireEvent.click(check)
  await flush()
  expect(fake.videoCalls).toEqual(['check:{"episode":"/v/hello/episode.json","deep":true}'])
  expect(within(dialog).getByRole('status').textContent).toContain('Ready to render')
  expect(within(dialog).getByRole('status').textContent).toContain('4 sentences, 5 scenes')
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /Final copy/ }))
  expect(start.disabled).toBe(false)
  fireEvent.click(start)
  await flush()
  expect(fake.videoCalls.at(-1)).toBe('create:{"kind":"render","episode":"/v/hello/episode.json","final":true}')
  // 시작한 작업이 목록에 생기고 그 작업을 보인다.
  expect(store.get().videoJobs.map((j) => j.id)).toEqual(['v1'])
  expect(within(dialog).getByRole('button', { name: 'Cancel render' })).toBeTruthy()
})

test('검사에서 문제가 나오면 장면 번호와 함께 보이고 시작을 막는다. 경로를 고치면 다시 검사한다', async () => {
  const { fake, dialog } = await open()
  fake.video.check = {
    ok: false,
    lines: 4,
    scenes: 5,
    audio: 'none',
    errors: [{ code: 'unknown_field', scene: 2, message: 'unknown field `text`' }],
    warnings: [{ code: 'no_bgm', message: 'no background music' }],
  }
  const input = within(dialog).getByLabelText('Episode file')
  fireEvent.change(input, { target: { value: '/v/a/episode.json' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Check' }))
  await flush()
  expect(within(dialog).getByRole('status').textContent).toContain('Problems to fix: 1')
  expect(within(dialog).getByRole('list', { name: 'Problems' }).textContent).toBe('Scene 3: unknown field `text`')
  expect(within(dialog).getByRole('list', { name: 'Warnings' }).textContent).toBe('no background music')
  expect(within(dialog).getByText('No sentence audio found, so timing was not checked.')).toBeTruthy()
  expect((within(dialog).getByRole('button', { name: 'Start render' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(input, { target: { value: '/v/b/episode.json' } })
  expect(within(dialog).queryByRole('status')).toBeNull()
})

test('검사나 시작이 실패하면 서버 문구를 알린다', async () => {
  const { fake, dialog } = await open()
  fake.video.fail = new Error('episode.json 파일이 없다: /v/x/episode.json')
  fireEvent.change(within(dialog).getByLabelText('Episode file'), { target: { value: '/v/x/episode.json' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Check' }))
  await flush()
  expect(within(dialog).getByRole('alert').textContent).toBe('episode.json 파일이 없다: /v/x/episode.json')
})

test.each([
  [{ engine: false }, 'This Pitter app has no video engine.'],
  [{ ffmpeg: false }, 'FFmpeg is missing. Reinstall Pitter on Windows or run brew install ffmpeg on macOS.'],
])('준비물이 없으면 단추를 끄고 이유를 적는다 %o', async (over, why) => {
  const { dialog } = await open([], over)
  fireEvent.change(within(dialog).getByLabelText('Episode file'), { target: { value: '/v/a/episode.json' } })
  expect(within(dialog).getByText(why)).toBeTruthy()
  expect((within(dialog).getByRole('button', { name: 'Check' }) as HTMLButtonElement).disabled).toBe(true)
  expect((within(dialog).getByRole('button', { name: 'Start render' }) as HTMLButtonElement).disabled).toBe(true)
})

test('끝난 렌더는 받은 주소로 재생하고 산출물을 내려받게 한다', async () => {
  // jsdom은 내려받기 링크를 따라가지 못한다.
  const followed = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const { fake, dialog } = await open([job()])
  expect(fake.videoCalls).toEqual(['link:a:out.mp4'])
  const player = dialog.querySelector('video')!
  expect(player.getAttribute('src')).toBe('http://mac.test/video-file/a-out.mp4')
  expect(player.hasAttribute('controls')).toBe(true)
  const files = within(dialog).getByRole('list', { name: 'Files' })
  expect(
    within(files)
      .getAllByRole('listitem')
      .map((l) => l.textContent),
  ).toEqual(['out.mp43.0 MBDownload', 'out.srt1 KBDownload'])
  fireEvent.click(within(files).getByRole('button', { name: 'Download out.srt' }))
  await flush()
  expect(fake.videoCalls.at(-1)).toBe('link:a:out.srt')
  expect(followed).toHaveBeenCalledTimes(1)
  followed.mockRestore()
  // 주소가 만료돼 재생이 실패하면 한 번만 새로 받는다.
  fireEvent.error(player)
  fireEvent.error(player)
  await flush()
  expect(fake.videoCalls.filter((c) => c === 'link:a:out.mp4')).toHaveLength(2)
})

test('목록은 만든 순서(새것이 위)이고, 진행률과 상태를 글자로 보인다', async () => {
  const { fake, store, dialog } = await open([
    job({ id: 'old', createdAt: 1 }),
    job({
      id: 'run',
      episode: '/v/prices/episode.json',
      status: 'running',
      out: undefined,
      outputs: undefined,
      progress: { frame: 30, total: 120 },
      createdAt: 2,
    }),
  ])
  const rows = () => [...dialog.querySelectorAll('[data-job]')]
  expect(rows().map((r) => r.getAttribute('data-job'))).toEqual(['run', 'old'])
  expect(rows()[0]!.textContent).toContain('prices')
  expect(rows()[0]!.textContent).toContain('Rendering 25% · Review copy')
  const bar = within(rows()[0] as HTMLElement).getByRole('progressbar')
  expect(bar.getAttribute('aria-valuenow')).toBe('25')
  const fill = bar.firstElementChild as HTMLElement
  expect(fill.style.transform).toBe('scaleX(0.25)')
  expect(fill.style.width).toBe('')
  // 끝나도 자리를 옮기지 않는다.
  act(() =>
    fake.emit({
      v: 1,
      type: 'video.changed',
      status,
      jobs: store.get().videoJobs.map((j) => (j.id === 'run' ? { ...j, status: 'failed' as const } : j)),
    }),
  )
  expect(rows().map((r) => r.getAttribute('data-job'))).toEqual(['run', 'old'])
  expect(rows()[0]!.textContent).toContain('Failed')
})

test('실패한 작업은 엔진 문구를 보이고, 도는 작업은 취소할 수 있다', async () => {
  const failed = job({
    id: 'bad',
    status: 'failed',
    out: undefined,
    outputs: undefined,
    error: { code: 2, message: 'scene 3: unknown field\n' },
    createdAt: 2,
  })
  const running = job({ id: 'run', status: 'running', out: undefined, outputs: undefined, createdAt: 3 })
  const { fake, store, dialog } = await open([failed, running])
  expect(dialog.querySelector('video')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel render' }))
  await flush()
  expect(fake.videoCalls).toEqual(['cancel:run'])
  expect(store.get().videoJobs.find((j) => j.id === 'run')!.status).toBe('canceled')
  expect(within(dialog).queryByRole('button', { name: 'Cancel render' })).toBeNull()
  fireEvent.click(dialog.querySelector('[data-job="bad"]')!)
  expect(within(dialog).getByLabelText('Engine output').textContent).toBe('scene 3: unknown field')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
  await flush()
  expect(fake.videoCalls).toHaveLength(2)
  expect(fake.videoCalls[1]).toContain('render')
})

test('다른 화면에서 고른 작업으로 가고, 같은 작업을 다시 골라도 간다', async () => {
  const { dialog, show } = await open([job(), job({ id: 'b', createdAt: 2 })])
  const at = () => dialog.querySelector('[data-job][aria-current]')?.getAttribute('data-job')
  expect(at()).toBe('b')
  show({ pick: { id: 'a' } })
  expect(at()).toBe('a')
  fireEvent.click(dialog.querySelector('[data-job="b"]')!)
  expect(at()).toBe('b')
  show({ pick: { id: 'a' } })
  expect(at()).toBe('a')
})

test('다른 탭으로 가면 재생을 멈춘다', async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const { show } = await open([job()])
  expect(pause).not.toHaveBeenCalled()
  show({ active: false })
  expect(pause).toHaveBeenCalledOnce()
  pause.mockRestore()
})

test('synthesized takes are playable and render with their own audio folder', async () => {
  const { fake, dialog } = await open([
    job({ kind: 'synthesize', out: undefined, audioDir: '/v/take', outputs: [{ name: 'a.wav', bytes: 100 }] }),
  ])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Listen a.wav' }))
  await flush()
  expect(dialog.querySelector('audio')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Render review with this take' }))
  await flush()
  expect(fake.videoCalls.at(-1)).toBe('create:{"kind":"render","episode":"/v/hello/episode.json","audio":"/v/take"}')
})

test('approving the displayed review pins its job and audio', async () => {
  const { fake, dialog } = await open([
    job({ review: { inputs: 'a'.repeat(64), movie: 'b'.repeat(64), audio: '/v/take' } }),
  ])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Approve this review and render final' }))
  await flush()
  expect(fake.videoCalls.at(-1)).toBe(
    'create:{"kind":"render","episode":"/v/hello/episode.json","audio":"/v/take","final":true,"reviewId":"a"}',
  )
})

test('flags the speaker and word to check even when alignment succeeds', async () => {
  const { dialog } = await open([
    job({
      kind: 'split',
      speaker: 'sp02',
      out: undefined,
      outputs: undefined,
      warning: 'n02: Check the recording. Script “손잡이에”, transcript “돈잡이에”.',
    }),
  ])
  expect(dialog.textContent).toContain('Narration split · sp02')
  expect(dialog.textContent).toContain('n02: Check the recording.')
})

test('a review plays only the selected sentence and sends its pronunciation without changing captions', async () => {
  const { fake, dialog } = await open([
    job({ cueHash: 'a'.repeat(64), takeHash: 'b'.repeat(64), review: { inputs: 'a', movie: 'b', audio: '/v/take' } }),
  ])
  const player = dialog.querySelector('video')!
  const play = vi.spyOn(player, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
  fireEvent.click(within(dialog).getByRole('button', { name: /8mm/ }))
  expect(player.currentTime).toBe(2.3)
  expect(play).toHaveBeenCalledOnce()
  player.currentTime = 4.61
  fireEvent.timeUpdate(player)
  expect(pause).toHaveBeenCalled()
  const edit = within(dialog).getByLabelText('Pronunciation')
  expect(edit).toHaveProperty('value', '8mm')
  fireEvent.change(edit, { target: { value: '팔 밀리미터' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Synthesize this sentence again' }))
  await flush()
  expect(fake.videoCalls.at(-1)).toBe(
    'create:{"kind":"synthesize","episode":"/v/hello/episode.json","retake":{"reviewId":"a","line":"n02","spoken":"팔 밀리미터"}}',
  )
})

test('switches between original and revised takes in one audio player', async () => {
  const { dialog, fake } = await open([
    job({
      kind: 'synthesize',
      out: undefined,
      changedLine: 'n02',
      audioDir: '/v/take',
      outputs: [
        { name: 'n02.wav', bytes: 80 },
        { name: 'previous.n02.wav', bytes: 80 },
      ],
    }),
  ])
  for (const [name, file] of [
    ['Original recording', 'previous.n02.wav'],
    ['New recording', 'n02.wav'],
  ] as const) {
    const btn = within(dialog).getByRole('button', { name })
    fireEvent.click(btn)
    await flush()
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    expect(fake.videoCalls.at(-1)).toBe('link:a:' + file)
    expect(dialog.querySelectorAll('audio')).toHaveLength(1)
    expect(dialog.querySelector('audio')?.src).toContain(file)
  }
})

const gpu = { name: 'Home RTX', host: '11111111-1111-4111-8111-111111111111' }
test('the desktop speech action targets only the configured GPU', async () => {
  const { dialog, fake } = await open([], { gpu })
  const ui = within(dialog)
  fireEvent.change(ui.getByLabelText('Episode file'), { target: { value: '/v/episode.json' } })
  fireEvent.click(ui.getByText(/Home RTX/))
  fireEvent.change(ui.getByLabelText('Narration voice'), { target: { value: 'Ryan' } })
  fireEvent.click(ui.getByRole('button', { name: 'Generate speech' }))
  await flush()
  expect(JSON.parse(fake.videoCalls.at(-1)!.slice(7))).toEqual({
    kind: 'synthesize',
    episode: '/v/episode.json',
    gpuHost: gpu.host,
    voice: 'Ryan',
  })
})
test('a clip requires both prompts, preserves the seed and does not submit a render', async () => {
  const { dialog, fake } = await open([], { gpu })
  const ui = within(dialog)
  fireEvent.change(ui.getByLabelText('Episode file'), { target: { value: '/v/episode.json' } })
  fireEvent.click(ui.getByText(/Home RTX/))
  fireEvent.change(ui.getByLabelText('Task'), { target: { value: 'clip' } })
  const button = ui.getByRole('button', { name: 'Generate clip' })
  expect(button.hasAttribute('disabled')).toBe(true)
  for (const [name, value] of [
    ['Scene', 'Rain'],
    ['Motion', 'Pan'],
    ['Seed', '0'],
  ] as const)
    fireEvent.change(ui.getByLabelText(name), { target: { value } })
  fireEvent.click(button)
  await flush()
  expect(fake.videoCalls).toHaveLength(1)
  expect(JSON.parse(fake.videoCalls[0]!.slice(7))).toEqual({
    kind: 'clip',
    episode: '/v/episode.json',
    gpuHost: gpu.host,
    visual: 'Rain',
    motion: 'Pan',
    seed: 0,
    character: false,
  })
})

test('a late create response cannot hide a completed cached GPU take', async () => {
  const { store, fake } = await open([], { gpu })
  const complete = job({ kind: 'synthesize', gpuHost: gpu.host, audioDir: '/v/take', out: undefined })
  fake.client.video.create = async () => {
    fake.emit({ v: 1, type: 'video.changed', status: { ...status, gpu }, jobs: [complete] })
    return { ...complete, status: 'running', audioDir: undefined }
  }
  await act(async () => {
    await store.startVideo({ kind: 'synthesize', episode: complete.episode, gpuHost: gpu.host, voice: 'Sohee' })
  })
  expect(store.get().videoJobs[0]).toEqual(complete)
})

test('places a clip only after selecting a scene and accepting the exact hold', async () => {
  const { dialog, fake } = await open([job({ kind: 'clip', clipHash: 'a'.repeat(64) })])
  const ui = within(dialog)
  const place = vi.spyOn(fake.client.video, 'place')
  fireEvent.click(ui.getByText('Place clip in scene'))
  const submit = await ui.findByText('Create edited review')
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(ui.getByText(/Umbrella/))
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(ui.getByLabelText(/Hold the last frame for 1.00s/))
  const field = ui.getByLabelText('Clip start (seconds)')
  fireEvent.change(field, { target: { value: '3' } })
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.change(field, { target: { value: '0.5' } })
  expect(submit.hasAttribute('disabled')).toBe(true)
  fireEvent.click(ui.getByLabelText(/Hold the last frame for 1.50s/))
  fireEvent.click(submit)
  await flush()
  expect(place).toHaveBeenCalledWith('a', expect.objectContaining({ scene: 1, from: 0.5, hold: true, fit: 'cover' }))
  expect(fake.videoCalls.join(' ')).toContain('/v/edit/episode.json')
})

test('writes when each narration take was made in the app language', async () => {
  const fake = fakeClient()
  const clip = job({ kind: 'clip', clipHash: 'a'.repeat(64) })
  const createdAt = new Date(2026, 0, 2, 15, 4).getTime()
  fake.video.snapshot = {
    status,
    jobs: [clip, job({ id: 'take', kind: 'synthesize', audioDir: '/v/take', createdAt })],
  }
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  render(
    <I18nProvider lang="ko">
      <ClipPlacement job={clip} store={store} onStarted={() => {}} />
    </I18nProvider>,
  )
  const details = document.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  await flush()
  expect(screen.getByRole('option', { name: /1월 2일 오후 3:04 · take/ })).toBeTruthy()
})

test('a late response for a previous narration cannot replace the selected timeline', async () => {
  const { dialog, fake } = await open([
    job({ kind: 'clip', clipHash: 'a'.repeat(64), createdAt: 2 }),
    job({ id: 'take', kind: 'synthesize', audioDir: '/v/take' }),
  ])
  const ui = within(dialog)
  const source = await fake.client.video.timeline('a', {})
  let release = () => {}
  const delayed = new Promise<typeof source>((resolve) => {
    release = () => resolve({ ...source, scenes: [] })
  })
  fake.client.video.timeline = async (_, q) => (q.audioJob ? delayed : source)
  fireEvent.click(ui.getByText('Place clip in scene'))
  const audio = await ui.findByLabelText('Narration take')
  fireEvent.change(audio, { target: { value: '' } })
  await ui.findByText(/Umbrella/)
  await act(async () => {
    release()
    await delayed
  })
  expect(ui.getByText(/Umbrella/)).toBeTruthy()
})

test('the chat follows its render and only issues download links on demand', async () => {
  const fake = fakeClient()
  fake.video.snapshot = { status, jobs: [job({ status: 'running', progress: { frame: 10, total: 40 } })] }
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  render(
    <I18nProvider lang="en">
      <ChatVideo id="a" store={store} />
    </I18nProvider>,
  )
  expect(screen.getByRole('progressbar', { name: 'Render progress' }).getAttribute('value')).toBe('10')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel render' }))
  await flush()
  expect(fake.videoCalls).toEqual(['cancel:a'])
  expect(screen.queryByRole('button')).toBeNull()
  act(() => fake.emit({ v: 1, type: 'video.changed', status, jobs: [job()] }))
  expect(fake.videoCalls).toEqual(['cancel:a'])
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    await flush()
    expect(fake.videoCalls.at(-1)).toBe('link:a:out.mp4')
    expect(click).toHaveBeenCalledOnce()
  } finally {
    click.mockRestore()
  }
})
