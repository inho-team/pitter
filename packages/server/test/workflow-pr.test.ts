import { expect, test, vi } from 'vitest'
import { e, flush, n, rig } from './workflow-engine-rig.js'

const link = 'https://github.com/example/app/pull/123'
const message = (role: string, text: string) => ({ kind: 'message' as const, role, text, shortened: false })

async function setup(answer = link, existing = '') {
  const comment = vi.fn()
  const read = vi.fn(async (_host: string, _id: string) => [message('user', prompt), message('assistant', answer)])
  const r = rig({ read, comment })
  r.add([n('a', 'trigger.ticket', { event: 'created' }), n('b', 'action.pr', { who: 'm1' })], [e('a', 'b')])
  r.fire({ kind: 'created', ticket: r.ticket({ link: existing }) })
  await flush()
  expect(r.sent).toHaveLength(0)
  await r.approve()
  const prompt: string = r.sent[0]!.text
  return { ...r, read, comment, prompt }
}

test('an approved PR step records the link from its own final answer', async () => {
  const r = await setup('Opened [the PR](' + link + ').')
  await r.finish('s-m1')
  expect(r.tickets.get('k1')).toMatchObject({ link, status: 'review' })
  expect(r.read).toHaveBeenCalledWith('h', 's-m1')
  expect(r.comment).not.toHaveBeenCalled()
  expect(r.runs()[0]?.status).toBe('done')
})

test('keep a source message or manual link added while the PR was running', async () => {
  const r = await setup()
  r.ticket({ link: '#message-123', status: 'progress' })
  await r.finish('s-m1')
  expect(r.tickets.get('k1')?.link).toBe('#message-123')
  expect(r.comment).toHaveBeenCalledWith('k1', link, 'Pitter')
})

test.each([
  'http://github.com/example/app/pull/1',
  link + '/files',
  link + '?token=private',
  'https://example.org/' + link,
  link + ' ' + link + '4',
  'https://github.com/../repo/pull/123',
  'No PR created',
])('ignores untrusted or ambiguous reply %s', async (answer) => {
  const r = await setup(answer)
  await r.finish('s-m1')
  expect(r.tickets.get('k1')?.link).toBe('')
  expect(r.runs()[0]?.status).toBe('done')
})

test('do not take a PR from an earlier turn', async () => {
  const r = await setup()
  r.read.mockResolvedValue([message('user', 'another request'), message('assistant', link)])
  await r.finish('s-m1')
  expect(r.tickets.get('k1')?.link).toBe('')
})

test('cancel while reading the agent reply, even after a second idle notification', async () => {
  const r = await setup()
  const pending = Promise.withResolvers<ReturnType<typeof message>[]>()
  r.read.mockReturnValue(pending.promise)
  await r.finish('s-m1')
  r.engine.onAgents()
  r.engine.cancel(r.runs()[0]!.id)
  pending.resolve([message('user', r.prompt), message('assistant', link)])
  await flush()
  expect(r.read).toHaveBeenCalledTimes(1)
  expect(r.tickets.get('k1')?.link).toBe('')
  expect(r.runs()[0]?.status).toBe('canceled')
})

test('ignore a truncated reply, an already recorded link and a lost connection', async () => {
  const cut = await setup()
  cut.read.mockResolvedValue([message('user', cut.prompt), { ...message('assistant', link), shortened: true }])
  await cut.finish('s-m1')
  expect(cut.tickets.get('k1')?.link).toBe('')
  const duplicate = await setup(link, link)
  await duplicate.finish('s-m1')
  expect(duplicate.comment).not.toHaveBeenCalled()
  const lost = await setup()
  lost.read.mockRejectedValue(new Error('offline'))
  await lost.finish('s-m1')
  expect(lost.runs()[0]?.status).toBe('done')
  expect(lost.tickets.get('k1')?.link).toBe('')
})
