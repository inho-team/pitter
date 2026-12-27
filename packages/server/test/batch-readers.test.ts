import { expect, test, vi } from 'vitest'
import { runBatch } from '../src/cli/cli-batch.js'

const local = { hostId: 'h', local: true, everywhere: false }

test('batch routes encode identifiers and keep each read scoped to its arguments', async () => {
  const ops = [
    { cmd: 'worktree list', args: { repo: 'a & b' } },
    { cmd: 'session list', args: { host: 'one' } },
    { cmd: 'session show', args: { session: 's/1' } },
    { cmd: 'terminal list', args: { worktree: 'w' } },
    { cmd: 'terminal read', args: { terminal: 't/1', screen: true } },
    { cmd: 'task inbox', args: { task: 'tk_12' } },
    { cmd: 'ticket show', args: { ticket: 'a?b' } },
    { cmd: 'ticket list', args: { status: 'open' } },
    { cmd: 'browser list', args: { ticket: 't' } },
    { cmd: 'knowledge list' },
    { cmd: 'knowledge sources', args: { topic: 'A/B' } },
    { cmd: 'knowledge search', args: { text: 'a&b', topic: 'A', limit: 2 } },
    { cmd: 'knowledge text', args: { topic: 'A', sourceId: 'a=b', start: 0, end: 9 } },
    { cmd: 'knowledge refs list' },
    { cmd: 'knowledge refs get', args: { set: 'ux', id: 'a#b' } },
  ]
  const read = async (path: string) => Response.json(path)
  const { results } = await runBatch({ me: 'me', ops }, read, local, new AbortController().signal)
  expect(results.map((r) => (r.ok ? r.data : r.error))).toEqual([
    '/worktrees?repo=a+%26+b',
    '/sessions?host=one&me=me',
    '/sessions/s%2F1?me=me',
    '/terminals?worktree=w',
    '/terminals/t%2F1/output?limit=50&screen=1',
    '/tasks/tk_12',
    '/tickets/a%3Fb',
    '/tickets?status=open',
    '/browser/spaces?ticket=t',
    '/knowledge/list',
    '/knowledge/sources?topic=A%2FB',
    '/knowledge/search?q=a%26b&topic=A&limit=2',
    '/knowledge/text?topic=A&source=a%3Db&start=0&end=9',
    '/knowledge/refs/list',
    '/knowledge/refs/get?set=ux&id=a%23b',
  ])
})

test('batch template lookup uses current worktree and never falls back for explicit project scope', async () => {
  const read = vi.fn(async () => Response.json({ worktree: { hostId: 'h', id: 'w' } }))
  const templates = vi.fn(async () => ({}))
  const signal = new AbortController().signal
  const ops = [{ cmd: 'template show', args: { name: 'handoff', scope: 'project' } }]
  expect((await runBatch({ ops }, read, local, signal, templates)).results[0]).toMatchObject({
    ok: true,
    data: { source: 'default' },
  })
  expect(templates).toHaveBeenCalledWith({ host: 'h', worktree: 'w' })
  read.mockImplementation(async () => Response.json({ code: 'missing', message: 'Missing' }, { status: 404 }))
  expect((await runBatch({ ops }, read, local, signal, templates)).results[0]).toMatchObject({
    ok: false,
    error: { code: 'missing' },
  })
  await runBatch({ ops }, read, { ...local, local: false }, signal, templates)
  expect(read).toHaveBeenCalledTimes(2)
  expect(templates).toHaveBeenCalledTimes(1)
  await runBatch({ ops: [{ cmd: 'template list' }] }, read, local, signal, templates)
  expect(templates).toHaveBeenLastCalledWith({ personal: true })
})
