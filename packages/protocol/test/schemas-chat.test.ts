import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_RULES,
  DEFAULT_ASSISTANT,
  visibleRequest,
  exceptAssistant,
  isInlineImage,
  ATTACH_MAX_BYTES,
  ATTACH_MAX_FILES,
  ATTACH_MAX_TOTAL_BYTES,
  AssistantPatch,
  FileIds,
  PermissionMode,
  SpeechChange,
  DictationStart,
  DictationHandle,
  DictationChunk,
  LaunchAgent,
  LaunchPermission,
  LaunchEdit,
  LaunchDetailEdit,
  ChangeChatPermission,
} from '../src/index.js'

describe('assistant.ts', () => {
  const { name, color, engine, model, effort, personality, instructions } = DEFAULT_ASSISTANT
  it('AssistantPatch accepts editable defaults but excludes team membership', () => {
    expect(AssistantPatch.safeParse({ name, color, engine, model, effort, personality, instructions }).success).toBe(
      true,
    )
    expect(AssistantPatch.safeParse({ teamIds: [] }).success).toBe(false)
    expect(AssistantPatch.safeParse({ effort: 'x'.repeat(41) }).success).toBe(false)
  })
  it('omits the assistant without changing the original list', () => {
    const other = { ...DEFAULT_ASSISTANT, id: 'other' }
    const members = [DEFAULT_ASSISTANT, other]
    expect(exceptAssistant(members)).toEqual([other])
    expect(members).toHaveLength(2)
  })
  it('shows the request without system context or target metadata', () => {
    const marker = '\n[Pitter 사용자 요청]\n'
    const target = '[Pitter 작업 대상 JSON]\n{}'
    expect(visibleRequest(ASSISTANT_RULES + marker + target + marker + 'hello')).toBe('hello')
    expect(visibleRequest('[Krill 작업 대상 JSON]\n{}\n[Krill 사용자 요청]\nhello')).toBe('hello')
    expect(visibleRequest('text' + marker + 'hello')).toBe('text' + marker + 'hello')
  })
})
describe('composer.ts', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  it('distinguishes a single attachment limit from the batch limit', () => {
    expect(ATTACH_MAX_BYTES).toBe(50 * 1024 * 1024)
    expect(ATTACH_MAX_TOTAL_BYTES).toBe(64 * 1024 * 1024)
    expect(ATTACH_MAX_FILES).toBe(20)
  })
  it('FileIds limits batches and validates ids', () => {
    expect(FileIds.safeParse(Array(20).fill(id)).success).toBe(true)
    expect(FileIds.safeParse(Array(21).fill(id)).success).toBe(false)
    expect(FileIds.safeParse(['bad']).success).toBe(false)
  })
  it('recognizes inline formats by the final extension', () => {
    for (const name of ['a.png', 'a.JPEG', 'a.jpg', 'a.gif', 'a.WebP']) expect(isInlineImage(name)).toBe(true)
    for (const name of ['a.svg', 'a.png.txt', 'jpg', 'a.bmp']) expect(isInlineImage(name)).toBe(false)
  })
  it('PermissionMode accepts only chat permission modes', () => {
    expect(PermissionMode.safeParse('ask').success).toBe(true)
    expect(PermissionMode.safeParse('own').success).toBe(false)
  })
  it('SpeechChange validates dictation modes', () => {
    expect(SpeechChange.safeParse({ op: 'mode', mode: 'hold' }).success).toBe(true)
    expect(SpeechChange.safeParse({ op: 'mode', mode: 'other' }).success).toBe(false)
  })
  it('DictationStart requires a UUID', () => {
    expect(DictationStart.safeParse({ id }).success).toBe(true)
    expect(DictationStart.safeParse({ id: 'x' }).success).toBe(false)
  })
  it('DictationHandle excludes audio data', () => {
    expect(DictationHandle.safeParse({ id }).success).toBe(true)
    expect(DictationHandle.safeParse({ id, audio: 'abc' }).success).toBe(false)
  })
  it('DictationChunk requires nonnegative sequence numbers and bounded audio', () => {
    expect(DictationChunk.safeParse({ id, seq: 0, audio: 'a'.repeat(213336) }).success).toBe(true)
    expect(DictationChunk.safeParse({ id, seq: -1, audio: 'abc' }).success).toBe(false)
    expect(DictationChunk.safeParse({ id, seq: 0, audio: 'a'.repeat(213337) }).success).toBe(false)
  })
})
describe('launch-preferences.ts', () => {
  const agent = 'codex'
  it('LaunchAgent requires a lowercase letter first', () => {
    expect(LaunchAgent.safeParse(agent).success).toBe(true)
    expect(LaunchAgent.safeParse('1agent').success).toBe(false)
    expect(LaunchAgent.safeParse('Agent').success).toBe(false)
  })
  it('LaunchPermission permits per-agent policy', () => {
    expect(LaunchPermission.safeParse('own').success).toBe(true)
    expect(LaunchPermission.safeParse('default').success).toBe(false)
  })
  it('LaunchEdit supports resetting the default', () => {
    expect(LaunchEdit.safeParse({ kind: 'default', agent: null }).success).toBe(true)
    expect(LaunchEdit.safeParse({ kind: 'default' }).success).toBe(false)
  })
  it('LaunchEdit requires explicit availability', () => {
    expect(LaunchEdit.safeParse({ kind: 'availability', agent, enabled: true }).success).toBe(true)
    expect(LaunchEdit.safeParse({ kind: 'availability', agent }).success).toBe(false)
  })
  it('LaunchEdit bounds model names', () => {
    expect(LaunchEdit.safeParse({ kind: 'model', agent, model: 'org/model' }).success).toBe(true)
    expect(LaunchEdit.safeParse({ kind: 'model', agent, model: 'x'.repeat(129) }).success).toBe(false)
  })
  it('LaunchEdit validates effort tokens', () => {
    expect(LaunchEdit.safeParse({ kind: 'effort', agent, effort: 'high' }).success).toBe(true)
    expect(LaunchEdit.safeParse({ kind: 'effort', agent, effort: 'very high' }).success).toBe(false)
  })
  it('LaunchEdit rejects unknown options', () => {
    expect(LaunchEdit.safeParse({ kind: 'option', agent, key: 'fastMode', value: null }).success).toBe(true)
    expect(LaunchEdit.safeParse({ kind: 'option', agent, key: 'other', value: null }).success).toBe(false)
  })
  const variable = { kind: 'setVariable', agent, confirmed: true, revision: 'a'.repeat(64), name: 'A', value: 'value' }
  it('LaunchDetailEdit protects reserved names and requires confirmation', () => {
    expect(LaunchDetailEdit.safeParse(variable).success).toBe(true)
    expect(LaunchDetailEdit.safeParse({ ...variable, name: 'constructor' }).success).toBe(false)
    expect(LaunchDetailEdit.safeParse({ ...variable, name: '__proto__' }).success).toBe(false)
    expect(LaunchDetailEdit.safeParse({ ...variable, confirmed: false }).success).toBe(false)
    expect(LaunchDetailEdit.safeParse({ ...variable, value: 'a\0b' }).success).toBe(false)
  })
  const chat = { before: 'ask', mode: 'auto', confirmed: true }
  it('ChangeChatPermission requires confirmation and the previous permission', () => {
    expect(ChangeChatPermission.safeParse(chat).success).toBe(true)
    expect(ChangeChatPermission.safeParse({ ...chat, confirmed: false }).success).toBe(false)
    expect(ChangeChatPermission.safeParse({ ...chat, before: undefined }).success).toBe(false)
  })
})
