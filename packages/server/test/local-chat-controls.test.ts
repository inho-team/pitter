import { afterEach, expect, test, vi } from 'vitest'
import { create, open, screen } from './agent-socket.js'
import { codexInput, claudeInput } from '../src/agents/local-questions.js'
import { AgentRelay } from '../src/agents/agent-relay.js'
import { QuestionGone } from '@pitter/core-runtime/errors'
import type { AgentTerminals } from '../src/agents/local-terminal-access.js'
import type { AgentServerMessage } from '@pitter/protocol'
afterEach(() => {
  vi.useRealTimers()
})
const ref = (sessionId: string) => ({ v: 1, hostId: 'h', sessionId, reqId: 'action' }) as const
const pending = async (t: ReturnType<typeof open>, sessionId: string) =>
  vi.waitFor(() => {
    const item = t.sessions.snapshot('h', sessionId).items.find((i) => i.ask?.state === 'pending')
    if (!item) throw Error('Question missing')
    return item
  })

test('Codex answers must match the pending revision, choices and session, and run once', async () => {
  const done = vi.fn()
  const t = open(async (turn) => {
    done(
      await codexInput(turn, 'question', {
        questions: [{ id: 'a', question: 'Where?', options: [{ label: 'Home' }, { label: 'Work' }] }],
      }),
    )
  })
  const id = await t.created()
  const item = await pending(t, id)
  expect(t.watcher.find('h', id)?.status).toBe('attention')
  const message = {
    ...ref(id),
    type: 'agent.answer' as const,
    itemId: item.id,
    revision: item.revision,
    answers: [{ questionId: 'a', optionIds: ['1'] }],
  }
  await expect(t.send({ ...message, revision: 2 })).rejects.toThrow(QuestionGone)
  for (const optionIds of [[], ['wrong'], ['1', '1'], ['1', '0']]) {
    await expect(t.send({ ...message, answers: [{ questionId: 'a', optionIds }] })).rejects.toThrow(QuestionGone)
  }
  await expect(t.agents.respond(message, true)).rejects.toThrow(QuestionGone)
  await t.send({ ...ref(id), type: 'agent.attach' })
  await t.send(message)
  await expect(t.send(message)).rejects.toThrow(QuestionGone)
  expect(done).toHaveBeenCalledWith({ answers: { a: { answers: ['Work'] } } })
  expect(t.sessions.snapshot('h', id).items.find((i) => i.ask)?.ask?.state).toBe('resolved')
})

test('Claude accepts multiple selections and a typed answer without accepting a tool request', async () => {
  const done = vi.fn()
  const t = open(async (turn) => {
    done(
      await claudeInput(turn, 'ask', {
        questions: [{ question: 'Which?', options: [{ label: 'a' }, { label: 'b' }], multiSelect: true }],
      }),
    )
  })
  const id = await t.created()
  const item = await pending(t, id)
  await t.send({
    ...ref(id),
    type: 'agent.answer',
    itemId: item.id,
    revision: 1,
    answers: [{ questionId: '0', optionIds: ['1', '0'], other: 'more' }],
  })
  await vi.waitFor(() =>
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ answers: { 'Which?': 'b, a, more' } })),
  )
})

test('stopping a question makes it historical and rejects later answers', async () => {
  const t = open(async (turn) => {
    await codexInput(turn, 'ask', { questions: [{ id: 'a', question: 'Why?' }] })
  })
  const id = await t.created()
  const item = await pending(t, id)
  t.sessions.stop({ ...ref(id), type: 'agent.stop' })
  await vi.waitFor(() =>
    expect(t.sessions.snapshot('h', id).items.find((i) => i.ask)).toMatchObject({
      historical: true,
      ask: { state: 'cancelled' },
    }),
  )
  await expect(
    t.send({
      ...ref(id),
      type: 'agent.answer',
      itemId: item.id,
      revision: 1,
      answers: [{ questionId: 'a', optionIds: [], other: 'late' }],
    }),
  ).rejects.toThrow(QuestionGone)
})

