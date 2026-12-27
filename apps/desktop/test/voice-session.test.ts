import { expect, vi, test, afterEach } from 'vitest'
import {
  voiceDefaults,
  type GlobalVoiceOptions,
  type VoiceCommand,
  GlobalVoiceOptions as Settings,
} from '@pitter/protocol'
import { voiceSession } from '../src/voice-session.js'

afterEach(() => {
  vi.useRealTimers()
})
function harness(
  mode: GlobalVoiceOptions['mode'] = 'auto',
  review = false,
  destination: GlobalVoiceOptions['destination'] = 'cursor',
) {
  vi.useFakeTimers()
  const commands: VoiceCommand[] = []
  let esc: (() => void) | undefined
  let up = () => {}
  const native = {
    capture: vi.fn(),
    release: () =>
      new Promise<void>((resolve) => {
        up = resolve
      }),
    insert: vi.fn(async (): Promise<boolean | 'changed'> => true),
    close: vi.fn(),
  }
  const ports = {
    native,
    focused: vi.fn(() => false),
    allowed: vi.fn(() => true),
    send: (c: VoiceCommand) => commands.push(c),
    escape: vi.fn((cb?: () => void) => {
      esc = cb
      return true
    }),
    copy: vi.fn(async () => true),
    display: vi.fn(),
  }
  const s = voiceSession({ ...voiceDefaults, enabled: true, host: 'h', mode, review, destination }, ports)
  return {
    ...s,
    commands,
    ports,
    native,
    esc: () => esc?.(),
    release: async (ms: number) => {
      vi.advanceTimersByTime(ms)
      up()
      await Promise.resolve()
    },
    result: () => s.reply({ op: 'result', id: commands[0]!.id, text: 'test' }),
  }
}
test.each([
  ['auto', 299, false],
  ['auto', 300, true],
  ['hold', 1, true],
  ['toggle', 1000, false],
] as const)('%s release at %i ms', async (mode, ms, finish) => {
  const h = harness(mode)
  h.press()
  h.press()
  await h.release(ms)
  expect(h.commands.map((c) => c.op)).toEqual(finish ? ['start', 'finish'] : ['start'])
  if (!finish) h.press()
  expect(h.commands.map((c) => c.op)).toEqual(['start', 'finish'])
  h.dispose()
})
test('escape invalidates a late result, including after a new start', async () => {
  const h = harness('hold')
  h.press()
  await h.release(10)
  h.esc()
  h.press()
  h.result()
  expect(h.commands.map((c) => c.op)).toEqual(['start', 'finish', 'cancel', 'start'])
  expect(h.native.insert).not.toHaveBeenCalled()
  expect(h.ports.copy).not.toHaveBeenCalled()
  h.dispose()
})
test('in-app focus, missing permissions or an occupied Escape never start recording', () => {
  const h = harness()
  h.ports.focused.mockReturnValueOnce(true)
  h.press()
  h.ports.allowed.mockReturnValueOnce(false)
  h.press()
  expect(h.ports.display).toHaveBeenLastCalledWith('permissions')
  h.ports.escape.mockReturnValueOnce(false)
  h.press()
  expect(h.commands).toEqual([])
  h.dispose()
})
test('a secure or unsupported field falls back to a single copy with no insertion acknowledgement', async () => {
  const h = harness('hold')
  h.native.insert.mockResolvedValue(false)
  h.press()
  await h.release(1)
  h.result()
  h.result()
  await vi.advanceTimersByTimeAsync(0)
  expect(h.ports.copy).toHaveBeenCalledExactlyOnceWith('test')
  expect(h.ports.display).toHaveBeenLastCalledWith('copied')
  expect(h.commands.at(-1)?.op).toBe('cancel')
  h.dispose()
})
test('review requires another gesture and successful insertion never touches the clipboard', async () => {
  const h = harness('toggle', true)
  h.press()
  await h.release(20)
  h.press()
  await h.release(30)
  h.result()
  expect(h.native.insert).not.toHaveBeenCalled()
  h.press()
  await vi.advanceTimersByTimeAsync(0)
  expect(h.native.insert).toHaveBeenCalledExactlyOnceWith('test')
  expect(h.ports.copy).not.toHaveBeenCalled()
  expect(h.commands.at(-1)?.op).toBe('inserted')
  h.dispose()
})
test('settings reject arbitrary accelerators, transcripts and audio', () => {
  for (const patch of [{ key: 'Escape' }, { key: 'Alt+E' }, { text: 'test' }, { audio: 'AAA=' }])
    expect(Settings.safeParse({ ...voiceDefaults, ...patch }).success).toBe(false)
  expect(voiceDefaults).toMatchObject({ key: 'E', cloud: false, enabled: false })
})