test('only the attached screen can escalate an expired stop for the same live turn', async () => {
  vi.useFakeTimers()
  const wait = Promise.withResolvers<void>()
  const force = vi.fn(() => wait.resolve())
  const t = open(async (turn) => {
    turn.forceSignal?.addEventListener('abort', force)
    await wait.promise
  })
  const id = await t.created()
  await t.send({ ...ref(id), type: 'agent.attach' })
  await t.send({ ...ref(id), type: 'agent.stop' })
  const stopping = t.sessions.snapshot('h', id).stopping!
  expect(stopping.force).toBe(false)
  const message = { ...ref(id), type: 'agent.forceStop' as const, stopId: stopping.id }
  await expect(t.send(message)).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(t.sessions.snapshot('h', id).stopping?.force).toBe(true)
  await expect(t.send(message, screen())).rejects.toThrow()
  await expect(t.send({ ...message, stopId: 'old' })).rejects.toThrow()
  await t.send(message)
  expect(force).toHaveBeenCalledTimes(1)
  expect(t.viewer.got).toContainEqual(expect.objectContaining({ type: 'agent.ended', reason: 'forced' }))
  await expect(t.send(message)).rejects.toThrow()
  expect(t.sessions.snapshot('h', id).working).toBe(false)
  await expect(t.send({ ...ref(id), type: 'agent.send', text: 'retry' })).rejects.toThrow('interrupted')
})

function terminalRig() {
  const launch = vi.fn<AgentTerminals['launch']>().mockResolvedValue('pty')
  const launchAgent = vi
    .fn<AgentTerminals['launchAgent']>()
    .mockResolvedValue({ terminalId: 'pty', delivered: false, warning: 'Check first.' })
  const providerBusy = vi.fn(async () => false)
  const t = open(undefined, undefined, undefined, { terminals: { launch, launchAgent }, providerBusy })
  return { ...t, providerBusy, launch, launchAgent }
}
test.each(['claude', 'codex'])('resume and fork %s using only the saved provider id', async (agent) => {
  const t = terminalRig()
  const id = await t.created({ ...create, agent })
  const message = { ...ref(id), type: 'agent.terminal' as const }
  await expect(t.send(message)).rejects.toThrow()
  await t.send({ ...ref(id), type: 'agent.attach' })
  await t.send(message)
  expect(t.launch).toHaveBeenLastCalledWith('h', 'w', [agent, agent === 'claude' ? '--resume' : 'resume', id])
  await t.send({ ...message, type: 'agent.forkTerminal' })
  expect(t.launch).toHaveBeenLastCalledWith(
    'h',
    'w',
    agent === 'claude' ? ['claude', '--resume', id, '--fork-session'] : ['codex', 'fork', id],
  )
  t.providerBusy.mockResolvedValue(true)
  await expect(t.send(message)).rejects.toThrow('already open')
  await expect(t.send({ ...ref(id), type: 'agent.send', text: 'more' })).rejects.toThrow('already open')
  expect(t.launch).toHaveBeenCalledTimes(2)
  t.providerBusy.mockResolvedValue(false)
  await t.send({ ...ref(id), type: 'agent.send', text: 'more' })
  expect(t.calls).toHaveBeenCalledTimes(2)
})
test('an in-flight terminal launch excludes duplicate launches and chat submissions', async () => {
  const t = terminalRig()
  const id = await t.created()
  await t.send({ ...ref(id), type: 'agent.attach' })
  const wait = Promise.withResolvers<string>()
  t.launch.mockReturnValue(wait.promise)
  const message = { ...ref(id), type: 'agent.terminal' as const }
  const start = t.send(message)
  await vi.waitFor(() => expect(t.launch).toHaveBeenCalled())
  await expect(t.send(message)).rejects.toThrow()
  await expect(t.send({ ...ref(id), type: 'agent.send', text: 'more' })).rejects.toThrow()
  wait.resolve('pty')
  await start
})
test('start and launch keep command arguments separate from user text and warn on unconfirmed delivery', async () => {
  const t = terminalRig()
  await t.send({ ...create, type: 'agent.startTerminal', agent: 'antigravity' })
  expect(t.launch).toHaveBeenCalledWith('h', 'w', ['agy'])
  await t.send({ ...create, type: 'agent.launchTerminal', text: 'test\nexit', model: 'first' })
  expect(t.launchAgent).toHaveBeenCalledWith(
    'h',
    'w',
    expect.objectContaining({ agent: 'claude', model: 'first', text: 'test\nexit' }),
  )
  expect(t.viewer.got.at(-1)).toMatchObject({
    type: 'agent.terminalLaunched',
    delivered: false,
    warning: 'Check first.',
  })
  await expect(t.send({ ...create, type: 'agent.launchTerminal', model: 'unknown' })).rejects.toThrow()
  expect(t.launchAgent).toHaveBeenCalledTimes(1)
})

test('a message that may still start keeps the project reserved, and a refused one does not', async () => {
  const t = terminalRig()
  const owners = () => t.options.store.getSetting('worktree.sessionOwners', null)
  const launch = { ...create, type: 'agent.launchTerminal' as const }
  t.launchAgent.mockResolvedValueOnce({ terminalId: 'pty', delivered: false, reason: 'agent_blocked' })
  await t.send(launch)
  expect(owners()).toEqual([])
  t.launchAgent.mockResolvedValueOnce({ terminalId: 'pty', delivered: false, reason: 'agent_prompt_stalled' })
  await t.send(launch)
  expect(owners()).toEqual([{ hostId: 'h', worktreeId: 'w', sessionId: 'pty', terminal: true }])
  expect(t.viewer.got.at(-1)).toMatchObject({ delivered: false, reason: 'agent_prompt_stalled' })
})

function suggestionRig() {
  const run = vi.fn(async () => 'Which tests cover the change?')
  const enabled = vi.fn(() => true)
  const checkUsage = vi.fn()
  const t = open(
    async (turn) => turn.item({ id: 'a', kind: 'assistant', revision: 1, text: 'I changed the parser.' }),
    undefined,
    undefined,
    { suggestions: { run, enabled, checkUsage } },
  )
  const hint = (v: ReturnType<typeof screen>) =>
    v.got.filter(
      (m): m is Extract<AgentServerMessage, { type: 'agent.items' }> =>
        m.type === 'agent.items' && !!m.promptSuggestion,
    )
  return { ...t, hint, run, enabled, checkUsage }
}
test('only opted-in readers share a single follow-up, and disabling clears it', async () => {
  const t = suggestionRig()
  const id = await t.created()
  const other = screen()
  await t.send({ ...ref(id), type: 'agent.attach' }, other)
  await t.send({ ...ref(id), type: 'agent.attach', promptSuggestions: true })
  await t.send({ ...ref(id), type: 'agent.send', text: 'update' })
  await vi.waitFor(() => expect(t.hint(t.viewer)).toHaveLength(1))
  expect(t.hint(other)).toHaveLength(0)
  expect(t.run).toHaveBeenCalledTimes(1)
  expect(t.checkUsage).toHaveBeenCalledWith('h', id)
  t.enabled.mockReturnValue(false)
  t.agents.local.setSuggestions(false)
  expect(t.viewer.got.at(-1)).toMatchObject({ promptSuggestion: null })
  await t.send({ ...ref(id), type: 'agent.send', text: 'update', reqId: 'new' })
  expect(t.run).toHaveBeenCalledTimes(1)
})
test('last reader detaching cancels a suggestion and ignores a late response', async () => {
  const t = suggestionRig()
  const wait = Promise.withResolvers<string>()
  t.run.mockReturnValue(wait.promise)
  const id = await t.created()
  await t.send({ ...ref(id), type: 'agent.attach', promptSuggestions: true })
  await t.send({ ...ref(id), type: 'agent.send', text: 'update' })
  await vi.waitFor(() => expect(t.run).toHaveBeenCalledTimes(1))
  await t.send({ ...ref(id), type: 'agent.detach' })
  wait.resolve('late')
  await wait.promise
  expect(t.hint(t.viewer)).toHaveLength(0)
})

test('an assistant question can be answered without granting tool approval', async () => {
  const t = open(async (turn) => {
    await codexInput(turn, 'ask', { questions: [{ id: 'a', question: 'Where?' }] })
  })
  const relay = new AgentRelay({ local: t.agents.local, assistant: () => true })
  const id = await t.created()
  const item = await pending(t, id)
  const target = { ...ref(id), itemId: item.id, revision: 1 }
  await expect(relay.respond({ ...target, type: 'agent.approve', optionId: 'allow' })).rejects.toThrow(QuestionGone)
  const answer = {
    ...target,
    type: 'agent.answer' as const,
    answers: [{ questionId: 'a', optionIds: [], other: 'Home' }],
  }
  await expect(relay.respond(answer, false, () => false)).rejects.toThrow('Unlock admin access')
  expect(t.sessions.snapshot('h', id).items.find((i) => i.ask)?.ask?.state).toBe('pending')
  await relay.respond(answer, false, () => true)
  expect(t.sessions.snapshot('h', id).items.find((i) => i.ask)?.ask?.state).toBe('resolved')
})