test.each(['drafted', 'draftFailed', 'cancel'] as const)(
  'assistant review keeps OS input and clipboard untouched on %s',
  async (outcome) => {
    const h = harness('hold', false, 'assistant')
    h.press()
    await h.release(10)
    h.result()
    expect(h.ports.display).toHaveBeenLastCalledWith('draftReview', 'test')
    expect(h.commands.map((c) => c.op)).toEqual(['start', 'finish'])
    if (outcome === 'cancel') h.esc()
    else {
      h.press()
      expect(h.commands.at(-1)?.op).toBe('draft')
      h.reply({ op: outcome, id: h.commands[0]!.id })
      expect(h.ports.display).toHaveBeenLastCalledWith(outcome)
    }
    h.result()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.native.insert).not.toHaveBeenCalled()
    expect(h.ports.copy).not.toHaveBeenCalled()
    expect(h.commands.filter((c) => c.op === 'draft')).toHaveLength(outcome === 'cancel' ? 0 : 1)
    h.dispose()
  },
)

test('revoking permission during recognition discards the result without writing the clipboard', async () => {
  const h = harness('hold')
  h.press()
  await h.release(1)
  h.ports.allowed.mockReturnValue(false)
  h.result()
  await vi.advanceTimersByTimeAsync(0)
  expect(h.native.insert).not.toHaveBeenCalled()
  expect(h.ports.copy).not.toHaveBeenCalled()
  expect(h.ports.display).toHaveBeenLastCalledWith('permissions')
  expect(h.commands.at(-1)?.op).toBe('cancel')
  h.dispose()
})

test.each(['escape', 'focus', 'permission', 'release'] as const)(
  'a transcript that finishes before shortcut release respects %s',
  async (outcome) => {
    const h = harness('toggle')
    h.press()
    await h.release(10)
    h.press()
    h.result()
    expect(h.native.insert).not.toHaveBeenCalled()
    if (outcome === 'escape') h.esc()
    if (outcome === 'focus') h.ports.focused.mockReturnValue(true)
    if (outcome === 'permission') h.ports.allowed.mockReturnValue(false)
    await h.release(500)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.native.insert).toHaveBeenCalledTimes(outcome === 'release' ? 1 : 0)
    expect(h.commands.at(-1)?.op).toBe(outcome === 'release' ? 'inserted' : 'cancel')
    expect(h.ports.copy).not.toHaveBeenCalled()
    h.dispose()
  },
)

test.each(['meter', 'failed', 'result'] as const)(
  'permission loss on %s cancels before showing a preview or offering an assistant draft',
  async (op) => {
    const h = harness('hold', false, 'assistant')
    h.press()
    const id = h.commands[0]!.id
    if (op === 'result') await h.release(300)
    h.ports.allowed.mockReturnValue(false)
    if (op === 'meter') h.reply({ op, id, level: 0.2, preview: 'private' })
    else if (op === 'failed') h.reply({ op, id })
    else h.result()
    expect(h.ports.display).toHaveBeenLastCalledWith('permissions')
    expect(h.commands.at(-1)?.op).toBe('cancel')
    h.result()
    expect(h.commands.some((c) => c.op === 'draft')).toBe(false)
    expect(h.native.insert).not.toHaveBeenCalled()
    expect(h.ports.copy).not.toHaveBeenCalled()
    h.dispose()
  },
)

for (const destination of ['cursor', 'assistant'] as const) {
  test.each(['hold', 'auto', 'toggle'] as const)(
    `permission loss before %s key release cancels recording for ${destination}`,
    async (mode) => {
      const h = harness(mode, false, destination)
      h.press()
      h.ports.allowed.mockReturnValue(false)
      await h.release(300)
      expect(h.commands.map((c) => c.op)).toEqual(['start', 'cancel'])
      expect(h.ports.display).toHaveBeenLastCalledWith('permissions')
      h.result()
      expect(h.native.insert).not.toHaveBeenCalled()
      expect(h.ports.copy).not.toHaveBeenCalled()
      h.dispose()
    },
  )
}

test('permission loss on release clears a preview already shown for review', async () => {
  const h = harness('toggle', true)
  h.press()
  await h.release(10)
  h.press()
  h.result()
  expect(h.ports.display).toHaveBeenLastCalledWith('review', 'test')
  h.ports.allowed.mockReturnValue(false)
  await h.release(10)
  expect(h.ports.display).toHaveBeenLastCalledWith('permissions')
  expect(h.commands.map((c) => c.op)).toEqual(['start', 'finish', 'cancel'])
  h.ports.allowed.mockReturnValue(true)
  h.press()
  expect(h.commands.at(-1)?.op).toBe('start')
  expect(h.native.insert).not.toHaveBeenCalled()
  expect(h.ports.copy).not.toHaveBeenCalled()
  h.dispose()
})

test.each([false, true])('the initial cursor target survives toggle and review presses (review=%s)', async (review) => {
  const h = harness('toggle', review)
  h.native.insert.mockResolvedValue('changed')
  h.press()
  expect(h.native.capture).toHaveBeenCalledOnce()
  await h.release(1)
  h.press()
  await h.release(1)
  h.result()
  if (review) h.press()
  await vi.advanceTimersByTimeAsync(0)
  expect(h.native.capture).toHaveBeenCalledOnce()
  expect(h.commands.map((c) => c.op)).toEqual(['start', 'finish', 'cancel'])
  expect(h.ports.copy).not.toHaveBeenCalled()
  h.dispose()
})
